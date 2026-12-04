import type { Metadata } from "next";
import Link from "next/link";
import {
  LedgerTable,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import {
  NotMeasuredBadge,
  SampleBanner,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import {
  SAMPLE_COMPARE_BASELINES,
  SAMPLE_FINDINGS,
  SAMPLE_ORIGIN,
} from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Compare Runs | WebInspect AI",
  description:
    "Side-by-side archival comparison of baseline and current inspection runs across weighted layers.",
};

type CompareRow = (typeof SAMPLE_COMPARE_BASELINES)[number];

const COMPARE_COLUMNS: LedgerColumn<CompareRow>[] = [
  {
    key: "category",
    header: "Inspection Layer",
    render: (row) => <span className="font-medium">{row.category}</span>,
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
    key: "baseline",
    header: "Baseline (Run 003)",
    align: "right",
    render: (row) =>
      row.baseline !== null ? (
        <span className="ledger-numeral text-sm">{row.baseline}/100</span>
      ) : (
        <NotMeasuredBadge />
      ),
  },
  {
    key: "current",
    header: "Current (Run 004)",
    align: "right",
    render: (row) =>
      row.current !== null ? (
        <span className="ledger-numeral text-sm font-semibold">
          {row.current}/100
        </span>
      ) : (
        <NotMeasuredBadge />
      ),
  },
  {
    key: "delta",
    header: "Delta",
    align: "right",
    render: (row) => {
      if (row.baseline === null || row.current === null) {
        return (
          <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
            —
          </span>
        );
      }
      const delta = row.current - row.baseline;
      const sign = delta > 0 ? `+${delta}` : `${delta}`;
      const isRegression = delta < 0;
      return (
        <span
          className={`font-mono-ledger text-xs font-semibold ${
            isRegression ? "text-[var(--signal)]" : "text-[var(--ink)]"
          }`}
        >
          {sign} {isRegression ? "REGRESSION" : delta > 0 ? "GAIN" : "UNCHANGED"}
        </span>
      );
    },
  },
];

export default function ComparePage() {
  const regressions = SAMPLE_FINDINGS.filter((f) => f.severity === "critical");

  return (
    <LedgerShell sheetCode="SHEET 06">
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${SAMPLE_ORIGIN} · BASELINE RUN 003 vs RUN 004`}
        />

        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              06 // BASELINE COMPARISON LEDGER
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Run 003 vs. Run 004
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Composite Site Core moved from <span className="ledger-numeral font-semibold text-[var(--ink)]">74</span> to{" "}
              <span className="ledger-numeral font-semibold text-[var(--ink)]">78</span>{" "}
              (+4), while Accessibility regressed by 6 points due to an unlabelled submit button in checkout.
            </p>
          </div>

          <Link
            href="/overview"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
          >
            Current Run Overview
          </Link>
        </header>

        <section aria-labelledby="compare-table-heading" className="space-y-3">
          <h2
            id="compare-table-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            LAYER SCORE DELTAS
          </h2>
          <LedgerTable
            caption="Baseline vs current weighted category comparison"
            columns={COMPARE_COLUMNS}
            rows={[...SAMPLE_COMPARE_BASELINES]}
            rowKey={(row) => row.category}
          />
        </section>

        <section aria-labelledby="regression-rules-heading" className="space-y-4">
          <h2
            id="regression-rules-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            CRITICAL REGRESSIONS FLAGGED ({regressions.length})
          </h2>
          <div className="divide-y border">
            {regressions.map((item) => (
              <div
                key={item.ruleId}
                className="p-4 bg-[var(--paper)] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-3">
                    <SeverityMark severity={item.severity} />
                    <span className="font-mono-ledger text-xs font-semibold">
                      {item.ruleId}
                    </span>
                    <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                      {item.pageUrl}
                    </span>
                  </div>
                  <p className="text-sm">{item.evidence}</p>
                </div>
                <Link
                  href={`/issues/${item.ruleId}`}
                  className="ledger-btn border bg-[var(--paper-elevated)] px-3 py-1.5 font-mono-ledger text-xs uppercase shrink-0 hover:bg-[var(--ink)] hover:text-[var(--paper)]"
                >
                  Inspect Proof
                </Link>
              </div>
            ))}
          </div>
        </section>
      </div>
    </LedgerShell>
  );
}
