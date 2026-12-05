import crypto from "node:crypto";
import { getGuestTokenSecret } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const GUEST_COOKIE_NAME = "wi_guest_token";
export const GUEST_AUDIT_LIMIT = 1;
export const GUEST_PAGE_LIMIT = 10;

export function hashGuestTokenId(tokenId: string): string {
  return crypto.createHash("sha256").update(tokenId).digest("hex");
}

export function signGuestTokenCookie(tokenId: string, secret: string): string {
  const signature = crypto
    .createHmac("sha256", secret)
    .update(tokenId)
    .digest("base64url");
  return `${tokenId}.${signature}`;
}

export function verifyGuestTokenCookie(
  rawValue: string | undefined | null,
  secret: string | null = getGuestTokenSecret()
): { tokenId: string; tokenHash: string } | null {
  if (!rawValue || !secret) {
    return null;
  }
  const dotIdx = rawValue.indexOf(".");
  if (dotIdx <= 0 || dotIdx === rawValue.length - 1) {
    return null;
  }

  const tokenId = rawValue.slice(0, dotIdx);
  const providedSig = rawValue.slice(dotIdx + 1);
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(tokenId)) {
    return null;
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(tokenId)
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  return {
    tokenId,
    tokenHash: hashGuestTokenId(tokenId),
  };
}

export function createGuestCookieOptions(isSecure: boolean) {
  return {
    name: GUEST_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isSecure,
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  };
}

export async function claimGuestDataForUser(
  userId: string,
  rawCookieValue: string | undefined | null
): Promise<{ claimedAudits: number; skippedReason?: string }> {
  const verified = verifyGuestTokenCookie(rawCookieValue);
  if (!verified) {
    return { claimedAudits: 0 };
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return {
      claimedAudits: 0,
      skippedReason: "SUPABASE_SECRET_KEY not set for server claim.",
    };
  }

  const { data: guestAudits, error: lookupError } = await admin
    .from("audits")
    .select("id, project_id")
    .eq("guest_token_hash", verified.tokenHash)
    .is("user_id", null);

  if (lookupError || !guestAudits || guestAudits.length === 0) {
    return { claimedAudits: 0 };
  }

  const auditIds = guestAudits.map((a) => a.id);
  const projectIds = Array.from(
    new Set(guestAudits.map((a) => a.project_id).filter(Boolean))
  );

  if (projectIds.length > 0) {
    await admin
      .from("projects")
      .update({
        user_id: userId,
        is_guest: false,
        guest_token_hash: null,
      })
      .in("id", projectIds)
      .is("user_id", null);
  }

  await admin
    .from("audits")
    .update({
      user_id: userId,
      is_guest: false,
      guest_token_hash: null,
    })
    .in("id", auditIds)
    .is("user_id", null);

  const childTables = [
    "pages",
    "links",
    "images",
    "findings",
    "scores",
    "performance_metrics",
    "finding_comments",
    "ai_explanations",
    "reports",
    "report_shares",
  ] as const;

  for (const table of childTables) {
    await admin
      .from(table)
      .update({ user_id: userId })
      .in("audit_id", auditIds)
      .is("user_id", null);
  }

  await admin
    .from("usage_events")
    .update({ user_id: userId })
    .eq("guest_token_hash", verified.tokenHash)
    .is("user_id", null);

  return { claimedAudits: auditIds.length };
}
