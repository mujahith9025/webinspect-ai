"use client";

import { useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";
import type {
  FixDraftKind,
  GroundedExplanationPayload,
  GroundedFixDraftPayload,
} from "@/features/ai/schemas";

interface ApiExplainResponse<T> {
  ok: boolean;
  result?: {
    id: string | null;
    cached: boolean;
    generationMode: "ai_gateway" | "deterministic_fallback";
    modelId: string;
    promptVersion: string;
    inputDigest: string;
    data: T;
    unavailableNotice: string | null;
    quotaRemaining: number | null;
    feedbackHelpful: boolean | null;
  };
  happened?: string;
}

const FIX_DRAFT_OPTIONS: Array<{ kind: FixDraftKind; label: string }> = [
  { kind: "title", label: "Title tag draft" },
  { kind: "meta_description", label: "Meta description draft" },
  { kind: "alt_text", label: "Alt text draft" },
  { kind: "structured_data", label: "JSON-LD draft" },
];

export function AiMarginExplanation({
  findingId,
  ruleId,
  category,
  isPersisted,
}: {
  findingId?: string;
  ruleId: string;
  category: string;
  isPersisted: boolean;
}) {
  const [loadingExplain, setLoadingExplain] = useState(false);
  const [explainResult, setExplainResult] = useState<
    ApiExplainResponse<GroundedExplanationPayload>["result"] | null
  >(null);
  const [explainError, setExplainError] = useState<string | null>(null);

  const [draftKind, setDraftKind] = useState<FixDraftKind>(() => {
    if (category === "images") return "alt_text";
    if (ruleId.includes("LD") || ruleId.includes("SCHEMA")) return "structured_data";
    return "title";
  });
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [draftResult, setDraftResult] = useState<
    ApiExplainResponse<GroundedFixDraftPayload>["result"] | null
  >(null);
  const [draftError, setDraftError] = useState<string | null>(null);

  const [feedbackState, setFeedbackState] = useState<boolean | null>(null);
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);

  async function requestExplanation() {
    if (!isPersisted || !findingId) return;
    setLoadingExplain(true);
    setExplainError(null);
    try {
      const res = await fetch("/api/ai/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "finding", findingId }),
      });
      const json = (await res.json()) as ApiExplainResponse<GroundedExplanationPayload>;
      if (!res.ok || !json.ok || !json.result) {
        setExplainError(json.happened ?? "Unable to load grounded AI explanation.");
        return;
      }
      setExplainResult(json.result);
      setFeedbackState(json.result.feedbackHelpful);
    } catch {
      setExplainError("Network interruption while requesting grounded explanation.");
    } finally {
      setLoadingExplain(false);
    }
  }

  async function requestFixDraft(targetKind: FixDraftKind = draftKind) {
    if (!isPersisted || !findingId) return;
    setLoadingDraft(true);
    setDraftError(null);
    setCopiedDraft(false);
    try {
      const res = await fetch("/api/ai/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "fix_draft", findingId, kind: targetKind }),
      });
      const json = (await res.json()) as ApiExplainResponse<GroundedFixDraftPayload>;
      if (!res.ok || !json.ok || !json.result) {
        setDraftError(json.happened ?? "Unable to generate review fix draft.");
        return;
      }
      setDraftResult(json.result);
    } catch {
      setDraftError("Network interruption while generating review draft.");
    } finally {
      setLoadingDraft(false);
    }
  }

  async function submitFeedback(helpful: boolean) {
    if (!explainResult?.id) return;
    setSavingFeedback(true);
    try {
      const res = await fetch("/api/ai/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          explanationId: explainResult.id,
          helpful,
        }),
      });
      if (res.ok) {
        setFeedbackState(helpful);
      }
    } finally {
      setSavingFeedback(false);
    }
  }

  async function copyProposedDraft(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDraft(true);
    } catch {
      setCopiedDraft(false);
    }
  }

  return (
    <section
      aria-label="AI explanation margin note"
      className="border-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
        <div>
          <p className="font-mono-ledger text-[11px] uppercase tracking-widest text-[var(--ink)] font-semibold">
            AI explanation
          </p>
          <p className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
            Margin synthesis · Strictly separate from measured evidence
          </p>
        </div>
        {explainResult && (
          <span className="border px-1.5 py-0.5 font-mono-ledger text-[10px] uppercase bg-[var(--paper)] text-[var(--ink-muted)]">
            {explainResult.generationMode === "ai_gateway"
              ? explainResult.modelId
              : "grounded fallback"}
            {explainResult.cached ? " · cached" : ""}
          </span>
        )}
      </div>

      {!isPersisted || !findingId ? (
        <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
          Run a live inspection or sign in to generate a grounded AI explanation and
          review-marked fix draft from persisted evidence for {ruleId}.
        </p>
      ) : (
        <>
          {!explainResult ? (
            <div className="space-y-2.5">
              <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
                Reads only this stored finding and its captured HTML/header evidence.
                Every claim links to a quoted stored fragment.
              </p>
              <LedgerButton
                className="px-2.5 py-1 text-xs"
                variant="secondary"
                disabled={loadingExplain}
                onClick={requestExplanation}
              >
                {loadingExplain ? "Generating explanation..." : "Explain Finding"}
              </LedgerButton>
            </div>
          ) : (
            <div className="space-y-3 text-xs leading-relaxed">
              <div>
                <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1">
                  SUMMARY
                </p>
                <p className="text-[var(--ink)]">{explainResult.data.summary}</p>
              </div>

              <div>
                <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1">
                  IMPACT
                </p>
                <p className="text-[var(--ink)]">{explainResult.data.impact}</p>
              </div>

              <div>
                <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1">
                  STEPS
                </p>
                <ol className="list-decimal pl-4 space-y-1 text-[var(--ink)]">
                  {explainResult.data.steps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>

              {explainResult.data.codeExample && (
                <div className="space-y-1.5">
                  <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                    CODE EXAMPLE (
                    {explainResult.data.codeExample.language.toUpperCase()})
                  </p>
                  <pre className="border bg-[var(--paper)] p-2 font-mono-ledger text-[11px] overflow-x-auto whitespace-pre-wrap">
                    {`Before:\n${explainResult.data.codeExample.before}\n\nAfter:\n${explainResult.data.codeExample.after}`}
                  </pre>
                </div>
              )}

              <div className="border-t pt-2.5 space-y-1.5">
                <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                  EVIDENCE REFERENCES
                </p>
                <ul className="space-y-1.5">
                  {explainResult.data.evidenceReferences.map((ref, idx) => (
                    <li
                      key={idx}
                      className="border bg-[var(--paper)] px-2.5 py-1.5 font-mono-ledger text-[11px]"
                    >
                      <span className="font-semibold text-[var(--ink)]">
                        [{ref.ruleId} · {ref.sourceField}]
                      </span>{" "}
                      <span className="text-[var(--ink)]">{ref.claim}</span>
                      <span className="block text-[10px] text-[var(--ink-muted)] mt-0.5 truncate">
                        Quote: &quot;{ref.quotedFragment}&quot;
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border bg-[var(--paper)] px-2.5 py-2 text-[11px] text-[var(--ink-muted)]">
                <span className="font-mono-ledger text-[10px] uppercase font-semibold text-[var(--ink)] mr-1.5">
                  Uncertainty:
                </span>
                {explainResult.data.uncertainty}
              </div>

              {explainResult.id && (
                <div className="border-t pt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                    Was this helpful?
                  </span>
                  <div className="flex items-center gap-1.5">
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
                </div>
              )}
            </div>
          )}

          {explainError && (
            <p className="font-mono-ledger text-xs text-[var(--signal)]">
              {explainError}
            </p>
          )}

          {/* Review-Required Fix Drafts */}
          <div className="border-t pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink)] font-semibold">
                Fix drafts
              </p>
              <span className="border border-[var(--signal)] px-1.5 py-0.5 font-mono-ledger text-[10px] uppercase text-[var(--signal)]">
                draft - review
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Select fix draft type"
                value={draftKind}
                onChange={(e) => setDraftKind(e.target.value as FixDraftKind)}
                className="ledger-focus border bg-[var(--paper)] px-2 py-1 font-mono-ledger text-xs rounded-[2px]"
              >
                {FIX_DRAFT_OPTIONS.map((opt) => (
                  <option key={opt.kind} value={opt.kind}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <LedgerButton
                className="px-2.5 py-1 text-xs"
                variant="secondary"
                disabled={loadingDraft}
                onClick={() => requestFixDraft(draftKind)}
              >
                {loadingDraft ? "Drafting..." : "Draft Fix"}
              </LedgerButton>
            </div>

            {draftResult && (
              <div className="border bg-[var(--paper)] p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-ledger text-[10px] uppercase font-semibold text-[var(--signal)]">
                    {draftResult.data.draftLabel} · {draftResult.data.kind}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyProposedDraft(draftResult.data.proposedValue)}
                    className="font-mono-ledger text-[10px] uppercase underline text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  >
                    {copiedDraft ? "Copied" : "Copy Draft"}
                  </button>
                </div>

                {draftResult.data.kind === "alt_text" &&
                  !draftResult.data.imageInspectedDirectly && (
                    <p className="border border-[var(--amber)] bg-[var(--paper-elevated)] px-2 py-1 font-mono-ledger text-[10px] text-[var(--ink)]">
                      GUESS NOTICE: Image pixels were not visually inspected; draft
                      relies strictly on filename and selector context.
                    </p>
                  )}

                <pre className="border bg-[var(--paper-elevated)] p-2 font-mono-ledger text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {draftResult.data.proposedValue}
                </pre>
                <p className="text-[11px] text-[var(--ink-muted)]">
                  {draftResult.data.uncertainty}
                </p>
              </div>
            )}

            {draftError && (
              <p className="font-mono-ledger text-xs text-[var(--signal)]">
                {draftError}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
