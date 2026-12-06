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

export type ParsedTenantStoragePath =
  | { kind: "personal"; normalizedPath: string }
  | {
      kind: "org";
      normalizedPath: string;
      orgId: string;
      folderId: string | null;
    };

export function validateTenantStoragePath(
  userId: string,
  objectPath: string
): { ok: true; parsed: ParsedTenantStoragePath } | { ok: false; reason: string } {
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

  if (cleaned.startsWith(`${userId}/`) && cleaned.length > userId.length + 1) {
    return {
      ok: true,
      parsed: { kind: "personal", normalizedPath: cleaned },
    };
  }

  // Org path format: org/<orgUuid>/<folderUuid|root>/<auditOrSubpath>/file
  const parts = cleaned.split("/").filter(Boolean);
  if (parts[0] === "org" && parts.length >= 4) {
    const orgId = parts[1];
    const folderSeg = parts[2];
    if (!z.string().uuid().safeParse(orgId).success) {
      return { ok: false, reason: "Invalid organization storage prefix." };
    }
    if (folderSeg !== "root" && !z.string().uuid().safeParse(folderSeg).success) {
      return { ok: false, reason: "Invalid organization folder storage prefix." };
    }
    return {
      ok: true,
      parsed: {
        kind: "org",
        normalizedPath: cleaned,
        orgId,
        folderId: folderSeg === "root" ? null : folderSeg,
      },
    };
  }

  return {
    ok: false,
    reason: `Storage path must sit inside your user prefix (${userId}/) or an accessible organization prefix (org/<orgId>/...).`,
  };
}
