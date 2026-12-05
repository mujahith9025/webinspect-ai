import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeUntrustedCrawledText } from "@/features/ai/guardrails";

export interface ReportShareSummary {
  id: string;
  auditId: string;
  label: string;
  includeAi: boolean;
  expiresAt: string;
  revokedAt: string | null;
  lastAccessedAt: string | null;
  accessCount: number;
  createdAt: string;
  status: "active" | "revoked" | "expired";
}

export type ResolveShareResult =
  | {
      ok: true;
      share: {
        id: string;
        auditId: string;
        label: string;
        includeAi: boolean;
        expiresAt: string;
        createdAt: string;
      };
    }
  | {
      ok: false;
      reason: "not_found" | "revoked" | "expired";
    };

export function generateShareToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function hashShareToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function computeShareStatus(
  row: { revoked_at: string | null; expires_at: string },
  nowMs = Date.now()
): "active" | "revoked" | "expired" {
  if (row.revoked_at) return "revoked";
  if (new Date(row.expires_at).getTime() <= nowMs) return "expired";
  return "active";
}

export function mapShareRowToSummary(row: {
  id: string;
  audit_id: string;
  label: string;
  include_ai: boolean;
  expires_at: string;
  revoked_at: string | null;
  last_accessed_at: string | null;
  access_count: number;
  created_at: string;
}): ReportShareSummary {
  return {
    id: row.id,
    auditId: row.audit_id,
    label: row.label,
    includeAi: Boolean(row.include_ai),
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    lastAccessedAt: row.last_accessed_at,
    accessCount: row.access_count ?? 0,
    createdAt: row.created_at,
    status: computeShareStatus(row),
  };
}

export async function createReportShareLink(params: {
  admin: SupabaseClient;
  auditId: string;
  userId: string | null;
  guestTokenHash: string | null;
  label?: string;
  expiresInHours?: number;
  includeAi?: boolean;
}): Promise<{ share: ReportShareSummary; rawToken: string; sharePath: string }> {
  const rawToken = generateShareToken();
  const tokenHash = hashShareToken(rawToken);
  const clampedHours = Math.min(Math.max(params.expiresInHours ?? 168, 1), 24 * 90);
  const expiresAt = new Date(Date.now() + clampedHours * 60 * 60 * 1000).toISOString();
  const cleanLabel =
    sanitizeUntrustedCrawledText(params.label ?? "Private inspection share", 110) ||
    "Private inspection share";

  const { data, error } = await params.admin
    .from("report_shares")
    .insert({
      audit_id: params.auditId,
      user_id: params.userId,
      guest_token_hash: params.guestTokenHash,
      token_hash: tokenHash,
      label: cleanLabel,
      include_ai: params.includeAi ?? true,
      expires_at: expiresAt,
    })
    .select(
      "id, audit_id, label, include_ai, expires_at, revoked_at, last_accessed_at, access_count, created_at"
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to create report share link.");
  }

  return {
    share: mapShareRowToSummary(data),
    rawToken,
    sharePath: `/r/${rawToken}`,
  };
}

export async function listReportSharesForAudit(params: {
  admin: SupabaseClient;
  auditId: string;
}): Promise<ReportShareSummary[]> {
  const { data, error } = await params.admin
    .from("report_shares")
    .select(
      "id, audit_id, label, include_ai, expires_at, revoked_at, last_accessed_at, access_count, created_at"
    )
    .eq("audit_id", params.auditId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error || !data) return [];
  return data.map(mapShareRowToSummary);
}

export async function resolveActiveShareByToken(params: {
  admin: SupabaseClient;
  rawToken: string;
  nowMs?: number;
}): Promise<ResolveShareResult> {
  if (!params.rawToken || params.rawToken.length < 16 || params.rawToken.length > 128) {
    return { ok: false, reason: "not_found" };
  }

  const tokenHash = hashShareToken(params.rawToken);
  const { data, error } = await params.admin
    .from("report_shares")
    .select(
      "id, audit_id, label, include_ai, expires_at, revoked_at, access_count, created_at"
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error || !data) {
    return { ok: false, reason: "not_found" };
  }

  const status = computeShareStatus(data, params.nowMs ?? Date.now());
  if (status === "revoked") {
    return { ok: false, reason: "revoked" };
  }
  if (status === "expired") {
    return { ok: false, reason: "expired" };
  }

  await params.admin
    .from("report_shares")
    .update({
      access_count: (data.access_count ?? 0) + 1,
      last_accessed_at: new Date(params.nowMs ?? Date.now()).toISOString(),
    })
    .eq("id", data.id);

  return {
    ok: true,
    share: {
      id: data.id,
      auditId: data.audit_id,
      label: data.label,
      includeAi: Boolean(data.include_ai),
      expiresAt: data.expires_at,
      createdAt: data.created_at,
    },
  };
}
