import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { IssuesExplorerClient } from "@/components/IssuesExplorerClient";
import { LoadingState, SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { isGitHubIssuesEnabled } from "@/flags";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";

export const metadata: Metadata = {
  title: "Issue Explorer | WebInspect AI",
  description:
    "Filterable inspection ledger table of findings paired with CSS selectors, status resolution, bulk actions, CSV export, and plain-language fixes.",
};

async function IssuesPageContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const [ctx, githubIssuesEnabled] = await Promise.all([
    loadWorkspaceContext({ auditId, forceSample }),
    isGitHubIssuesEnabled(),
  ]);
  const initialFilters = {
    q: typeof sp.q === "string" ? sp.q : undefined,
    category: typeof sp.category === "string" ? sp.category : undefined,
    severity: typeof sp.severity === "string" ? sp.severity : undefined,
    page: typeof sp.page === "string" ? sp.page : undefined,
    status: typeof sp.status === "string" ? sp.status : undefined,
    sort: typeof sp.sort === "string" ? sp.sort : undefined,
    group: typeof sp.group === "string" ? sp.group : undefined,
  };

  return (
    <div className="space-y-8">
      {ctx.isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${ctx.runSummary.targetUrl} · ${ctx.findings.length} SAMPLE FINDINGS`}
        />
      )}

      <section
        aria-labelledby="issues-heading"
        className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
      >
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            04 // ISSUE EXPLORER{" "}
            {ctx.audit ? `· RUN ${ctx.audit.id.slice(0, 8).toUpperCase()}` : ""}
          </p>
          <h1
            id="issues-heading"
            className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight"
          >
            Findings &amp; Selector Evidence
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
            Filter every rule failure by layer, severity, route path, or resolution
            status. Every claim links to exact markup proof, bulk workflow actions, and
            CSV export.
          </p>
        </div>

        <Link
          href={`/overview${ctx.audit ? `?auditId=${encodeURIComponent(ctx.audit.id)}` : ""}`}
          className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start md:self-auto"
        >
          Back to Overview
        </Link>
      </section>

      <IssuesExplorerClient
        findings={ctx.findings}
        auditId={ctx.audit?.id ?? null}
        initialFilters={initialFilters}
        githubIssuesEnabled={githubIssuesEnabled}
      />
    </div>
  );
}

export default function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 04">
      <Suspense fallback={<LoadingState label="LOADING ISSUE EXPLORER" rows={6} />}>
        <IssuesPageContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
