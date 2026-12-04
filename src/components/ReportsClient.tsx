"use client";

import { useMemo, useState } from "react";
import { LedgerTabs, LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  LedgerButton,
  LedgerWordmark,
  NotMeasuredBadge,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import type { InspectionRunSummary } from "@/types/inspection";

export function ReportsClient({ run }: { run: InspectionRunSummary }) {
  const [activeTab, setActiveTab] = useState("cover");
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const markdownSummary = useMemo(() => {
    const lines = [
      `# WebInspect AI — Archival Inspection Report`,
      `- Stamp: ${LEDGER_STATE_COPY.sampleStamp}`,
      `- Target: ${run.targetUrl}`,
      `- Run ID: ${run.id}`,
      `- Overall Measured Score: ${run.overallScore ?? "Not measured"}/100`,
      "",
      "## Weighted Layers",
      ...run.categories.map(
        (c) =>
          `- ${c.label} (${c.weight}%): ${
            c.status === "measured" ? `${c.score}/100` : "NOT MEASURED"
          }`
      ),
      "",
      "## Recorded Findings",
      ...run.findings.map(
        (f) => `- [${f.severity.toUpperCase()}] ${f.ruleId} (${f.pageUrl}): ${f.evidence}`
      ),
    ];
    return lines.join("\n");
  }, [run]);

  const jsonPreview = useMemo(() => JSON.stringify(run, null, 2), [run]);

  async function copyContent(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setToastMessage(`${label} copied to clipboard.`);
    } catch {
      setToastMessage(
        `${label} is ready in the preview block below (clipboard access unavailable).`
      );
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <LedgerButton
          variant="secondary"
          onClick={() => copyContent(markdownSummary, "Markdown ledger")}
        >
          Copy Markdown
        </LedgerButton>
        <LedgerButton
          variant="secondary"
          onClick={() => copyContent(jsonPreview, "JSON payload")}
        >
          Copy JSON
        </LedgerButton>
        <LedgerButton onClick={() => window.print()}>
          Print / Save PDF
        </LedgerButton>
      </div>

      <LedgerTabs
        ariaLabel="Report export format"
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: "cover",
            label: "Archival Cover & Print",
            content: (
              <article
                aria-label="Printable brandkit inspection report cover"
                className="border-2 border-[var(--ink)] bg-[var(--paper)] p-6 sm:p-10 space-y-8"
              >
                <header className="flex flex-col gap-4 border-b-2 border-[var(--ink)] pb-6 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-2">
                    <LedgerWordmark />
                    <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--signal)]">
                      {LEDGER_STATE_COPY.sampleStamp}
                    </p>
                  </div>
                  <div className="font-mono-ledger text-xs sm:text-right text-[var(--ink-muted)] space-y-1">
                    <p>CERTIFICATE // {run.id.toUpperCase()}</p>
                    <p>ISSUED: 2026-12-04 06:00 UTC</p>
                    <p>WEIGHT MODEL: 25·25·20·10·10·10</p>
                  </div>
                </header>

                <div className="grid grid-cols-1 gap-8 md:grid-cols-12 items-end border-b pb-8">
                  <div className="md:col-span-8 space-y-2">
                    <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                      INSPECTED ORIGIN
                    </p>
                    <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight font-mono-ledger break-all">
                      {run.targetUrl}
                    </h2>
                    <p className="text-sm text-[var(--ink-muted)] max-w-[55ch]">
                      Archival verification cover certifying selector-level
                      evidence across {run.pages.length} sampled routes and{" "}
                      {run.findings.length} recorded findings.
                    </p>
                  </div>

                  <div className="md:col-span-4 border p-4 bg-[var(--paper-elevated)]">
                    <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                      MEASURED SITE CORE
                    </p>
                    <p className="ledger-numeral mt-1 text-4xl font-semibold">
                      {run.overallScore ?? "—"}
                      <span className="text-base font-normal text-[var(--ink-muted)]">
                        /100
                      </span>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {run.categories.map((cat) => (
                    <div
                      key={cat.category}
                      className="border p-4 bg-[var(--paper)] flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-medium">{cat.label}</span>
                        <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                          {cat.weight}%
                        </span>
                      </div>
                      {cat.status === "measured" ? (
                        <p className="ledger-numeral text-2xl font-semibold">
                          {cat.score}/100
                        </p>
                      ) : (
                        <NotMeasuredBadge />
                      )}
                    </div>
                  ))}
                </div>

                <footer className="border-t pt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between font-mono-ledger text-xs text-[var(--ink-muted)]">
                  <span>VERIFY AT: /overview · /issues</span>
                  <span>UNMEASURED RULES NEVER REPORT AS PASSED</span>
                </footer>
              </article>
            ),
          },
          {
            id: "markdown",
            label: "Markdown Ledger",
            content: (
              <pre
                tabIndex={0}
                className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto font-mono-ledger text-xs leading-relaxed"
              >
                {markdownSummary}
              </pre>
            ),
          },
          {
            id: "json",
            label: "JSON Payload",
            content: (
              <pre
                tabIndex={0}
                className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto max-h-[540px] font-mono-ledger text-xs leading-relaxed"
              >
                {jsonPreview}
              </pre>
            ),
          },
        ]}
      />

      <LedgerToast
        open={toastMessage !== null}
        message={toastMessage ?? ""}
        onDismiss={() => setToastMessage(null)}
      />
    </div>
  );
}
