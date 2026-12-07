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
            Effective Date: 2026-12-07 (Version 3 Release)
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
            2. Informational Security, Automated Accessibility &amp; AI Search Readiness
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Automated WCAG 2.2 AA and axe-core checks catch programmatic defects only
            and do not constitute legal accessibility certification without manual
            assistive-technology testing. HTTP security header findings and AI Search
            Readiness matrices (<code>robots.txt</code> crawler precedence, static vs
            rendered parity, and optional <code>/llms.txt</code> probes) are kept
            informational, make zero ranking guarantees, and never modify deterministic
            health scores.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            3. Grounded AI Drafts &amp; Ask Your Audit Scope
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            All AI explanations and code fix suggestions are labelled{" "}
            <code>draft - review</code>. Proposed image <code>alt</code> text generated
            without pixel inspection is explicitly flagged as a contextual guess.
            Enquiries on <code>/ask</code> run strictly against stored,
            Row-Level-Security-scoped evidence tools and require your explicit
            confirmation before any drafted task list, fix plan, or client email is
            copied or dispatched.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            4. Scheduled Audits, Alert Channels &amp; GitHub Exports
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            You retain full responsibility for authorized repositories, notification
            webhooks, and recipient email permissions configured inside schedules and
            alert channels. Exporting findings from a private audit to a public GitHub
            repository requires explicit confirmation. Closing an exported GitHub issue
            moves the finding to <code>awaiting_verification</code> until re-verified
            against the live site.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            5. Team Workspaces, Branded Client Portals &amp; Quotas
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Agency organizations enforce role-based access (<code>owner</code>,{" "}
            <code>admin</code>, <code>analyst</code>, and folder-restricted{" "}
            <code>client_viewer</code>) within free-tier monthly limits. Custom branded
            report domains require verified DNS TXT ownership, scheduled branded reports
            stage privately until explicitly approved, and Client Portal links enforce
            expiring tokenized access with <code>noindex, private, no-store</code> cache
            isolation.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">
            6. Optional ML Consent &amp; Honest Data Gate Boundaries
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Accounts default to opted-out for machine learning dataset collection.
            Opted-in telemetry is stripped of URLs, HTML, selectors, and PII before
            storage, and opting out triggers immediate purge of contributed rows.
            Experimental ML models stay disabled until held-out benchmarks beat simple
            baselines and never alter deterministic findings or health scores. Review
            our{" "}
            <Link href="/privacy" className="underline text-[var(--ink)]">
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link href="/help" className="underline text-[var(--ink)]">
              Help Guide
            </Link>{" "}
            for full methodology and data controls.
          </p>
        </section>
      </div>
    </LedgerShell>
  );
}
