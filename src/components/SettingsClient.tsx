"use client";

import { useState } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LedgerToast } from "@/components/ledger/LedgerOverlays";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";

export function SettingsClient() {
  const [maxPages, setMaxPages] = useState("25");
  const [respectRobots, setRespectRobots] = useState(true);
  const [toastOpen, setToastOpen] = useState(false);

  return (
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
            Contrast theme persists locally; server crawl caps apply per signed-in workspace in Phase 3.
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
            <option value="25">25 pages (Standard Preview)</option>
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
          <label htmlFor="settings-robots" className="text-xs space-y-1 cursor-pointer">
            <span className="block font-semibold text-[var(--ink)]">
              Enforce robots.txt &amp; SSRF IP blocking
            </span>
            <span className="block text-[var(--ink-muted)]">
              Blocked routes remain marked Not measured and never fake pass scores.
            </span>
          </label>
        </div>
      </div>

      <div className="flex items-center justify-end gap-3 pt-2">
        <LedgerButton onClick={() => setToastOpen(true)}>
          Preview Save Feedback
        </LedgerButton>
      </div>

      <LedgerToast
        open={toastOpen}
        message={`Draft policy staged (${maxPages} pages, robots.txt=${respectRobots ? "enforced" : "warn"}). Persists once auth lands in Phase 3.`}
        onDismiss={() => setToastOpen(false)}
      />
    </section>
  );
}
