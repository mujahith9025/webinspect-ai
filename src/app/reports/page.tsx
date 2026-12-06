import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ReportsClient } from "@/components/ReportsClient";
import { LoadingState, SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { getAuthenticatedUser } from "@/features/auth/session";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { getUserOrgRole } from "@/features/orgs/store";
import { listOrgReportApprovals } from "@/features/reports/approvals";
import { getOrgBranding } from "@/features/reports/branding";
import { listReportSharesForAudit } from "@/features/reports/shares";
import { loadReportProgressSummary } from "@/features/reports/progress";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { isBrandedReportingEnabled } from "@/flags";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Reports & Branded Studio | WebInspect AI",
  description:
    "Archival PDF dossier, agency brand kits, WCAG contrast validation, section builder, scheduled approval queue, and private revocable shares.",
  robots: {
    index: false,
    follow: false,
  },
};

async function ReportsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const [ctx, user] = await Promise.all([
    loadWorkspaceContext({ auditId, forceSample }),
    getAuthenticatedUser(),
  ]);

  const brandedEnabled = await isBrandedReportingEnabled({
    userId: user?.id,
    email: user?.email,
  });

  const admin = !ctx.isSample && ctx.audit ? createSupabaseAdminClient() : null;
  const orgId = ctx.audit?.org_id ?? null;

  const [initialShares, orgRole, initialBranding, initialApprovals] =
    admin && ctx.audit
      ? await Promise.all([
          listReportSharesForAudit({ admin, auditId: ctx.audit.id }),
          orgId && user ? getUserOrgRole(admin, orgId, user.id) : null,
          orgId ? getOrgBranding(admin, orgId) : null,
          orgId ? listOrgReportApprovals(admin, orgId) : [],
        ])
      : [[], null, null, []];

  const comparisonSummary =
    admin && !ctx.isSample && ctx.audit
      ? await loadReportProgressSummary({
          store: createSupabaseAuditStore(admin),
          currentAudit: ctx.audit,
          currentScores: ctx.scores,
          currentPages: ctx.pages,
          currentFindings: ctx.rawFindings,
          baselineCandidate: ctx.previousAudit,
          availableAudits: ctx.availableAudits,
        })
      : null;

  const auditQuery =
    ctx.audit && !ctx.isSample ? `?auditId=${encodeURIComponent(ctx.audit.id)}` : "";

  return (
    <div className="space-y-8">
      {ctx.isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${ctx.runSummary.targetUrl} · EXPORT SPECIMEN`}
        />
      )}

      <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            08 // REPORT COVER, BRANDED STUDIO, PDF &amp; PRIVATE SHARES
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
            PDF Dossier, Executive Briefing &amp; Share Links
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
            Download an archival or agency-branded multi-page PDF, customize report
            templates and section order with WCAG contrast validation, approve scheduled
            reports, or issue revocable expiring client portal links.
          </p>
        </div>

        <Link
          href={`/overview${auditQuery}`}
          className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
        >
          Back to Overview
        </Link>
      </header>

      <ReportsClient
        run={ctx.runSummary}
        audit={ctx.audit}
        isSample={ctx.isSample}
        initialShares={initialShares}
        orgRole={orgRole}
        initialBranding={initialBranding}
        initialApprovals={initialApprovals}
        brandedFeatureEnabled={brandedEnabled}
        performanceMetrics={ctx.performanceMetrics}
        comparisonSummary={comparisonSummary}
      />
    </div>
  );
}

export default function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 08">
      <Suspense fallback={<LoadingState label="LOADING REPORT STUDIO" rows={6} />}>
        <ReportsContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
