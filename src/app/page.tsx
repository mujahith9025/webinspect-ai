import { Suspense } from "react";
import { InspectionLedgerWorkspace } from "@/components/InspectionLedgerWorkspace";
import { SystemReadinessTable } from "@/components/SystemReadinessTable";
import { UrlIntakeForm } from "@/components/UrlIntakeForm";
import { WireframeSitemap } from "@/components/WireframeSitemap";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

export default function HomePage() {
  return (
    <LedgerShell sheetCode="SHEET 00">
      {/* 01 // Hero Intake + Quiet 3D Wireframe Sitemap */}
      <section aria-labelledby="intake-heading" className="border-b pb-8">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-center">
          <div className="lg:col-span-8 space-y-5">
            <div>
              <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                01 // TARGET INTAKE
              </p>
              <h1
                id="intake-heading"
                className="mt-2 text-3xl sm:text-4xl font-semibold tracking-tight leading-tight"
              >
                Inspect every page. Prove every fix.
              </h1>
              <p className="mt-2.5 text-sm sm:text-base text-[var(--ink-muted)] max-w-[60ch]">
                See what is slowing your website down or hurting search visibility —
                with exact page proof and clear, plain-English steps anyone can follow.
              </p>
            </div>

            <UrlIntakeForm />
          </div>

          <div className="lg:col-span-4">
            <WireframeSitemap />
          </div>
        </div>
      </section>

      {/* Clearly Labelled SAMPLE Report Showcase */}
      <InspectionLedgerWorkspace run={SAMPLE_INSPECTION_RUN} compact />

      {/* Live Runtime Readiness (real env check, never mocked) */}
      <Suspense
        fallback={
          <div className="min-h-[260px]">
            <LoadingState
              label="06 // RUNTIME READINESS — CHECKING ENVIRONMENT"
              rows={4}
            />
          </div>
        }
      >
        <SystemReadinessTable />
      </Suspense>
    </LedgerShell>
  );
}
