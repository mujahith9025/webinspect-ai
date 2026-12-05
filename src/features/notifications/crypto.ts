import crypto from "node:crypto";
import { getGuestTokenSecret, getSupabaseSecretKey } from "@/lib/env";

const DEV_FALLBACK_SALT = "webinspect-v2-dev-channel-encryption-fallback";

function deriveAesKey(): Buffer {
  const raw =
    process.env.TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.CHANNEL_ENCRYPTION_KEY?.trim() ||
    getGuestTokenSecret() ||
    getSupabaseSecretKey() ||
    DEV_FALLBACK_SALT;
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Encrypts sensitive webhook URLs, OAuth tokens, or signing secrets with AES-256-GCM before Postgres write.
 */
export function encryptChannelSecret(plaintext: string): string {
  const key = deriveAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${authTag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptChannelSecret(
  encoded: string | null | undefined
): string | null {
  if (!encoded) return null;
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    return null;
  }
  const [, ivB64, tagB64, dataB64] = parts;
  try {
    const key = deriveAesKey();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivB64!, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagB64!, "base64url"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataB64!, "base64url")),
      decipher.final(),
    ]);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Signs webhook JSON payloads with HMAC-SHA256 (`t=<epochSec>,v1=<hex>`).
 */
export function signWebhookPayload(
  secret: string,
  payloadJson: string,
  timestampSec = Math.floor(Date.now() / 1000)
): string {
  const signedInput = `${timestampSec}.${payloadJson}`;
  const hex = crypto.createHmac("sha256", secret).update(signedInput).digest("hex");
  return `t=${timestampSec},v1=${hex}`;
}

export function verifyWebhookSignature(
  secret: string,
  payloadJson: string,
  signatureHeader: string
): boolean {
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(signatureHeader.trim());
  if (!match) return false;
  const ts = Number(match[1]);
  const expected = signWebhookPayload(secret, payloadJson, ts);
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader.trim());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface UnsubscribeTokenPayload {
  userId: string;
  channelId: string;
  scope: "all" | "digest";
  exp: number;
}

export function createUnsubscribeToken(
  payload: Omit<UnsubscribeTokenPayload, "exp">,
  ttlSeconds = 30 * 24 * 60 * 60
): string {
  const fullPayload: UnsubscribeTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(fullPayload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", deriveAesKey())
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  nowSec = Math.floor(Date.now() / 1000)
): UnsubscribeTokenPayload | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto
    .createHmac("sha256", deriveAesKey())
    .update(body)
    .digest("base64url");

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8")
    ) as UnsubscribeTokenPayload;
    if (!parsed.userId || !parsed.channelId || parsed.exp < nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function maskChannelTarget(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes("@")) {
    const [local, domain] = trimmed.split("@");
    const prefix = local.slice(0, 2);
    return `${prefix}***@${domain}`;
  }
  try {
    const u = new URL(trimmed);
    const tail = u.pathname.slice(-4);
    return `${u.origin}/...${tail}`;
  } catch {
    return trimmed.length > 6 ? `...${trimmed.slice(-4)}` : "***";
  }
}
