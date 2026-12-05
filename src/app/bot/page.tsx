import type { Metadata } from "next";
import Link from "next/link";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { CRAWLER_USER_AGENT } from "@/features/crawler/types";

export const metadata: Metadata = {
  title: "Crawler Policy (WebInspectAI-Bot) | WebInspect AI",
  description:
    "Technical identity, politeness delays, robots.txt compliance, SSRF boundaries, and opt-out rules for WebInspectAI-Bot.",
};

export default function CrawlerBotPage() {
  return (
    <LedgerShell sheetCode="BOT">
      <div className="space-y-8 max-w-4xl">
        <header className="border-b pb-6">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            CRAWLER DISCLOSURE // USER-AGENT SPECIFICATION
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
            About WebInspectAI-Bot
          </h1>
          <p className="mt-2 font-mono-ledger text-sm border bg-[var(--paper-elevated)] px-3 py-2 inline-block">
            User-Agent: {CRAWLER_USER_AGENT}
          </p>
        </header>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">Purpose &amp; Scope</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            WebInspectAI-Bot only crawls public web pages on demand when a site operator
            or evaluator submits a target origin in WebInspect AI. It does not run
            autonomous background internet-wide scraping or index content for search
            engines.
          </p>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">How to Opt Out / Block Crawling</h2>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            WebInspectAI-Bot fetches and honors standard <code>/robots.txt</code> rules
            on every inspected origin. To block WebInspect AI from crawling your site or
            specific folders, add:
          </p>
          <pre className="border bg-[var(--paper-elevated)] p-4 font-mono-ledger text-xs overflow-x-auto">
            {`User-agent: WebInspectAI-Bot\nDisallow: /`}
          </pre>
        </section>

        <section className="space-y-3 border-b pb-6">
          <h2 className="text-lg font-semibold">
            Politeness, Security &amp; Telemetry Limits
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-[var(--ink-muted)]">
            <li>
              Strict host rate limiting (minimum 200ms per-host pacing) and bounded
              crawl budgets (10 pages max for guests; configurable up to 50 pages for
              signed-in accounts).
            </li>
            <li>
              Per-hop SSRF validation pins every DNS lookup and rejects private,
              loopback, link-local, or cloud metadata IP addresses.
            </li>
            <li>
              Bot-mitigation challenges (HTTP 403/429, CAPTCHAs, WAF blocks) are logged
              as <code>unverified / not_measured</code> rather than bypassed.
            </li>
            <li>
              Passive HTTP security checks inspect public response headers only and
              never execute exploit payloads or credential brute-forcing.
            </li>
          </ul>
        </section>

        <div className="flex flex-wrap gap-3 font-mono-ledger text-xs">
          <Link
            href="/privacy"
            className="border px-3 py-2 hover:bg-[var(--paper-elevated)]"
          >
            Privacy Policy →
          </Link>
          <Link
            href="/status"
            className="border px-3 py-2 hover:bg-[var(--paper-elevated)]"
          >
            System Status →
          </Link>
        </div>
      </div>
    </LedgerShell>
  );
}
