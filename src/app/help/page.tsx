import type { Metadata } from "next";
import Link from "next/link";
import { LedgerShell } from "@/components/ledger/LedgerShell";

export const metadata: Metadata = {
  title: "User Guide & Help | WebInspect AI",
  description:
    "How WebInspect AI inspects pages, calculates deterministic health scores, verifies single fixes, and generates grounded AI explanations.",
};

export default function HelpPage() {
  return (
    <LedgerShell sheetCode="HELP">
      <div className="space-y-8 max-w-4xl">
        <header className="border-b pb-6">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            DOCUMENTATION // USER GUIDE
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
            How the Inspection Ledger Works
          </h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            Plain-language reference for running audits, reading weighted scores,
            verifying fixes, and sharing private reports.
          </p>
        </header>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">1. Starting an Inspection</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Enter any public <code>http://</code> or <code>https://</code> website URL
            on{" "}
            <Link href="/" className="underline text-[var(--ink)]">
              Intake
            </Link>
            . Private/local IPs, credentials inside URLs, and non-web protocols are
            blocked before any request leaves the server. Guest sessions run 1
            inspection capped at 10 pages and 5 depth levels; signing in via Magic Link
            or Google claims that guest run into your permanent workspace.
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            2. Deterministic Scoring Model (25 · 25 · 20 · 10 · 10 · 10)
          </h2>
          <div className="border bg-[var(--paper-elevated)] p-4 font-mono-ledger text-xs space-y-2">
            <p>
              Category Score = max(0, 100 - sum(severity penalty x share of pages
              affected))
            </p>
            <p>Penalties: Critical = 40 | High = 20 | Medium = 10 | Low = 4</p>
            <p>
              Overall Weights: SEO 25% | Performance (Lab) 25% | Accessibility 20% |
              Links 10% | Images 10% | Content 10%
            </p>
          </div>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Passive security headers are reported cleanly as informational guidance (0
            score weight). Unmeasured layers are never silently counted as 100%;
            remaining measured category weights are normalized proportionally and
            disclosed in the calculation ledger.
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            3. Finding Verification, AI Margin Notes &amp; Private PDF Sharing
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            In{" "}
            <Link href="/issues" className="underline text-[var(--ink)]">
              Issues
            </Link>
            , <strong>Simple View</strong> is on by default for clear plain-English
            guidance. Switch to <strong>Dev View</strong> anytime in the top bar (or
            press <kbd className="border px-1.5 py-0.5 font-mono-ledger text-xs">V</kbd>
            ) to reveal CSS selectors, code patches, and raw headers, or press{" "}
            <kbd className="border px-1.5 py-0.5 font-mono-ledger text-xs">⌘K</kbd> /{" "}
            <kbd className="border px-1.5 py-0.5 font-mono-ledger text-xs">Ctrl+K</kbd>{" "}
            to jump directly to any sheet or rule. After deploying a fix, click{" "}
            <strong>Verify Single Fix</strong> on that finding to re-probe that single
            page immediately without re-crawling the full site.
          </p>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Margin panels labelled <strong>AI explanation</strong> strictly cite stored
            evidence fragments and label every generated snippet{" "}
            <code>draft - review</code>.{" "}
            <Link href="/reports" className="underline text-[var(--ink)]">
              Reports
            </Link>{" "}
            export black-and-white multi-page PDFs and issue expiring, revocable{" "}
            <code>noindex</code> web links.
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            4. Scheduled Audits, Alerts &amp; Channels
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Configure daily, weekly, or monthly audits in your timezone (default{" "}
            <code>Asia/Kolkata</code>) on{" "}
            <Link href="/schedules" className="underline text-[var(--ink)]">
              Schedules
            </Link>
            . Audits deduplicate by time slot, never overlap on the same project, and
            auto-pause after repeated consecutive failures. Review noise-controlled
            regression alerts, email/webhook/chat channel settings, and weekly digests
            on{" "}
            <Link href="/alerts" className="underline text-[var(--ink)]">
              Alerts
            </Link>
            .
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            5. GitHub Issues Work Orders, Site Structure &amp; AI Search Readiness
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Connect your own GitHub account on{" "}
            <Link href="/settings" className="underline text-[var(--ink)]">
              Settings
            </Link>{" "}
            to export single, grouped, or batched findings as deduplicated GitHub issues
            with verified webhook sync (closed issues move to{" "}
            <code>awaiting_verification</code> until re-checked). Explore internal link
            depth, orphans, and audit comparisons in{" "}
            <Link href="/structure" className="underline text-[var(--ink)]">
              Site Structure Map
            </Link>
            , and audit RFC 9309 crawler rules, pre-JS vs rendered content diffs,
            JSON-LD parity, and draft <code>robots.txt</code> rules inside{" "}
            <Link href="/ai-readiness" className="underline text-[var(--ink)]">
              AI Search Readiness
            </Link>{" "}
            (kept strictly separate from your numeric SiteCore health score).
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            6. Ask Your Audit Enquiry Sheet (/ask)
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Open{" "}
            <Link href="/ask" className="underline text-[var(--ink)]">
              Enquiry Sheet (/ask)
            </Link>{" "}
            to ask plain-language questions (&ldquo;What should we fix first?&rdquo;,
            &ldquo;Why did the score change?&rdquo;, &ldquo;Which pages share a
            problem?&rdquo;). Queries run strictly through four parameterized read-only
            tools scoped by Row Level Security, cite findings and page URLs in the
            margin, state <code>the audit does not show this</code> when evidence is
            absent, and require explicit user confirmation before any Action Draft (task
            list, fix plan, client email) is copied or opened.
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            7. Teams &amp; Client Portfolios (/portfolio, /team)
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Organize websites into client folders under an organization on{" "}
            <Link href="/team" className="underline text-[var(--ink)]">
              Team &amp; Folders (/team)
            </Link>{" "}
            with four roles (<code>owner</code>, <code>admin</code>,{" "}
            <code>analyst</code>, and read-only folder-scoped <code>client_viewer</code>
            ), safely migrate personal projects with full audit history, assign
            due-dated remediation tasks, enforce free-plan monthly quotas, and review
            every client row with a miniature Site Core on the{" "}
            <Link href="/portfolio" className="underline text-[var(--ink)]">
              Client Portfolio Register (/portfolio)
            </Link>
            .
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            8. Branded Reporting Studio &amp; Client Portal (/reports, /r/[token])
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Configure your agency logo (<code>.svg</code>/<code>.png</code>), WCAG AA
            contrast-checked accent colour, optional verified custom domain, and section
            builder across <code>executive</code>, <code>developer</code>, and{" "}
            <code>progress</code> templates on{" "}
            <Link href="/reports" className="underline text-[var(--ink)]">
              Reports (/reports)
            </Link>
            . Method &amp; Limitations stay locked in every PDF and read-only Client
            Portal link, scheduled deliveries await explicit approval before sending,
            and all client routes enforce <code>private, no-store</code> isolation.
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            9. Optional ML Data Gate &amp; Honest &ldquo;Not Enough Data&rdquo; Status
            (/settings)
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Predictive models (score anomaly detection, similar-page clustering, and
            feedback-tuned fix priority) stay disabled and unreleased until consented,
            de-identified data clears minimum sample/host gates and beats held-out
            baselines. Opt in or opt out with instant data purge on{" "}
            <Link href="/settings#ml-data-gate" className="underline text-[var(--ink)]">
              Settings (/settings#ml-data-gate)
            </Link>
            . Any unreleased ML band uses dashed lines and hatched fills and never
            modifies deterministic findings or Site Core health scores.
          </p>
        </section>

        <div className="flex flex-wrap gap-3 font-mono-ledger text-xs">
          <Link
            href="/rules"
            className="border px-3 py-2 hover:bg-[var(--paper-elevated)]"
          >
            Browse 52-Rule Library →
          </Link>
          <Link
            href="/bot"
            className="border px-3 py-2 hover:bg-[var(--paper-elevated)]"
          >
            Crawler Policy (/bot) →
          </Link>
          <Link
            href="/status"
            className="border px-3 py-2 hover:bg-[var(--paper-elevated)]"
          >
            System Status →
          </Link>
          <Link
            href="/terms"
            className="border px-3 py-2 hover:bg-[var(--paper-elevated)]"
          >
            Terms of Use →
          </Link>
        </div>
      </div>
    </LedgerShell>
  );
}
