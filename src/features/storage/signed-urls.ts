import { z } from "zod";

export const PRIVATE_STORAGE_BUCKETS = ["audit-screenshots", "audit-reports"] as const;

export const SignedUrlRequestSchema = z.object({
  bucket: z.enum(PRIVATE_STORAGE_BUCKETS),
  path: z.string().trim().min(3).max(500),
  mode: z.enum(["download", "upload"]).default("download"),
  expiresInSeconds: z.number().int().min(60).max(300).default(120),
});

export function validateUserStoragePath(
  userId: string,
  objectPath: string
): { ok: true; normalizedPath: string } | { ok: false; reason: string } {
  const cleaned = objectPath.replace(/^\/+/, "");
  if (
    !cleaned ||
    cleaned.includes("..") ||
    cleaned.includes("\\") ||
    cleaned.includes("\0")
  ) {
    return {
      ok: false,
      reason: "Invalid storage object path (path traversal or null byte rejected).",
    };
  }

  const expectedPrefix = `${userId}/`;
  if (!cleaned.startsWith(expectedPrefix) || cleaned.length <= expectedPrefix.length) {
    return {
      ok: false,
      reason: `Storage path must sit inside your user prefix (${expectedPrefix}).`,
    };
  }

  return { ok: true, normalizedPath: cleaned };
}
