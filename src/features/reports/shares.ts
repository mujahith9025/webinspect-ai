import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeUntrustedCrawledText } from "@/features/ai/guardrails";
import type { AgencyBrandProfile } from "./branding";
import {
  normalizeReportSections,
  normalizeReportTemplate,
  type ReportSectionId,
  type ReportTemplateId,
} from "./templates";

export interface ReportShareSummary {
  id: string;
  auditId: string;
  orgId: string | null;
  label: string;
  includeAi: boolean;
  template: ReportTemplateId;
  sections: ReportSectionId[];
  brandingSnapshot: AgencyBrandProfile | null;
  expiresAt: string;
  revokedAt: string | null;
  lastAccessedAt: string | null;
  accessCount: number;
  createdAt: string;
  status: "active" | "revoked" | "expired";
}

export interface ReportCommentRow {
  id: string;
  shareId: string;
  authorName: string;
  authorRole: "client_reviewer" | "agency_lead";
  body: string;
  createdAt: string;
}

export interface ReportAcknowledgementRow {
  id: string;
  shareId: string;
  findingId: string | null;
  ruleId: string | null;
  acknowledgedByName: string;
  statusNote: string;
  createdAt: string;
}

export type ResolveShareResult =
  | {
      ok: true;
      share: {
        id: string;
        auditId: string;
        orgId: string | null;
        label: string;
        includeAi: boolean;
        template: ReportTemplateId;
        sections: ReportSectionId[];
        brandingSnapshot: AgencyBrandProfile | null;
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
  org_id?: string | null;
  label: string;
  include_ai: boolean;
  template?: string | null;
  sections_json?: unknown;
  branding_snapshot_json?: unknown;
  expires_at: string;
  revoked_at: string | null;
  last_accessed_at: string | null;
  access_count: number;
  created_at: string;
}): ReportShareSummary {
  const template = normalizeReportTemplate(row.template);
  return {
    id: row.id,
    auditId: row.audit_id,
    orgId: row.org_id ?? null,
    label: row.label,
    includeAi: Boolean(row.include_ai),
    template,
    sections: normalizeReportSections(row.sections_json, template),
    brandingSnapshot: (row.branding_snapshot_json as AgencyBrandProfile | null) ?? null,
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
  orgId?: string | null;
  guestTokenHash: string | null;
  label?: string;
  expiresInHours?: number;
  includeAi?: boolean;
  template?: ReportTemplateId;
  sections?: ReportSectionId[];
  brandingSnapshot?: AgencyBrandProfile | null;
}): Promise<{ share: ReportShareSummary; rawToken: string; sharePath: string }> {
  const rawToken = generateShareToken();
  const tokenHash = hashShareToken(rawToken);
  const clampedHours = Math.min(Math.max(params.expiresInHours ?? 168, 1), 24 * 90);
  const expiresAt = new Date(Date.now() + clampedHours * 60 * 60 * 1000).toISOString();
  const cleanLabel =
    sanitizeUntrustedCrawledText(params.label ?? "Private inspection share", 110) ||
    "Private inspection share";
  const template = normalizeReportTemplate(params.template);
  const sections = normalizeReportSections(params.sections, template);

  const { data, error } = await params.admin
    .from("report_shares")
    .insert({
      audit_id: params.auditId,
      org_id: params.orgId ?? null,
      user_id: params.userId,
      guest_token_hash: params.guestTokenHash,
      token_hash: tokenHash,
      label: cleanLabel,
      include_ai: params.includeAi ?? true,
      template,
      sections_json: sections,
      branding_snapshot_json: params.brandingSnapshot ?? null,
      expires_at: expiresAt,
    })
    .select(
      "id, audit_id, org_id, label, include_ai, template, sections_json, branding_snapshot_json, expires_at, revoked_at, last_accessed_at, access_count, created_at"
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
      "id, audit_id, org_id, label, include_ai, template, sections_json, branding_snapshot_json, expires_at, revoked_at, last_accessed_at, access_count, created_at"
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
  skipAccessBump?: boolean;
}): Promise<ResolveShareResult> {
  if (!params.rawToken || params.rawToken.length < 16 || params.rawToken.length > 128) {
    return { ok: false, reason: "not_found" };
  }

  const tokenHash = hashShareToken(params.rawToken);
  const { data, error } = await params.admin
    .from("report_shares")
    .select(
      "id, audit_id, org_id, label, include_ai, template, sections_json, branding_snapshot_json, expires_at, revoked_at, access_count, created_at"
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

  if (!params.skipAccessBump) {
    await params.admin
      .from("report_shares")
      .update({
        access_count: (data.access_count ?? 0) + 1,
        last_accessed_at: new Date(params.nowMs ?? Date.now()).toISOString(),
      })
      .eq("id", data.id);
  }

  const template = normalizeReportTemplate(data.template);
  return {
    ok: true,
    share: {
      id: data.id,
      auditId: data.audit_id,
      orgId: (data.org_id as string | null) ?? null,
      label: data.label,
      includeAi: Boolean(data.include_ai),
      template,
      sections: normalizeReportSections(data.sections_json, template),
      brandingSnapshot:
        (data.branding_snapshot_json as AgencyBrandProfile | null) ?? null,
      expiresAt: data.expires_at,
      createdAt: data.created_at,
    },
  };
}

export async function listReportInteractions(
  admin: SupabaseClient,
  shareId: string
): Promise<{
  comments: ReportCommentRow[];
  acknowledgements: ReportAcknowledgementRow[];
}> {
  const [commentsRes, acksRes] = await Promise.all([
    admin
      .from("report_comments")
      .select("id, share_id, author_name, author_role, body, created_at")
      .eq("share_id", shareId)
      .order("created_at", { ascending: true })
      .limit(100),
    admin
      .from("report_acknowledgements")
      .select(
        "id, share_id, finding_id, rule_id, acknowledged_by_name, status_note, created_at"
      )
      .eq("share_id", shareId)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  return {
    comments: (commentsRes.data ?? []).map((r) => ({
      id: r.id as string,
      shareId: r.share_id as string,
      authorName: r.author_name as string,
      authorRole:
        (r.author_role as "client_reviewer" | "agency_lead") ?? "client_reviewer",
      body: r.body as string,
      createdAt: r.created_at as string,
    })),
    acknowledgements: (acksRes.data ?? []).map((r) => ({
      id: r.id as string,
      shareId: r.share_id as string,
      findingId: (r.finding_id as string | null) ?? null,
      ruleId: (r.rule_id as string | null) ?? null,
      acknowledgedByName: r.acknowledged_by_name as string,
      statusNote: r.status_note as string,
      createdAt: r.created_at as string,
    })),
  };
}

export async function addReportComment(
  admin: SupabaseClient,
  params: {
    shareId: string;
    auditId: string;
    orgId: string | null;
    authorName: string;
    authorRole?: "client_reviewer" | "agency_lead";
    body: string;
  }
): Promise<ReportCommentRow> {
  const cleanAuthor =
    sanitizeUntrustedCrawledText(params.authorName, 80) || "Client Reviewer";
  const cleanBody = sanitizeUntrustedCrawledText(params.body, 1500);
  if (!cleanBody) {
    throw new Error("Comment text cannot be empty.");
  }

  const { data, error } = await admin
    .from("report_comments")
    .insert({
      share_id: params.shareId,
      audit_id: params.auditId,
      org_id: params.orgId,
      author_name: cleanAuthor,
      author_role: params.authorRole ?? "client_reviewer",
      body: cleanBody,
    })
    .select("id, share_id, author_name, author_role, body, created_at")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to save client comment.");
  }

  return {
    id: data.id as string,
    shareId: data.share_id as string,
    authorName: data.author_name as string,
    authorRole:
      (data.author_role as "client_reviewer" | "agency_lead") ?? "client_reviewer",
    body: data.body as string,
    createdAt: data.created_at as string,
  };
}

export async function addReportAcknowledgement(
  admin: SupabaseClient,
  params: {
    shareId: string;
    auditId: string;
    orgId: string | null;
    findingId?: string | null;
    ruleId?: string | null;
    acknowledgedByName: string;
    statusNote?: string;
  }
): Promise<ReportAcknowledgementRow> {
  const cleanName =
    sanitizeUntrustedCrawledText(params.acknowledgedByName, 80) || "Client Stakeholder";
  const cleanNote =
    sanitizeUntrustedCrawledText(
      params.statusNote ?? "Acknowledged action item",
      380
    ) || "Acknowledged action item";

  const { data, error } = await admin
    .from("report_acknowledgements")
    .insert({
      share_id: params.shareId,
      audit_id: params.auditId,
      org_id: params.orgId,
      finding_id: params.findingId ?? null,
      rule_id: params.ruleId ?? null,
      acknowledged_by_name: cleanName,
      status_note: cleanNote,
    })
    .select(
      "id, share_id, finding_id, rule_id, acknowledged_by_name, status_note, created_at"
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to record action acknowledgement.");
  }

  return {
    id: data.id as string,
    shareId: data.share_id as string,
    findingId: (data.finding_id as string | null) ?? null,
    ruleId: (data.rule_id as string | null) ?? null,
    acknowledgedByName: data.acknowledged_by_name as string,
    statusNote: data.status_note as string,
    createdAt: data.created_at as string,
  };
}
