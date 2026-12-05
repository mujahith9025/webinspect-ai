import type { Metadata } from "next";
import Link from "next/link";
import { LedgerShell } from "@/components/ledger/LedgerShell";

export const metadata: Metadata = {
  title: "Terms of Use | WebInspect AI",
  description:
    "Authorized inspection rules, accessibility compliance boundaries, AI draft disclaimers, and service limits for WebInspect AI.",
};

export default function TermsPage() {
  return (
    <LedgerShell sheetCode="TERMS">
      <div className="space-y-8 max-w-4xl">
        <header className="border-b pb-6">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            LEGAL // TERMS OF SERVICE
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
            Terms of Use
          </h1>
          <p className="mt-2 text-xs font-mono-ledger text-[var(--ink-muted)]">
            Effective Date: 2026-12-05
          </p>
        </header>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            1. Authorized Public Inspection Only
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            You agree to submit only public web origins that you own, maintain, or are
            explicitly authorized to inspect. Circumventing rate limits, disabling bot
            protections, or probing non-public infrastructure is prohibited.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            2. Informational Security &amp; Automated Accessibility Notice
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Automated WCAG 2.2 AA and axe-core checks catch programmatic defects only
            and do not constitute legal accessibility certification without manual
            assistive-technology testing. HTTP security header findings are passive,
            informational observations and are excluded from health scoring.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Grounded AI Drafts</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            All AI explanations and code fix suggestions are labelled{" "}
            <code>draft - review</code>. Proposed image <code>alt</code> text generated
            without pixel inspection is explicitly flagged as a contextual guess.
            Engineering review is required before deploying any generated change. See{" "}
            <Link href="/help" className="underline text-[var(--ink)]">
              Help
            </Link>{" "}
            for full methodology.
          </p>
        </section>
      </div>
    </LedgerShell>
  );
}
