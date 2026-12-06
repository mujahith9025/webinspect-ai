import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getUserOrgRole, recordOrgActivity } from "@/features/orgs/store";
import { hydrateWorkspaceFromAudit } from "@/features/workspace/loader";
import { getOrgBranding } from "./branding";
import { generateInspectionPdfBytes } from "./pdf-generator";
import { createReportShareLink } from "./shares";
import {
  normalizeReportSections,
  normalizeReportTemplate,
  type ReportSectionId,
  type ReportTemplateId,
} from "./templates";

export interface ReportApprovalRecord {
  id: string;
  orgId: string;
  scheduleId: string | null;
  auditId: string;
  template: ReportTemplateId;
  sections: ReportSectionId[];
  recipientEmail: string | null;
  pdfStoragePath: string | null;
  shareId: string | null;
  status: "pending_approval" | "approved" | "sent" | "rejected";
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  sentAt: string | null;
  createdAt: string;
}

function mapApprovalRow(row: Record<string, unknown>): ReportApprovalRecord {
  const template = normalizeReportTemplate(row.template);
  return {
    id: row.id as string,
    orgId: row.org_id as string,
    scheduleId: (row.schedule_id as string | null) ?? null,
    auditId: row.audit_id as string,
    template,
    sections: normalizeReportSections(row.sections_json, template),
    recipientEmail: (row.recipient_email as string | null) ?? null,
    pdfStoragePath: (row.pdf_storage_path as string | null) ?? null,
    shareId: (row.share_id as string | null) ?? null,
    status: row.status as ReportApprovalRecord["status"],
    approvedBy: (row.approved_by as string | null) ?? null,
    approvedAt: (row.approved_at as string | null) ?? null,
    rejectedReason: (row.rejected_reason as string | null) ?? null,
    sentAt: (row.sent_at as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

export async function loadLogoPngBytesForBranding(
  admin: SupabaseClient,
  logoStoragePath: string | null
): Promise<Uint8Array | null> {
  if (!logoStoragePath || !logoStoragePath.toLowerCase().endsWith(".png")) {
    return null;
  }
  const { data, error } = await admin.storage
    .from("audit-reports")
    .download(logoStoragePath);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Generates a private branded PDF in `audit-reports` and enqueues a `pending_approval` row.
 * Scheduled reports are NEVER sent or shared externally until explicitly approved.
 */
export async function createPendingReportApproval(
  admin: SupabaseClient,
  params: {
    orgId: string;
    auditId: string;
    scheduleId?: string | null;
    createdBy?: string | null;
    template?: ReportTemplateId;
    sections?: ReportSectionId[];
    recipientEmail?: string | null;
  }
): Promise<ReportApprovalRecord> {
  const store = createSupabaseAuditStore(admin);
  const audit = await store.getAudit(params.auditId);
  if (!audit) {
    throw new Error("NOT_FOUND: Audit not found for branded report generation.");
  }

  const branding = await getOrgBranding(admin, params.orgId);
  const template = normalizeReportTemplate(params.template ?? branding.defaultTemplate);
  const sections = normalizeReportSections(
    params.sections ?? branding.sectionOrder,
    template
  );

  const [workspace, logoPngBytes, projectRow] = await Promise.all([
    hydrateWorkspaceFromAudit(store, audit, {
      isAuthenticated: true,
      userEmail: null,
    }),
    loadLogoPngBytesForBranding(admin, branding.logoStoragePath),
    audit.project_id
      ? admin
          .from("projects")
          .select("folder_id")
          .eq("id", audit.project_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const folderSegment = (projectRow.data?.folder_id as string | null) ?? "root";

  const { data: inserted, error: insertErr } = await admin
    .from("report_approvals")
    .insert({
      org_id: params.orgId,
      schedule_id: params.scheduleId ?? null,
      audit_id: params.auditId,
      created_by: params.createdBy ?? null,
      template,
      sections_json: sections,
      recipient_email: params.recipientEmail?.trim() || null,
      status: "pending_approval",
    })
    .select("*")
    .single();

  if (insertErr || !inserted) {
    throw new Error(insertErr?.message ?? "Failed to queue report approval.");
  }

  const approvalId = inserted.id as string;
  const pdfBytes = await generateInspectionPdfBytes({
    audit,
    runSummary: workspace.runSummary,
    performanceMetrics: workspace.performanceMetrics,
    includeAiSummary: true,
    branding,
    template,
    sections,
    logoPngBytes,
  });

  const pdfStoragePath = `reports/${params.orgId}/${folderSegment}/${params.auditId}/${approvalId}.pdf`;
  const { error: uploadErr } = await admin.storage
    .from("audit-reports")
    .upload(pdfStoragePath, Buffer.from(pdfBytes), {
      contentType: "application/pdf",
      upsert: true,
    });

  if (uploadErr) {
    throw new Error(`Private PDF upload failed: ${uploadErr.message}`);
  }

  const { data: updated, error: updateErr } = await admin
    .from("report_approvals")
    .update({ pdf_storage_path: pdfStoragePath })
    .eq("id", approvalId)
    .select("*")
    .single();

  if (updateErr || !updated) {
    throw new Error(updateErr?.message ?? "Failed to record PDF storage path.");
  }

  await recordOrgActivity(admin, {
    orgId: params.orgId,
    actorUserId: params.createdBy ?? null,
    action: "report.approval_queued",
    targetLabel: `${template} report for audit ${params.auditId.slice(0, 8)} (pending approval)`,
  });

  return mapApprovalRow(updated as Record<string, unknown>);
}

export async function listOrgReportApprovals(
  client: SupabaseClient,
  orgId: string
): Promise<ReportApprovalRecord[]> {
  const { data, error } = await client
    .from("report_approvals")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(40);

  if (error || !data) return [];
  return data.map((row) => mapApprovalRow(row as Record<string, unknown>));
}

export async function decideReportApproval(
  admin: SupabaseClient,
  params: {
    approvalId: string;
    actorUserId: string;
    decision: "approve" | "reject";
    rejectedReason?: string | null;
    siteOrigin?: string | null;
  }
): Promise<{ approval: ReportApprovalRecord; sharePath: string | null }> {
  const { data: row } = await admin
    .from("report_approvals")
    .select("*")
    .eq("id", params.approvalId)
    .maybeSingle();

  if (!row) {
    throw new Error("NOT_FOUND: Scheduled report approval item not found.");
  }

  const orgId = row.org_id as string;
  const [actorRole, branding] = await Promise.all([
    getUserOrgRole(admin, orgId, params.actorUserId),
    params.decision === "approve"
      ? getOrgBranding(admin, orgId)
      : Promise.resolve(null),
  ]);
  if (!hasOrgPermission(actorRole, "editFindings")) {
    throw new Error("FORBIDDEN: Only owners, admins, or analysts can approve reports.");
  }

  if (params.decision === "reject") {
    const { data: rejectedRow, error } = await admin
      .from("report_approvals")
      .update({
        status: "rejected",
        rejected_reason:
          params.rejectedReason?.trim() || "Rejected prior to client send.",
        approved_by: params.actorUserId,
        approved_at: new Date().toISOString(),
      })
      .eq("id", params.approvalId)
      .select("*")
      .single();
    if (error || !rejectedRow) {
      throw new Error(error?.message ?? "Failed to reject scheduled report.");
    }

    await recordOrgActivity(admin, {
      orgId,
      actorUserId: params.actorUserId,
      action: "report.rejected",
      targetLabel: `Rejected scheduled report ${(row.audit_id as string).slice(0, 8)}`,
    });

    return {
      approval: mapApprovalRow(rejectedRow as Record<string, unknown>),
      sharePath: null,
    };
  }

  const template = normalizeReportTemplate(row.template);
  const sections = normalizeReportSections(row.sections_json, template);
  const resolvedBranding = branding!;

  const shareResult = await createReportShareLink({
    admin,
    auditId: row.audit_id as string,
    userId: params.actorUserId,
    orgId,
    guestTokenHash: null,
    label: `${resolvedBranding.agencyName} — ${template.toUpperCase()} Report`,
    expiresInHours: 168,
    includeAi: true,
    template,
    sections,
    brandingSnapshot: resolvedBranding,
  });

  let dispatchedViaEmail = false;
  const recipientEmail = (row.recipient_email as string | null) ?? null;
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const baseOrigin =
    resolvedBranding.customDomain && resolvedBranding.domainVerifiedAt
      ? `https://${resolvedBranding.customDomain}`
      : params.siteOrigin ||
        process.env.NEXT_PUBLIC_SITE_URL ||
        "https://webinspect-ai.vercel.app";

  if (resendKey && recipientEmail) {
    try {
      const resend = new Resend(resendKey);
      const fromAddr =
        process.env.RESEND_FROM_EMAIL?.trim() || "reports@webinspect-ai.example";
      await resend.emails.send({
        from: fromAddr,
        to: recipientEmail,
        subject: `${resolvedBranding.agencyName}: ${resolvedBranding.coverHeadline}`,
        text: `Your ${template} inspection report is approved for review at ${baseOrigin}${shareResult.sharePath}. Link expires in 7 days.`,
      });
      dispatchedViaEmail = true;
    } catch {
      dispatchedViaEmail = false;
    }
  }

  const nowIso = new Date().toISOString();
  const { data: approvedRow, error: updErr } = await admin
    .from("report_approvals")
    .update({
      status: dispatchedViaEmail ? "sent" : "approved",
      share_id: shareResult.share.id,
      approved_by: params.actorUserId,
      approved_at: nowIso,
      sent_at: dispatchedViaEmail ? nowIso : null,
    })
    .eq("id", params.approvalId)
    .select("*")
    .single();

  if (updErr || !approvedRow) {
    throw new Error(updErr?.message ?? "Failed to finalize report approval.");
  }

  await recordOrgActivity(admin, {
    orgId,
    actorUserId: params.actorUserId,
    action: dispatchedViaEmail ? "report.approved_and_sent" : "report.approved",
    targetLabel: `${resolvedBranding.agencyName} (${template}) -> ${recipientEmail ?? "Portal Link"}`,
  });

  return {
    approval: mapApprovalRow(approvedRow as Record<string, unknown>),
    sharePath: shareResult.sharePath,
  };
}
