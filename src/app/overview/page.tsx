import type { Metadata } from "next";
import Link from "next/link";
import { InspectionLedgerWorkspace } from "@/components/InspectionLedgerWorkspace";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import {
  LedgerTable,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import {
  NotMeasuredBadge,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";
import type { CategoryScore } from "@/types/inspection";

export const metadata: Metadata = {
  title: "Overview | WebInspect AI",
  description:
    "Run overview ledger sheet showing weighted Site Core score, category weights, and page field matrix.",
};

const CATEGORY_COLUMNS: LedgerColumn<CategoryScore>[] = [
  {
    key: "category",
    header: "Layer",
    render: (row) => (
      <div>
        <span className="font-medium text-[var(--ink)]">{row.label}</span>
        {row.notMeasuredReason && (
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {row.notMeasuredReason}
          </p>
        )}
      </div>
    ),
  },
  {
    key: "weight",
    header: "Weight",
    align: "right",
    render: (row) => (
      <span className="font-mono-ledger text-xs">{row.weight}%</span>
    ),
  },
  {
    key: "status",
    header: "Status",
    render: (row) =>
      row.status === "measured" ? (
        <span className="font-mono-ledger text-xs uppercase text-[var(--ink)]">
          MEASURED
        </span>
      ) : (
        <NotMeasuredBadge />
      ),
  },
  {
    key: "score",
    header: "Score",
    align: "right",
    render: (row) => (
      <span className="ledger-numeral text-sm font-semibold">
        {row.score !== null ? `${row.score}/100` : "—"}
      </span>
    ),
  },
  {
    key: "counts",
    header: "Findings (C/H/M/L)",
    align: "right",
    render: (row) => (
      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
        {row.findingCounts.critical}/{row.findingCounts.high}/
        {row.findingCounts.medium}/{row.findingCounts.low}
      </span>
    ),
  },
];

export default function OverviewPage() {
  return (
    <LedgerShell sheetCode="SHEET 02">
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${SAMPLE_INSPECTION_RUN.targetUrl} · RUN ${SAMPLE_INSPECTION_RUN.id.toUpperCase()} · ${SAMPLE_INSPECTION_RUN.pages.length} PAGES`}
        />

        <section
          aria-labelledby="overview-heading"
          className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
        >
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              02 // INSPECTION OVERVIEW LEDGER
            </p>
            <h1
              id="overview-heading"
              className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight"
            >
              {SAMPLE_INSPECTION_RUN.targetUrl}
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Composite inspection sheet weighting SEO (25%), Performance (25%),
              Accessibility (20%), Link Integrity (10%), Media &amp; Alt (10%),
              and Content (10%). Unmeasured checks never read as passed.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/audit"
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Live Audit Preview
            </Link>
            <Link
              href="/compare"
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Compare Baselines
            </Link>
            <Link
              href="/reports"
              className="ledger-btn border border-[var(--ink)] bg-[var(--ink)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider text-[var(--paper)]"
            >
              Export Cover
            </Link>
          </div>
        </section>

        <section aria-labelledby="layer-weights-heading" className="space-y-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2
              id="layer-weights-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              WEIGHTED LAYER BREAKDOWN (25 / 25 / 20 / 10 / 10 / 10)
            </h2>
            <Link
              href="/issues"
              className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
            >
              Open full issue explorer
            </Link>
          </div>

          <LedgerTable
            caption="Site Core layer weights and measured status"
            columns={CATEGORY_COLUMNS}
            rows={SAMPLE_INSPECTION_RUN.categories}
            rowKey={(row) => row.category}
          />
        </section>

        <InspectionLedgerWorkspace
          run={SAMPLE_INSPECTION_RUN}
          showBanner={false}
        />
      </div>
    </LedgerShell>
  );
}
