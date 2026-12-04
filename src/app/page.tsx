import { Suspense } from "react";
import { PageField } from "@/components/PageField";
import { SiteCore } from "@/components/SiteCore";
import { SystemReadinessTable } from "@/components/SystemReadinessTable";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UrlIntakeForm } from "@/components/UrlIntakeForm";

const FINDING_CONTRACT_FIELDS = [
  "ruleId",
  "category",
  "severity",
  "confidence",
  "effort",
  "pageUrl",
  "selector",
  "snippet",
  "evidence",
  "whyItMatters",
  "howToFix",
] as const;

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Masthead */}
      <header className="border-b">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <span className="font-mono-ledger text-xs uppercase tracking-widest border px-2 py-0.5 rounded-[2px]">
              SHEET 00
            </span>
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight">
              WebInspect AI
            </h1>
            <span className="hidden sm:inline font-mono-ledger text-xs text-[var(--ink-muted)]">
              THE INSPECTION LEDGER
            </span>
          </div>

          <div className="flex items-center gap-3">
            <a
              href="/api/health"
              className="font-mono-ledger text-xs uppercase tracking-wider underline underline-offset-4 hover:text-[var(--signal)] min-h-[44px] inline-flex items-center px-1"
            >
              /api/health
            </a>
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main 12-Column Editorial Grid */}
      <main
        id="ledger-main"
        className="flex-1 mx-auto w-full max-w-[1280px] px-4 sm:px-6 lg:px-8 py-8 space-y-10"
      >
        <UrlIntakeForm />

        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-8 space-y-10">
            <SiteCore overallScore={null} overallStatus="not_measured" />
            <PageField pages={[]} />
          </div>

          {/* Signature Element 3: Margin Notes */}
          <aside
            aria-labelledby="margin-notes-heading"
            className="lg:col-span-4 border-t lg:border-t-0 lg:border-l pt-6 lg:pt-0 lg:pl-6 space-y-6"
          >
            <div>
              <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                04 // MARGIN NOTES
              </p>
              <h2
                id="margin-notes-heading"
                className="mt-1 text-xl font-semibold tracking-tight"
              >
                Evidence &amp; Contract Ledger
              </h2>
            </div>

            <div className="relative border rounded-[2px] p-4 bg-[var(--paper-elevated)]">
              <span
                aria-hidden="true"
                className="hidden lg:block absolute -left-6 top-6 w-6 h-px bg-[var(--ink)]"
              />
              <div className="flex items-center justify-between gap-2 pb-2 border-b">
                <span className="font-mono-ledger text-xs font-medium">
                  DETERMINISTIC FINDING SCHEMA
                </span>
                <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--signal)]">
                  11 FIELDS
                </span>
              </div>
              <p className="mt-2.5 text-xs text-[var(--ink-muted)]">
                Every rule-generated finding conforms to this fixed TypeScript
                contract. AI layers explain, group, and draft fixes only.
              </p>
              <ol className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono-ledger text-xs">
                {FINDING_CONTRACT_FIELDS.map((field, idx) => (
                  <li key={field} className="flex items-center gap-1.5">
                    <span className="text-[var(--ink-muted)]">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span>{field}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="border-l-2 border-[var(--ink)] pl-3 space-y-2">
              <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                RULE 06 // MEASUREMENT HONESTY
              </p>
              <p className="text-sm">
                Any inspection module or external API that cannot execute
                records{" "}
                <span className="font-mono-ledger text-xs border px-1 py-0.5 rounded-[2px]">
                  not measured
                </span>
                , never <span className="font-mono-ledger text-xs">passed</span>.
              </p>
            </div>
          </aside>
        </div>

        <Suspense
          fallback={
            <section className="border-t pt-6 pb-4">
              <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                05 // RUNTIME READINESS — LOADING CHECKS
              </p>
            </section>
          }
        >
          <SystemReadinessTable />
        </Suspense>
      </main>
    </div>
  );
}
