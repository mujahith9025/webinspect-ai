"use client";

import { useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";
import type { GroundedExecutiveSummaryPayload } from "@/features/ai/schemas";

interface ApiSummaryResponse {
  ok: boolean;
  result?: {
    id: string | null;
    cached: boolean;
    generationMode: "ai_gateway" | "deterministic_fallback";
    modelId: string;
    data: GroundedExecutiveSummaryPayload;
    feedbackHelpful: boolean | null;
  };
  happened?: string;
}

export function ExecutiveSummaryPanel({
  auditId,
  isPersisted,
  initialSummary,
}: {
  auditId?: string | null;
  isPersisted: boolean;
  initialSummary?: GroundedExecutiveSummaryPayload | null;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ApiSummaryResponse["result"] | null>(() =>
    initialSummary
      ? {
          id: null,
          cached: true,
          generationMode: "deterministic_fallback",
          modelId: "stored-report",
          data: initialSummary,
          feedbackHelpful: null,
        }
      : null
  );
  const [feedbackState, setFeedbackState] = useState<boolean | null>(null);
  const [savingFeedback, setSavingFeedback] = useState(false);

  async function generateSummary() {
    if (!isPersisted || !auditId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "executive_summary", auditId }),
      });
      const json = (await res.json()) as ApiSummaryResponse;
      if (!res.ok || !json.ok || !json.result) {
        setError(json.happened ?? "Unable to synthesize executive summary.");
        return;
      }
      setResult(json.result);
      setFeedbackState(json.result.feedbackHelpful);
    } catch {
      setError("Network error while synthesizing executive summary.");
    } finally {
      setLoading(false);
    }
  }

  async function submitFeedback(helpful: boolean) {
    if (!result?.id) return;
    setSavingFeedback(true);
    try {
      const res = await fetch("/api/ai/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ explanationId: result.id, helpful }),
      });
      if (res.ok) setFeedbackState(helpful);
    } finally {
      setSavingFeedback(false);
    }
  }

  return (
    <section
      aria-label="AI executive summary"
      className="border bg-[var(--paper-elevated)] p-4 sm:p-5 rounded-[2px] space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <p className="font-mono-ledger text-[11px] uppercase tracking-widest text-[var(--ink)] font-semibold">
            AI explanation · Executive Summary
          </p>
          <p className="font-mono-ledger text-xs text-[var(--ink-muted)] mt-0.5">
            Strengths, top risks, and ordered remediation plan grounded in stored scores
          </p>
        </div>

        <div className="flex items-center gap-2">
          {result && (
            <span className="border px-2 py-0.5 font-mono-ledger text-[11px] uppercase bg-[var(--paper)] text-[var(--ink-muted)]">
              {result.generationMode === "ai_gateway"
                ? result.modelId
                : "grounded fallback"}
            </span>
          )}
          {isPersisted && auditId && (
            <LedgerButton
              className="px-2.5 py-1 text-xs"
              variant="secondary"
              disabled={loading}
              onClick={generateSummary}
            >
              {loading
                ? "Summarizing..."
                : result
                  ? "Refresh Summary"
                  : "Generate Executive Summary"}
            </LedgerButton>
          )}
        </div>
      </div>

      {!result ? (
        <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
          {isPersisted && auditId
            ? "Synthesize a concise briefing summarizing measured layer strengths, highest-risk findings, and suggested order of work."
            : "Inspect a live URL or sign in to synthesize a grounded executive summary for an audit."}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="border bg-[var(--paper)] p-3.5 space-y-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] font-semibold">
                MEASURED STRENGTHS
              </p>
              <ul className="space-y-2 text-xs leading-relaxed">
                {result.data.strengths.map((s, idx) => (
                  <li key={idx}>
                    <span className="text-[var(--ink)]">{s.point}</span>{" "}
                    <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                      [{s.evidenceRef}]
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border bg-[var(--paper)] p-3.5 space-y-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] font-semibold">
                TOP MEASURED RISKS
              </p>
              {result.data.topRisks.length === 0 ? (
                <p className="text-xs text-[var(--ink-muted)]">
                  No major critical or high risks flagged in measured layers.
                </p>
              ) : (
                <ul className="space-y-2 text-xs leading-relaxed">
                  {result.data.topRisks.map((r, idx) => (
                    <li key={idx}>
                      <span className="text-[var(--ink)]">{r.risk}</span>{" "}
                      <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                        [{r.evidenceRef}]
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {result.data.suggestedOrderOfWork.length > 0 && (
            <div className="border bg-[var(--paper)] p-3.5 space-y-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] font-semibold">
                SUGGESTED ORDER OF WORK
              </p>
              <ol className="space-y-1.5 text-xs">
                {result.data.suggestedOrderOfWork.map((item) => (
                  <li
                    key={item.priorityRank}
                    className="flex flex-wrap items-baseline justify-between gap-2 border-b last:border-b-0 pb-1.5 last:pb-0"
                  >
                    <span>
                      <strong className="font-mono-ledger mr-1.5">
                        #{item.priorityRank}
                      </strong>
                      {item.action}
                    </span>
                    <span className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                      {item.ruleId} · {item.effort}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
            <p className="max-w-[72ch]">
              <span className="font-mono-ledger uppercase font-semibold text-[var(--ink)] mr-1.5">
                Scope:
              </span>
              {result.data.uncertainty}
            </p>
            {result.id && (
              <div className="flex items-center gap-1.5 shrink-0">
                <LedgerButton
                  className="px-2.5 py-1 text-xs"
                  variant={feedbackState === true ? "primary" : "secondary"}
                  disabled={savingFeedback}
                  onClick={() => submitFeedback(true)}
                >
                  {feedbackState === true ? "Helpful ✓" : "Helpful"}
                </LedgerButton>
                <LedgerButton
                  className="px-2.5 py-1 text-xs"
                  variant={feedbackState === false ? "primary" : "secondary"}
                  disabled={savingFeedback}
                  onClick={() => submitFeedback(false)}
                >
                  {feedbackState === false ? "Not helpful ✓" : "Not helpful"}
                </LedgerButton>
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="font-mono-ledger text-xs text-[var(--signal)]">{error}</p>
      )}
    </section>
  );
}
