import type { Metadata } from "next";
import Link from "next/link";
import { LedgerShell } from "@/components/ledger/LedgerShell";

export const metadata: Metadata = {
  title: "Privacy Policy | WebInspect AI",
  description:
    "How WebInspect AI stores crawled findings, signed guest cookies, redacted operational logs, private reports, and automatic data retention.",
};

export default function PrivacyPage() {
  return (
    <LedgerShell sheetCode="PRIVACY">
      <div className="space-y-8 max-w-4xl">
        <header className="border-b pb-6">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            LEGAL // PRIVACY POLICY
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
            Privacy &amp; Data Handling
          </h1>
          <p className="mt-2 text-xs font-mono-ledger text-[var(--ink-muted)]">
            Effective Date: 2026-12-05
          </p>
        </header>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">1. Data Stored During Inspections</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            When you inspect a website, WebInspect AI stores submitted URLs, HTTP
            headers, HTML metadata snippets, link/image diagnostics, computed scores,
            and optional viewport screenshots strictly inside your isolated Row-Level
            Security (RLS) account scope or signed HttpOnly guest session.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            2. IP Hashing &amp; Operational Logs
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Guest intake abuse checks hash client IP addresses with an HMAC-SHA256
            server secret before writing counters; raw IP addresses are not persisted in
            analytics or operational trace logs. Application logs automatically redact
            secrets, tokens, cookies, and email addresses.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            3. Private-by-Default Reports &amp; Automatic Retention
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            All reports and PDF exports are private to the owning account/guest token.
            Optional share links use hashed secret tokens, carry explicit{" "}
            <code>noindex, nofollow, noarchive</code> headers/metadata, expire
            automatically, and can be revoked immediately. Automated Postgres retention
            purges unclaimed guest audits after 14 days, expired/revoked share records
            after 30 days, and transient usage logs after 90 days.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            4. Integrations, Notification Tokens &amp; Crawler Probes
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Optional Version 2 integrations — including GitHub OAuth tokens, repository
            webhook secrets, and Slack/Discord/webhook notification credentials — are
            encrypted at rest with authenticated AES-256-GCM (
            <code>TOKEN_ENCRYPTION_KEY</code>), verified via HMAC-SHA256 webhook
            signatures, and scoped by strict Row-Level Security (
            <code>auth.uid() = user_id</code>). Disconnecting GitHub or deleting a
            notification channel deletes stored secrets immediately.
          </p>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Exporting private inspection evidence to a public GitHub repository requires
            explicit confirmation and escapes crawled snippets with accidental{" "}
            <code>@mention</code> neutralization. AI Search Readiness captures pre-JS
            static text alongside rendered DOM text and reads only public domain{" "}
            <code>/robots.txt</code> and optional <code>/llms.txt</code> files through
            the SSRF-pinned server fetcher.
          </p>
        </section>

        <section className="space-y-2 border-b pb-5">
          <h2 className="text-lg font-semibold">
            5. ML Dataset Opt-In, Anonymization &amp; Purge
          </h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Optional anonymized dataset contributions are{" "}
            <strong>opted out by default</strong> (<code>opted_in = false</code>). Only
            explicitly opted-in accounts contribute structural counts, category scores,
            and finding resolution labels under immutable dataset versions (
            <code>ds-v1.0.0</code>). Domain names and subjects are salted with keyed
            HMAC-SHA256 digests, plaintext URLs, HTML markup, selectors, and emails are
            stripped, and localhost/private/test domains are excluded from real-world
            readiness thresholds. Opting out on{" "}
            <Link href="/settings#ml-data-gate" className="underline text-[var(--ink)]">
              Settings
            </Link>{" "}
            immediately purges all contributed dataset samples linked to your account.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">6. Account &amp; Data Deletion</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            Signed-in users can permanently delete tracked projects or their entire
            account at any time from{" "}
            <Link href="/settings" className="underline text-[var(--ink)]">
              Settings
            </Link>
            , cascading immediately across all persisted findings, schedules, alerts,
            integrations, PDFs, screenshots, and AI explanations.
          </p>
        </section>
      </div>
    </LedgerShell>
  );
}
