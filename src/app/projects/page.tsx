import type { Metadata } from "next";
import Link from "next/link";
import {
  LedgerTable,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import {
  ErrorState,
  NotMeasuredBadge,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_ERRORS, LEDGER_STATE_COPY } from "@/lib/microcopy";
import { SAMPLE_PROJECTS } from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Projects | WebInspect AI",
  description:
    "Tracked domains, historical runs, and signed-in archive directory.",
};

type ProjectRow = (typeof SAMPLE_PROJECTS)[number];

const PROJECT_COLUMNS: LedgerColumn<ProjectRow>[] = [
  {
    key: "origin",
    header: "Origin",
    render: (row) => (
      <span className="font-mono-ledger text-xs font-medium">{row.origin}</span>
    ),
  },
  {
    key: "lastRunId",
    header: "Last Run",
    render: (row) => (
      <span className="font-mono-ledger text-xs uppercase">
        {row.lastRunId}
      </span>
    ),
  },
  {
    key: "lastScore",
    header: "Measured Score",
    align: "right",
    render: (row) =>
      row.lastScore !== null ? (
        <span className="ledger-numeral text-sm font-semibold">
          {row.lastScore}/100
        </span>
      ) : (
        <NotMeasuredBadge />
      ),
  },
  {
    key: "pagesCrawled",
    header: "Pages",
    align: "right",
    render: (row) => (
      <span className="ledger-numeral text-xs">{row.pagesCrawled}</span>
    ),
  },
  {
    key: "criticalCount",
    header: "Critical",
    align: "right",
    render: (row) => (
      <span
        className={`ledger-numeral text-xs font-semibold ${
          row.criticalCount > 0 ? "text-[var(--signal)]" : ""
        }`}
      >
        {row.criticalCount}
      </span>
    ),
  },
  {
    key: "lastInspectedAt",
    header: "Inspected",
    render: (row) => (
      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
        {row.lastInspectedAt}
      </span>
    ),
  },
  {
    key: "action",
    header: "Ledger",
    align: "right",
    render: () => (
      <Link
        href="/overview"
        className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
      >
        Open Sheet
      </Link>
    ),
  },
];

export default function ProjectsPage() {
  return (
    <LedgerShell sheetCode="SHEET 08">
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta="3 SAMPLE MONITORED DOMAINS · PERSISTED HISTORY LANDS IN PHASE 3"
        />

        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              08 // TRACKED ORIGINS &amp; ARCHIVE
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Inspected Projects
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Monitor historical inspections across domains and jump directly to
              baseline comparisons or selector-level proof.
            </p>
          </div>

          <Link
            href="/sign-in"
            className="ledger-btn border border-[var(--ink)] bg-[var(--ink)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider text-[var(--paper)] self-start"
          >
            Sign In to Sync History
          </Link>
        </header>

        <ErrorState
          notice={LEDGER_ERRORS.AUTH_REQUIRED}
          action={
            <Link
              href="/sign-in"
              className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
            >
              Open Sign-In
            </Link>
          }
        />

        <section aria-labelledby="projects-table-heading" className="space-y-3">
          <h2
            id="projects-table-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            SAMPLE PROJECT LEDGER
          </h2>
          <LedgerTable
            caption="Sample domains and latest measured scores"
            columns={PROJECT_COLUMNS}
            rows={[...SAMPLE_PROJECTS]}
            rowKey={(row) => row.id}
          />
        </section>
      </div>
    </LedgerShell>
  );
}
