import type { Metadata } from "next";
import Link from "next/link";
import { IssuesExplorerClient } from "@/components/IssuesExplorerClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { SAMPLE_FINDINGS, SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Issue Explorer | WebInspect AI",
  description:
    "Filterable inspection ledger table of findings paired with CSS selectors, HTML snippets, and plain-language fixes.",
};

export default function IssuesPage() {
  return (
    <LedgerShell sheetCode="SHEET 03">
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${SAMPLE_INSPECTION_RUN.targetUrl} · ${SAMPLE_FINDINGS.length} SAMPLE FINDINGS`}
        />

        <section
          aria-labelledby="issues-heading"
          className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
        >
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              03 // ISSUE EXPLORER
            </p>
            <h1
              id="issues-heading"
              className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight"
            >
              Findings &amp; Selector Evidence
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Filter every rule failure by layer, severity, route path, or CSS selector.
              Every claim links to exact markup proof.
            </p>
          </div>

          <Link
            href="/overview"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start md:self-auto"
          >
            Back to Overview
          </Link>
        </section>

        <IssuesExplorerClient findings={SAMPLE_FINDINGS} />
      </div>
    </LedgerShell>
  );
}
