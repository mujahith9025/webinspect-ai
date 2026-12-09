"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { GitHubIntegrationPanel } from "@/components/GitHubIntegrationPanel";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LedgerToast } from "@/components/ledger/LedgerOverlays";
import { ErrorState, LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type { MicrocopyNotice } from "@/lib/microcopy";

export function SettingsClient({
  signedInEmail,
  githubIssuesEnabled = true,
}: {
  signedInEmail?: string | null;
  githubIssuesEnabled?: boolean;
}) {
  const router = useRouter();
  const { viewMode } = useWorkspaceView();
  const [maxPages, setMaxPages] = useState("25");
  const [respectRobots, setRespectRobots] = useState(true);
  const [toastOpen, setToastOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accountError, setAccountError] = useState<MicrocopyNotice | null>(null);

  async function handleSignOut() {
    setBusy(true);
    await fetch("/api/auth/signout", { method: "POST" });
    setBusy(false);
    router.push("/sign-in");
    router.refresh();
  }

  async function handleDeleteAccount() {
    setBusy(true);
    setAccountError(null);
    try {
      const response = await fetch("/api/account", { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) {
        setAccountError({
          code: "SAVE_FAILED",
          happened: payload.happened ?? "Account deletion failed.",
          nextAction:
            payload.nextAction ??
            "Ensure SUPABASE_SECRET_KEY is configured and try again.",
        });
        return;
      }
      router.push("/sign-in");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="preferences-heading"
        className="border bg-[var(--paper-elevated)] p-5 space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b pb-4">
          <div>
            <h2
              id="preferences-heading"
              className="text-base font-semibold text-[var(--ink)]"
            >
              Display &amp; Crawl Policy Defaults
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Contrast theme persists locally; workspace limits enforce server-side.
            </p>
          </div>
          <ThemeToggle />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="settings-max-pages"
              className="block font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mb-1.5"
            >
              Page Cap Per Run (1–500)
            </label>
            <select
              id="settings-max-pages"
              value={maxPages}
              onChange={(e) => setMaxPages(e.target.value)}
              className="w-full rounded-[2px] border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)]"
            >
              <option value="25">25 pages (Standard)</option>
              <option value="100">100 pages (Site Section)</option>
              <option value="500">500 pages (Full Matrix Cap)</option>
            </select>
          </div>

          <div className="flex items-start gap-3 border bg-[var(--paper)] p-3">
            <input
              id="settings-robots"
              type="checkbox"
              checked={respectRobots}
              onChange={(e) => setRespectRobots(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[var(--signal)]"
            />
            <label
              htmlFor="settings-robots"
              className="text-xs space-y-1 cursor-pointer"
            >
              <span className="block font-semibold text-[var(--ink)]">
                {viewMode === "simple"
                  ? "Respect website crawler rules & safety limits"
                  : "Enforce robots.txt & SSRF IP blocking"}
              </span>
              <span className="block text-[var(--ink-muted)]">
                {viewMode === "simple"
                  ? "Pages blocked by the site stay clearly marked 'Not measured' instead of guessing scores."
                  : "Blocked routes remain marked Not measured and never fake pass scores."}
              </span>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <LedgerButton onClick={() => setToastOpen(true)}>
            Save Display Preferences
          </LedgerButton>
        </div>

        <LedgerToast
          open={toastOpen}
          message={`Preferences staged (${maxPages} pages, robots.txt=${respectRobots ? "enforced" : "warn"}).`}
          onDismiss={() => setToastOpen(false)}
        />
      </section>

      {signedInEmail && githubIssuesEnabled && <GitHubIntegrationPanel />}

      {signedInEmail && (
        <section
          aria-labelledby="account-danger-heading"
          className="border border-[var(--ink)] bg-[var(--paper)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
            <div>
              <h2 id="account-danger-heading" className="text-base font-semibold">
                Account Session &amp; Data Deletion
              </h2>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)] mt-0.5">
                Signed in as {signedInEmail}
              </p>
            </div>
            <LedgerButton variant="secondary" disabled={busy} onClick={handleSignOut}>
              Sign out
            </LedgerButton>
          </div>

          <p className="text-xs text-[var(--ink-muted)]">
            Deleting your account permanently removes your profile, websites, audits,
            findings, usage logs, and private screenshots/report files.
          </p>

          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-3">
              <LedgerButton
                variant="primary"
                disabled={busy}
                onClick={handleDeleteAccount}
              >
                {busy ? "Deleting Account..." : "Permanently Delete Account & Data"}
              </LedgerButton>
              <LedgerButton variant="secondary" onClick={() => setConfirmDelete(false)}>
                Cancel
              </LedgerButton>
            </div>
          ) : (
            <LedgerButton variant="secondary" onClick={() => setConfirmDelete(true)}>
              Delete Account &amp; Data
            </LedgerButton>
          )}

          {accountError && <ErrorState notice={accountError} />}
        </section>
      )}
    </div>
  );
}
