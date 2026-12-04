import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { sanitizeNextPath } from "@/features/auth/validation";
import {
  hashGuestTokenId,
  signGuestTokenCookie,
  verifyGuestTokenCookie,
} from "@/features/guest/quota";
import { normalizeProjectOrigin } from "@/features/projects/schemas";
import { validateUserStoragePath } from "@/features/storage/signed-urls";
import { validateEnvSchema } from "@/lib/env";

function readLocalEnvIfPresent(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  const result: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return result;
}

describe("Phase 2 Environment Schema & Security Guards", () => {
  it("validates public, preview, and local env configuration cleanly", () => {
    const valid = validateEnvSchema({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_valid_example_key",
      NEXT_PUBLIC_SITE_URL: "https://webinspect.example",
      VERCEL_ENV: "preview",
    });
    expect(valid.success).toBe(true);

    const invalid = validateEnvSchema({
      NEXT_PUBLIC_SUPABASE_URL: "not-a-url",
      VERCEL_ENV: "preview",
    });
    expect(invalid.success).toBe(false);
  });

  it("signs and verifies guest quota HMAC tokens and rejects tampered cookies", () => {
    const secret = "test-guest-hmac-secret-minimum-16";
    const tokenId = "guestToken_0123456789ABCDEF";
    const cookieVal = signGuestTokenCookie(tokenId, secret);

    const verified = verifyGuestTokenCookie(cookieVal, secret);
    expect(verified).not.toBeNull();
    expect(verified?.tokenId).toBe(tokenId);
    expect(verified?.tokenHash).toBe(hashGuestTokenId(tokenId));

    // Tampered token or wrong secret must fail
    expect(verifyGuestTokenCookie(`${cookieVal}tampered`, secret)).toBeNull();
    expect(verifyGuestTokenCookie(cookieVal, "different-hmac-secret-value")).toBeNull();
    expect(verifyGuestTokenCookie("invalid", secret)).toBeNull();
  });

  it("rejects open redirects in auth next parameter", () => {
    expect(sanitizeNextPath("/projects")).toBe("/projects");
    expect(sanitizeNextPath("/settings?tab=env")).toBe("/settings?tab=env");
    expect(sanitizeNextPath("//evil.example")).toBe("/projects");
    expect(sanitizeNextPath("https://evil.example")).toBe("/projects");
    expect(sanitizeNextPath("")).toBe("/projects");
  });

  it("rejects SSRF hosts during project origin normalization", () => {
    expect(normalizeProjectOrigin("http://127.0.0.1:8080").ok).toBe(false);
    expect(normalizeProjectOrigin("http://169.254.169.254/latest").ok).toBe(false);
    expect(normalizeProjectOrigin("https://localhost/admin").ok).toBe(false);

    const ok = normalizeProjectOrigin("example.com/pricing");
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.origin).toBe("https://example.com");
      expect(ok.normalizedHost).toBe("example.com");
    }
  });

  it("enforces user-prefix confinement and blocks path traversal on private storage paths", () => {
    const uid = "11111111-1111-4111-8111-111111111111";
    const otherUid = "22222222-2222-4222-8222-222222222222";

    expect(validateUserStoragePath(uid, `${uid}/audit-1/home.webp`)).toEqual({
      ok: true,
      normalizedPath: `${uid}/audit-1/home.webp`,
    });

    expect(validateUserStoragePath(uid, `${otherUid}/audit-1/home.webp`).ok).toBe(
      false
    );
    expect(validateUserStoragePath(uid, `${uid}/../${otherUid}/secret.json`).ok).toBe(
      false
    );
  });

  it("denies anonymous PostgREST reads across all protected tables when Supabase is configured", async () => {
    const localEnv = readLocalEnvIfPresent();
    const url =
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? localEnv.NEXT_PUBLIC_SUPABASE_URL;
    const key =
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      localEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !key) {
      return;
    }

    const anonClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const tables = [
      "profiles",
      "projects",
      "audits",
      "pages",
      "links",
      "images",
      "findings",
      "scores",
      "ai_explanations",
      "reports",
      "schedules",
      "usage_events",
    ] as const;

    for (const table of tables) {
      const { data, error } = await anonClient.from(table).select("*").limit(1);
      // Either PostgREST returns permission denied (42501) or RLS yields 0 rows; anon can never read rows.
      expect(data ?? []).toHaveLength(0);
      if (error) {
        expect(["42501", "PGRST301"]).toContain(error.code);
      }
    }
  });
});
