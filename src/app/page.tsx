import Link from "next/link";
import { UrlIntakeForm } from "@/components/UrlIntakeForm";
import { WireframeSitemap } from "@/components/WireframeSitemap";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

const LANDING_HIGHLIGHTS = [
  {
    step: "01",
    title: "Plain Health Score",
    description:
      "See how your pages perform across speed, search visibility, accessibility, links, images, and readability without confusing charts.",
  },
  {
    step: "02",
    title: "Clear Fix Checklist",
    description:
      "Start with plain-English instructions ranked by visitor impact. Switch to Dev View anytime when you need CSS selectors or code.",
  },
  {
    step: "03",
    title: "Verify & Share Reports",
    description:
      "Re-check a single fixed page right away, ask AI questions grounded in real evidence, or download clean B&W PDF reports.",
  },
] as const;

export default function HomePage() {
  return (
    <LedgerShell sheetCode="SHEET 00">
      {/* Hero Intake + Quiet Topology Preview */}
      <section aria-labelledby="intake-heading" className="border-b pb-10">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-center">
          <div className="lg:col-span-8 space-y-5">
            <div>
              <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                INSTANT WEBSITE HEALTH CHECK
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

      {/* What You Get in 3 Calm Steps */}
      <section aria-labelledby="what-you-get-heading" className="border-b pb-10">
        <div className="max-w-2xl mb-6">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            HOW IT HELPS
          </p>
          <h2
            id="what-you-get-heading"
            className="mt-1 text-xl sm:text-2xl font-semibold tracking-tight"
          >
            Built to read in plain English, detailed when you need it
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {LANDING_HIGHLIGHTS.map((item) => (
            <article
              key={item.step}
              className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-2"
            >
              <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {item.step}
              </span>
              <h3 className="text-base font-semibold text-[var(--ink)]">
                {item.title}
              </h3>
              <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
                {item.description}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Compact Example Report Card */}
      <section
        aria-labelledby="sample-preview-heading"
        className="border bg-[var(--paper-elevated)] p-6 rounded-[2px] flex flex-col lg:flex-row lg:items-center justify-between gap-6"
      >
        <div className="space-y-2 max-w-2xl">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            EXAMPLE WEBSITE REPORT · {SAMPLE_INSPECTION_RUN.targetUrl}
          </p>
          <h2
            id="sample-preview-heading"
            className="text-xl font-semibold tracking-tight"
          >
            Health Score {SAMPLE_INSPECTION_RUN.overallScore}/100 ·{" "}
            {SAMPLE_INSPECTION_RUN.pages.length} pages checked ·{" "}
            {SAMPLE_INSPECTION_RUN.findings.length} fixes queued
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Browse a full sample inspection in Simple View before scanning your own site
            — see prioritized fixes, page breakdowns, PDF export, and grounded AI
            answers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <Link
            href="/overview?sample=1"
            className="ledger-btn min-h-[44px] inline-flex items-center justify-center px-4 py-2 text-sm bg-[var(--signal)] text-[var(--signal-ink)] border border-[var(--signal)] font-semibold hover:opacity-90"
          >
            Explore Example Report
          </Link>
          <Link
            href="/issues?sample=1"
            className="ledger-btn min-h-[44px] inline-flex items-center justify-center px-4 py-2 text-sm bg-[var(--paper)] text-[var(--ink)] border border-[var(--ink)] font-medium hover:bg-[var(--paper-elevated)]"
          >
            View Sample Fixes
          </Link>
          <Link
            href="/ask"
            className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)] px-1"
          >
            Try Ask AI →
          </Link>
        </div>
      </section>
    </LedgerShell>
  );
}
