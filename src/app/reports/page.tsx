import type { Metadata } from "next";
import Link from "next/link";
import { ReportsClient } from "@/components/ReportsClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Reports & Export | WebInspect AI",
  description:
    "Printable brand-kit report cover, Markdown digest, and JSON payload export.",
};

export default function ReportsPage() {
  return (
    <LedgerShell sheetCode="SHEET 07">
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${SAMPLE_INSPECTION_RUN.targetUrl} · EXPORT SPECIMEN`}
        />

        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              07 // REPORT COVER &amp; PORTABLE EXPORTS
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Print Cover, Markdown &amp; JSON
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Archival print layout formatted for Letter/A4 output alongside
              deterministic Markdown and structured JSON exports.
            </p>
          </div>

          <Link
            href="/overview"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
          >
            Back to Overview
          </Link>
        </header>

        <ReportsClient run={SAMPLE_INSPECTION_RUN} />
      </div>
    </LedgerShell>
  );
}
