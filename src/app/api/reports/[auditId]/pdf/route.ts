import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { generateGroundedExecutiveSummary } from "@/features/ai/explainer";
import {
  buildGroundedExecutiveInput,
  createSupabaseAiCacheStore,
} from "@/features/ai/store";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { loadLogoPngBytesForBranding } from "@/features/reports/approvals";
import { getOrgBranding } from "@/features/reports/branding";
import { generateInspectionPdfBytes } from "@/features/reports/pdf-generator";
import {
  normalizeReportSections,
  normalizeReportTemplate,
} from "@/features/reports/templates";
import { loadReportProgressSummary } from "@/features/reports/progress";
import { hydrateWorkspaceFromAudit } from "@/features/workspace/loader";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> }
) {
  const startedAt = Date.now();
  const { auditId } = await context.params;
  if (!z.string().uuid().safeParse(auditId).success) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: LEDGER_ERRORS.NOT_FOUND.happened,
        nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
      },
      { status: 404 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "PDF_EXPORT_UNAVAILABLE",
        happened: "Database credentials are unavailable to export PDF.",
        nextAction: "Check server Supabase configuration and retry.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const store = createSupabaseAuditStore(admin);
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

  const auth = await authorizeAuditAccess(store, auditId, identity);
  if (!auth.ok) {
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      { error: notice.code, happened: notice.happened, nextAction: notice.nextAction },
      { status: auth.status }
    );
  }

  const workspace = await hydrateWorkspaceFromAudit(store, auth.audit, {
    isAuthenticated: Boolean(user),
    userEmail: user?.email ?? null,
  });

  const includeAi = request.nextUrl.searchParams.get("includeAi") !== "0";
  const templateParam = request.nextUrl.searchParams.get("template");
  const sectionsParam = request.nextUrl.searchParams.get("sections");
  const branding = auth.audit.org_id
    ? await getOrgBranding(admin, auth.audit.org_id)
    : null;
  const template = templateParam
    ? normalizeReportTemplate(templateParam)
    : branding?.defaultTemplate;
  const parsedSections = sectionsParam
    ? normalizeReportSections(sectionsParam.split(","), template)
    : branding?.sectionOrder;

  const logoPngBytes = branding?.logoStoragePath
    ? await loadLogoPngBytesForBranding(admin, branding.logoStoragePath)
    : null;

  const comparisonSummary =
    template === "progress"
      ? await loadReportProgressSummary({
          store,
          currentAudit: auth.audit,
          currentScores: workspace.scores,
          currentPages: workspace.pages,
          currentFindings: workspace.rawFindings,
          baselineCandidate: workspace.previousAudit,
          availableAudits: workspace.availableAudits,
        })
      : null;

  let executiveSummary = null;
  if (includeAi) {
    try {
      const execInput = buildGroundedExecutiveInput({
        audit: auth.audit,
        runSummary: workspace.runSummary,
      });
      const cacheStore = createSupabaseAiCacheStore(admin);
      const summaryResult = await generateGroundedExecutiveSummary({
        input: execInput,
        userId: identity.userId,
        guestTokenHash: identity.guestTokenHash,
        cacheStore,
      });
      executiveSummary = summaryResult.data;
    } catch {
      // PDF export must still succeed cleanly if AI summary fails
      executiveSummary = null;
    }
  }

  const pdfBytes = await withServerSpan(
    "reports.pdf.generate",
    {
      audit_id: auth.audit.id,
      include_ai: includeAi,
    },
    async () =>
      generateInspectionPdfBytes({
        audit: auth.audit,
        runSummary: workspace.runSummary,
        performanceMetrics: workspace.performanceMetrics,
        executiveSummary,
        includeAiSummary: includeAi,
        branding,
        template,
        sections: parsedSections,
        logoPngBytes,
        comparisonSummary,
      })
  );

  // Best-effort archival persistence to audit-reports storage bucket + reports table
  try {
    const storagePath = auth.audit.org_id
      ? `reports/${auth.audit.org_id}/root/${auth.audit.id}/inspection-ledger.pdf`
      : `audits/${auth.audit.id}/inspection-ledger.pdf`;
    await admin.storage.from("audit-reports").upload(storagePath, pdfBytes, {
      contentType: "application/pdf",
      upsert: true,
    });
    await admin.from("reports").insert({
      audit_id: auth.audit.id,
      user_id: identity.userId,
      format: "pdf",
      storage_bucket: "audit-reports",
      storage_path: storagePath,
      byte_size: pdfBytes.byteLength,
    });
  } catch {
    // Non-fatal: still stream PDF directly to user
  }

  let filenameHost = "site";
  try {
    filenameHost = new URL(auth.audit.target_url).hostname.replace(
      /[^a-zA-Z0-9.-]/g,
      "-"
    );
  } catch {
    // fallback
  }

  emitProductionMetric("reports.pdf.latency_ms", Date.now() - startedAt, {
    includeAi: String(includeAi),
    outcome: "ok",
  });
  emitProductionMetric("reports.pdf.size_bytes", pdfBytes.byteLength, {
    includeAi: String(includeAi),
  });
  logOperationalEvent("info", "reports.pdf.exported", {
    auditId: auth.audit.id,
    includeAi,
    bytes: pdfBytes.byteLength,
    latencyMs: Date.now() - startedAt,
  });

  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="webinspect-${filenameHost}-ledger.pdf"`,
      "Cache-Control": "private, no-store, max-age=0",
      "CDN-Cache-Control": "no-store",
      Vary: "Cookie, Authorization, Host",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
}
