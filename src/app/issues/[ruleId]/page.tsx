import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EvidenceBlock, MarginNote } from "@/components/ledger/LedgerDataDisplay";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { SampleBanner, SeverityMark } from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { pagePathToSlug } from "@/lib/page-slug";
import { SAMPLE_FINDINGS, SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Finding Detail | WebInspect AI",
  description: "Focused 1:1 snippet-to-margin-note finding proof and code patch sheet.",
};

export function generateStaticParams() {
  return SAMPLE_FINDINGS.map((finding) => ({ ruleId: finding.ruleId }));
}

export default async function FindingDetailPage({
  params,
}: {
  params: Promise<{ ruleId: string }>;
}) {
  const { ruleId } = await params;
  const finding = SAMPLE_FINDINGS.find(
    (f) => f.ruleId.toLowerCase() === ruleId.toLowerCase()
  );

  if (!finding) {
    notFound();
  }

  let routePath = "/";
  try {
    routePath = new URL(finding.pageUrl).pathname;
  } catch {
    routePath = "/";
  }

  return (
    <LedgerShell sheetCode={`SHEET 04 // ${finding.ruleId}`}>
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${SAMPLE_INSPECTION_RUN.targetUrl} · RULE ${finding.ruleId}`}
        />

        <nav
          aria-label="Breadcrumb"
          className="font-mono-ledger text-xs text-[var(--ink-muted)]"
        >
          <Link
            href="/issues"
            className="underline underline-offset-4 hover:text-[var(--ink)]"
          >
            Issues
          </Link>{" "}
          / <span>{finding.ruleId}</span>
        </nav>

        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <SeverityMark severity={finding.severity} />
              <span className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                {finding.category} · CONFIDENCE {finding.confidence} · EFFORT{" "}
                {finding.effort}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              {finding.ruleId}: {finding.evidence}
            </h1>
            <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
              Affected URL:{" "}
              <Link
                href={`/pages/${pagePathToSlug(routePath)}`}
                className="underline underline-offset-4 hover:text-[var(--signal)]"
              >
                {finding.pageUrl}
              </Link>
            </p>
          </div>

          <Link
            href="/issues"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
          >
            All Findings
          </Link>
        </header>

        {/* Direction C 1:1 snippet-to-margin-note alignment */}
        <section
          aria-labelledby="paired-proof-heading"
          className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start"
        >
          <div className="lg:col-span-7 space-y-3">
            <h2
              id="paired-proof-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              CAPTURED SELECTOR &amp; DOM SNIPPET
            </h2>
            <EvidenceBlock
              pageUrl={finding.pageUrl}
              selector={finding.selector}
              snippet={finding.snippet}
              evidence={finding.evidence}
            />
          </div>

          <div className="lg:col-span-5 space-y-3">
            <h2 className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              ARCHIVAL MARGIN NOTE &amp; PATCH
            </h2>
            <MarginNote
              pointLeft
              label={`1:1 ANNOTATION // ${finding.ruleId}`}
              title="Why it matters & exact fix"
              whyItMatters={finding.whyItMatters}
              howToFix={finding.howToFix}
              codePatch={finding.codePatch}
              critical={finding.severity === "critical"}
            />
          </div>
        </section>
      </div>
    </LedgerShell>
  );
}
