import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SettingsClient } from "@/components/SettingsClient";
import { SystemReadinessTable } from "@/components/SystemReadinessTable";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { getAuthenticatedUser } from "@/features/auth/session";
import { isGitHubIssuesEnabled } from "@/flags";

export const metadata: Metadata = {
  title: "Settings | WebInspect AI",
  description:
    "Ledger theme controls, account deletion, crawl guardrails, and live server integration readiness.",
};

async function SettingsAccountSection() {
  const [user, githubIssuesEnabled] = await Promise.all([
    getAuthenticatedUser(),
    isGitHubIssuesEnabled(),
  ]);
  return (
    <SettingsClient
      signedInEmail={user?.email ?? null}
      githubIssuesEnabled={githubIssuesEnabled}
    />
  );
}

export default function SettingsPage() {
  return (
    <LedgerShell sheetCode="SHEET 08">
      <div className="space-y-8">
        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              08 // WORKSPACE SETTINGS &amp; TELEMETRY
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Ledger Preferences &amp; Integration Status
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Switch between Paper and Carbon surfaces, manage account data, and verify
              real server environment readiness.
            </p>
          </div>

          <Link
            href="/design"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
          >
            Design System Tokens
          </Link>
        </header>

        <Suspense fallback={<LoadingState label="LOADING ACCOUNT SETTINGS" rows={2} />}>
          <SettingsAccountSection />
        </Suspense>

        <Suspense
          fallback={
            <div className="min-h-[260px]">
              <LoadingState label="CHECKING SERVER ENVIRONMENT READINESS" rows={4} />
            </div>
          }
        >
          <SystemReadinessTable />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
