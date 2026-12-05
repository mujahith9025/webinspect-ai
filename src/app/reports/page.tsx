import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ReportsClient } from "@/components/ReportsClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState, SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { listReportSharesForAudit } from "@/features/reports/shares";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Reports & Export | WebInspect AI",
  description:
    "Archival B&W PDF dossier, grounded executive summary, private revocable share links, Markdown, and JSON exports.",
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
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const ctx = await loadWorkspaceContext({ auditId, forceSample });
  const admin = !ctx.isSample && ctx.audit ? createSupabaseAdminClient() : null;
  const initialShares =
    admin && ctx.audit
      ? await listReportSharesForAudit({ admin, auditId: ctx.audit.id })
      : [];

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
            08 // REPORT COVER, PDF &amp; PRIVATE SHARES
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
            PDF Dossier, Executive Briefing &amp; Share Links
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
            Download an archival black-and-white multi-page PDF, generate a grounded
            executive summary, or issue revocable expiring share links marked{" "}
            <code>noindex</code>.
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
      <Suspense fallback={<LoadingState label="LOADING REPORT DOSSIER" rows={5} />}>
        <ReportsContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
