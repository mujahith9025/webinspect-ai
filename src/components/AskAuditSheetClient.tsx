"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { getRuleMeta } from "@/analyzers/registry";
import { LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  LedgerButton,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type { ActionDraft, AskEnquiryResult } from "@/features/ai/ask-schemas";
import type { PersistedAuditEnquiryRow } from "@/features/ai/ask-store";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { pagePathToSlug } from "@/lib/page-slug";

const MAX_UI_HISTORY = 30;

const SUGGESTED_ENQUIRIES = [
  "What should we fix first?",
  "Why did the score change?",
  "Which pages share a problem?",
  "What does Content & Structure show?",
] as const;

export interface AskAuditOption {
  id: string;
  targetUrl: string;
  overallScore: number | null;
  createdAt: string;
}

export interface AskHistoryItem {
  id: string;
  auditId: string;
  question: string;
  isSaved: boolean;
  isMissingData: boolean;
  sourceChannel: string;
  createdAt: string;
  result: AskEnquiryResult;
}

function rowToHistoryItem(row: PersistedAuditEnquiryRow): AskHistoryItem {
  return {
    id: row.id,
    auditId: row.audit_id,
    question: row.question,
    isSaved: Boolean(row.is_saved),
    isMissingData: Boolean(row.is_missing_data),
    sourceChannel: row.source_channel,
    createdAt: row.created_at,
    result: {
      question: row.question,
      auditId: row.audit_id,
      compareAuditId: row.compare_audit_id,
      isMissingData: Boolean(row.is_missing_data),
      missingDataReason: null,
      blockedReason: null,
      answerEntries: Array.isArray(row.answer_entries) ? row.answer_entries : [],
      citations: Array.isArray(row.citations) ? row.citations : [],
      actionDrafts: Array.isArray(row.action_drafts) ? row.action_drafts : [],
      toolCalls: Array.isArray(row.tool_calls) ? row.tool_calls : [],
      generationMode: row.generation_mode,
      modelId: row.model_used ?? "deterministic-grounded-v1",
      promptVersion: row.prompt_version,
      tokensUsed: row.tokens_used ?? 0,
      estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
      quotaRemaining: null,
    },
  };
}

function urlToPathSlug(pageUrl: string): string {
  try {
    const parsed = new URL(pageUrl);
    return pagePathToSlug(parsed.pathname || "/");
  } catch {
    return pagePathToSlug(pageUrl);
  }
}

export function AskAuditSheetClient({
  initialAuditId,
  initialCompareAuditId,
  availableAudits,
  initialHistory,
  initialResult,
  isSample,
  featureEnabled = true,
}: {
  initialAuditId: string;
  initialCompareAuditId: string | null;
  availableAudits: AskAuditOption[];
  initialHistory: PersistedAuditEnquiryRow[];
  initialResult: AskEnquiryResult | null;
  isSample: boolean;
  featureEnabled?: boolean;
}) {
  const { viewMode } = useWorkspaceView();
  const [selectedAuditId, setSelectedAuditId] = useState(initialAuditId);
  const [compareAuditId, setCompareAuditId] = useState<string>(
    initialCompareAuditId ?? ""
  );
  const [showSnapshotOptions, setShowSnapshotOptions] = useState(false);
  const [questionInput, setQuestionInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [history, setHistory] = useState<AskHistoryItem[]>(() =>
    initialHistory.slice(0, MAX_UI_HISTORY).map(rowToHistoryItem)
  );
  const [activeEnquiryId, setActiveEnquiryId] = useState<string | null>(
    initialHistory[0]?.id ?? null
  );
  const [activeResult, setActiveResult] = useState<AskEnquiryResult | null>(
    initialHistory[0] ? rowToHistoryItem(initialHistory[0]).result : initialResult
  );
  const [highlightedCitationId, setHighlightedCitationId] = useState<string | null>(
    null
  );
  const [selectedDraftKind, setSelectedDraftKind] =
    useState<ActionDraft["kind"]>("task_list");
  const [confirmCheckByDraft, setConfirmCheckByDraft] = useState<
    Record<string, boolean>
  >({});

  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const currentHistoryEntry = useMemo(
    () => history.find((item) => item.id === activeEnquiryId) ?? null,
    [history, activeEnquiryId]
  );

  const activeDraft = useMemo(() => {
    if (!activeResult || activeResult.actionDrafts.length === 0) return null;
    return (
      activeResult.actionDrafts.find((d) => d.kind === selectedDraftKind) ??
      activeResult.actionDrafts[0]
    );
  }, [activeResult, selectedDraftKind]);

  const savedEntries = useMemo(() => history.filter((item) => item.isSaved), [history]);
  const selectedAuditOption = useMemo(
    () =>
      availableAudits.find((a) => a.id === selectedAuditId) ??
      availableAudits[0] ??
      null,
    [availableAudits, selectedAuditId]
  );
  const snapshotControlsOpen = showSnapshotOptions || viewMode === "developer";

  if (!featureEnabled) {
    return (
      <div className="space-y-6">
        <header className="border-b pb-6">
          <p className="font-mono-ledger text-xs uppercase tracking-[0.14em] text-[var(--ink-muted)]">
            VERSION 3 • ENQUIRY SHEET • FEATURE GATED
          </p>
          <h1 className="font-serif-ledger text-2xl font-semibold tracking-tight sm:text-3xl">
            Ask Your Audit
          </h1>
        </header>
        <EmptyState
          title="Ask Your Audit is disabled"
          description="The ask-your-audit-enabled feature flag is currently turned off. Enable it in Vercel Flags to open the Enquiry Sheet."
        />
      </div>
    );
  }

  async function submitEnquiry(overrideQuestion?: string) {
    const trimmed = (overrideQuestion ?? questionInput).trim();
    if (trimmed.length < 2 || submitting) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSubmitting(true);
    setErrorBanner(null);
    setHighlightedCitationId(null);

    try {
      const res = await fetch("/api/ai/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          auditId: selectedAuditId,
          compareAuditId: compareAuditId || null,
          question: trimmed,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json?.result) {
        setErrorBanner(
          json?.happened ?? "Enquiry failed to complete under current access scope."
        );
        return;
      }

      const result = json.result as AskEnquiryResult;
      setActiveResult(result);
      setConfirmCheckByDraft({});
      if (result.actionDrafts[0]) {
        setSelectedDraftKind(result.actionDrafts[0].kind);
      }

      const persistedRow = json.enquiry as PersistedAuditEnquiryRow | null;
      const newEntry: AskHistoryItem = persistedRow
        ? rowToHistoryItem(persistedRow)
        : {
            id: `local-${Date.now().toString(36)}`,
            auditId: result.auditId,
            question: result.question,
            isSaved: false,
            isMissingData: result.isMissingData,
            sourceChannel: "web",
            createdAt: new Date().toISOString(),
            result,
          };

      setActiveEnquiryId(newEntry.id);
      if (!result.blockedReason) {
        setHistory((prev) => [newEntry, ...prev].slice(0, MAX_UI_HISTORY));
      }
      if (!overrideQuestion) {
        setQuestionInput("");
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setErrorBanner("Network interruption while executing read-only audit tools.");
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleSaved(targetId: string) {
    const target = history.find((item) => item.id === targetId);
    if (!target) return;
    const nextSaved = !target.isSaved;

    setHistory((prev) =>
      prev.map((item) =>
        item.id === targetId ? { ...item, isSaved: nextSaved } : item
      )
    );

    if (!targetId.startsWith("local-")) {
      await fetch(`/api/ai/enquiries/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isSaved: nextSaved }),
      }).catch(() => null);
    }
    setToast(
      nextSaved
        ? "Question pinned to Saved Enquiries."
        : "Removed from Saved Enquiries."
    );
  }

  async function deleteSingleEntry(targetId: string) {
    setHistory((prev) => prev.filter((item) => item.id !== targetId));
    if (activeEnquiryId === targetId) {
      setActiveEnquiryId(null);
      setActiveResult(null);
      setHighlightedCitationId(null);
    }

    if (!targetId.startsWith("local-")) {
      await fetch(`/api/ai/enquiries/${targetId}`, {
        method: "DELETE",
      }).catch(() => null);
    }
    setToast("Enquiry removed from history.");
  }

  async function clearAllHistory() {
    setHistory([]);
    setActiveEnquiryId(null);
    setActiveResult(null);
    setHighlightedCitationId(null);
    setConfirmCheckByDraft({});

    if (!isSample) {
      await fetch(`/api/ai/enquiries?auditId=${encodeURIComponent(selectedAuditId)}`, {
        method: "DELETE",
      }).catch(() => null);
    }
    setToast("Enquiry history cleared cleanly.");
  }

  async function confirmActionDraft(draft: ActionDraft) {
    if (!activeResult) return;
    const nowIso = new Date().toISOString();

    const updateDraftList = (drafts: ActionDraft[]) =>
      drafts.map((d) =>
        d.id === draft.id ? { ...d, confirmed: true, confirmedAt: nowIso } : d
      );

    setActiveResult((prev) =>
      prev ? { ...prev, actionDrafts: updateDraftList(prev.actionDrafts) } : prev
    );

    if (activeEnquiryId) {
      setHistory((prev) =>
        prev.map((item) =>
          item.id === activeEnquiryId
            ? {
                ...item,
                result: {
                  ...item.result,
                  actionDrafts: updateDraftList(item.result.actionDrafts),
                },
              }
            : item
        )
      );

      if (!activeEnquiryId.startsWith("local-")) {
        await fetch(`/api/ai/enquiries/${activeEnquiryId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmDraftId: draft.id }),
        }).catch(() => null);
      }
    }

    setToast(`${draft.title} confirmed. Ready to copy or open in your client.`);
  }

  async function copyConfirmedDraft(draft: ActionDraft) {
    if (!draft.confirmed) return;
    const fullText = draft.subject
      ? `Subject: ${draft.subject}\n\n${draft.body}`
      : draft.body;
    try {
      await navigator.clipboard.writeText(fullText);
      setToast("Confirmed draft copied to clipboard.");
    } catch {
      setToast("Clipboard unavailable — select and copy draft text directly.");
    }
  }

  const auditQuery = isSample
    ? "?sample=1"
    : `?auditId=${encodeURIComponent(selectedAuditId)}`;

  return (
    <div className="space-y-6">
      <LedgerToast
        open={Boolean(toast)}
        message={toast ?? ""}
        onDismiss={() => setToast(null)}
      />

      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta="Inspecting Northwind Press sample snapshot via read-only tools. Sign in or run a live crawl to persist Saved Enquiries across reloads."
        />
      )}

      {/* Header Strip */}
      <section className="border border-[var(--rule)] bg-[var(--paper-elevated)] p-4 sm:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="font-mono-ledger text-xs uppercase tracking-[0.14em] text-[var(--ink-muted)]">
              {viewMode === "simple"
                ? "ASK AI ABOUT YOUR SITE"
                : "VERSION 3 • ENQUIRY SHEET • FIXED READ-ONLY TOOLS & RLS"}
            </p>
            <h1 className="font-serif-ledger text-2xl font-semibold tracking-tight sm:text-3xl">
              Ask Your Audit
            </h1>
            <p className="max-w-2xl text-sm text-[var(--ink-muted)]">
              Ask plain-English questions about what was checked, what to fix first, or
              what changed since your last run. Every answer links to evidence from your
              audit—or tells you honestly when the check doesn&apos;t cover it.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href={`/overview${auditQuery}`}
              className="ledger-btn inline-flex min-h-[44px] items-center border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Summary
            </Link>
            <Link
              href={`/issues${auditQuery}`}
              className="ledger-btn inline-flex min-h-[44px] items-center border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Fix List
            </Link>
            <Link
              href={`/settings${auditQuery}`}
              className="ledger-btn inline-flex min-h-[44px] items-center border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Settings
            </Link>
          </div>
        </div>

        {/* Scope Summary + Collapsible Audit/Comparison Selectors */}
        <div className="mt-4 border-t border-[var(--rule)] pt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-ledger">
            <span className="text-[var(--ink-muted)]">
              {selectedAuditOption ? (
                <>
                  Answering for{" "}
                  <strong className="text-[var(--ink)]">
                    {selectedAuditOption.targetUrl}
                  </strong>{" "}
                  ({selectedAuditOption.overallScore ?? "N/A"}/100 ·{" "}
                  {selectedAuditOption.createdAt.slice(0, 10)})
                </>
              ) : (
                "Select an audit snapshot"
              )}
            </span>
            {viewMode === "simple" && (
              <button
                type="button"
                aria-expanded={snapshotControlsOpen}
                onClick={() => setShowSnapshotOptions((prev) => !prev)}
                className="min-h-[34px] border border-[var(--rule)] bg-[var(--paper)] px-2.5 py-1 text-[11px] uppercase tracking-wider text-[var(--ink)] hover:border-[var(--ink)] cursor-pointer"
              >
                {snapshotControlsOpen
                  ? "Hide snapshot options ▴"
                  : "Change snapshot / compare ▾"}
              </button>
            )}
          </div>

          {snapshotControlsOpen && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  Active Audit Snapshot
                </span>
                <select
                  aria-label="Active audit snapshot"
                  value={selectedAuditId}
                  onChange={(e) => {
                    setSelectedAuditId(e.target.value);
                    setErrorBanner(null);
                  }}
                  className="w-full min-h-[44px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs"
                >
                  {availableAudits.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.targetUrl} ({a.overallScore ?? "N/A"}/100 •{" "}
                      {a.createdAt.slice(0, 10)})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  Comparison Baseline (Optional)
                </span>
                <select
                  aria-label="Comparison baseline audit"
                  value={compareAuditId}
                  onChange={(e) => setCompareAuditId(e.target.value)}
                  className="w-full min-h-[44px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs"
                >
                  <option value="">Auto-resolve prior snapshot</option>
                  {availableAudits
                    .filter((a) => a.id !== selectedAuditId)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.targetUrl} ({a.overallScore ?? "N/A"}/100 •{" "}
                        {a.createdAt.slice(0, 10)})
                      </option>
                    ))}
                </select>
              </label>
            </div>
          )}
        </div>
      </section>

      {/* Main Enquiry Sheet + Margin Evidence Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(290px,1fr)]">
        {/* Left: Enquiry Form, Heading, Numbered Answers & Unconfirmed Action Drafts */}
        <div className="min-w-0 space-y-6">
          <section className="border border-[var(--rule)] bg-[var(--paper)] p-4 sm:p-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitEnquiry();
              }}
              className="space-y-3"
            >
              <div>
                <label
                  htmlFor="ask-question-input"
                  className="block font-mono-ledger text-xs uppercase tracking-[0.12em] text-[var(--ink-muted)]"
                >
                  New Enquiry
                </label>
                <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  Ask about top priorities, broken links, accessibility issues, or score
                  changes.
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="ask-question-input"
                  type="text"
                  maxLength={750}
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder="Ask e.g. What should we fix first, or why did the score change?"
                  className="min-h-[44px] flex-1 border border-[var(--rule)] bg-[var(--paper-elevated)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                <LedgerButton
                  type="submit"
                  variant="primary"
                  disabled={submitting || questionInput.trim().length < 2}
                  className="min-h-[44px] shrink-0 px-4"
                >
                  {submitting ? "Checking Audit..." : "Submit Enquiry"}
                </LedgerButton>
              </div>
            </form>

            {/* Quick Prompt Index */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                Try asking:
              </span>
              {SUGGESTED_ENQUIRIES.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setQuestionInput(prompt);
                    void submitEnquiry(prompt);
                  }}
                  className="min-h-[36px] border border-[var(--rule)] bg-[var(--paper-elevated)] px-2.5 py-1 text-left font-mono-ledger text-[11px] text-[var(--ink)] hover:border-[var(--ink)] cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {errorBanner && (
              <div
                role="alert"
                className="mt-4 border-l-4 border-[var(--signal)] bg-[var(--paper-elevated)] p-3 text-sm text-[var(--signal)]"
              >
                {errorBanner}
              </div>
            )}
          </section>

          {/* Active Enquiry Sheet Output */}
          {activeResult ? (
            <article
              aria-labelledby="active-enquiry-heading"
              className="border border-[var(--rule)] bg-[var(--paper)] p-5 sm:p-6"
            >
              <div className="flex flex-col gap-3 border-b border-[var(--rule)] pb-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <p className="font-mono-ledger text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
                    {viewMode === "simple" ? "ANSWER SUMMARY" : "ENQUIRY HEADING"}
                  </p>
                  <h2
                    id="active-enquiry-heading"
                    className="font-serif-ledger break-words text-xl font-semibold leading-snug text-[var(--ink)] sm:text-2xl"
                  >
                    {activeResult.question}
                  </h2>
                  {viewMode === "developer" ? (
                    <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                      Tools:{" "}
                      {activeResult.toolCalls.length > 0
                        ? activeResult.toolCalls
                            .map((t) => `${t.tool}(${t.rowCount})`)
                            .join(" • ")
                        : "Blocked before query"}{" "}
                      • Mode: {activeResult.generationMode}
                    </p>
                  ) : (
                    <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                      {activeResult.blockedReason
                        ? "Blocked before reading audit data"
                        : `Grounded in ${activeResult.citations.length} measured audit ${
                            activeResult.citations.length === 1
                              ? "citation"
                              : "citations"
                          }`}
                    </p>
                  )}
                </div>

                {currentHistoryEntry && !activeResult.blockedReason && (
                  <LedgerButton
                    variant="secondary"
                    onClick={() => void toggleSaved(currentHistoryEntry.id)}
                    className="min-h-[44px] shrink-0"
                  >
                    {currentHistoryEntry.isSaved ? "Saved" : "Save Question"}
                  </LedgerButton>
                )}
              </div>

              {activeResult.isMissingData && (
                <div className="mt-4 border-l-4 border-[var(--signal)] bg-[var(--paper-elevated)] p-3 text-sm">
                  <strong className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--signal)]">
                    Missing Evidence Notice:
                  </strong>{" "}
                  <span>
                    The audit does not show this for the requested metric or page.
                  </span>
                </div>
              )}

              {activeResult.blockedReason === "injection_or_sql_blocked" && (
                <div className="mt-4 border-l-4 border-[var(--signal)] bg-[var(--paper-elevated)] p-3 text-sm text-[var(--signal)]">
                  Security Guard: Free-form SQL and instruction-override prompts are
                  rejected automatically.
                </div>
              )}

              {/* Numbered Answer Entries */}
              <ol className="mt-5 divide-y divide-[var(--rule)]">
                {activeResult.answerEntries.map((entry) => (
                  <li key={entry.entryNumber} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex items-start gap-3 sm:gap-4">
                      <span className="mt-0.5 shrink-0 border border-[var(--rule)] bg-[var(--paper-elevated)] px-2 py-0.5 font-mono-ledger text-xs font-semibold">
                        {String(entry.entryNumber).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <h3 className="break-words text-base font-semibold text-[var(--ink)]">
                          {entry.heading}
                        </h3>
                        <p className="break-words text-sm leading-relaxed text-[var(--ink)]">
                          {entry.body}
                        </p>
                        {entry.citationIds.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {entry.citationIds.map((cid) => (
                              <button
                                key={cid}
                                type="button"
                                onClick={() => setHighlightedCitationId(cid)}
                                className={`min-h-[30px] border px-2 py-0.5 font-mono-ledger text-[11px] cursor-pointer ${
                                  highlightedCitationId === cid
                                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                                    : "border-[var(--rule)] bg-[var(--paper-elevated)] text-[var(--ink)] hover:border-[var(--ink)]"
                                }`}
                              >
                                {viewMode === "simple"
                                  ? `View proof [${cid}]`
                                  : `[${cid}] Margin Evidence`}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>

              {/* Action Drafts Workbench — explicit confirmation gate */}
              {activeResult.actionDrafts.length > 0 && activeDraft && (
                <section
                  aria-label="Action drafts"
                  className="mt-6 border-t border-[var(--rule)] pt-5"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-mono-ledger text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
                        {viewMode === "simple"
                          ? "READY TO SHARE • REVIEW BEFORE SENDING"
                          : "ACTION DRAFTS • USER CONFIRMATION REQUIRED BEFORE SENDING"}
                      </p>
                      <h3 className="font-serif-ledger text-lg font-semibold">
                        {activeDraft.title}
                      </h3>
                    </div>

                    <div
                      className="flex flex-wrap gap-1.5"
                      role="tablist"
                      aria-label="Draft format"
                    >
                      {activeResult.actionDrafts.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          role="tab"
                          aria-selected={activeDraft.id === d.id}
                          onClick={() => setSelectedDraftKind(d.kind)}
                          className={`min-h-[40px] border px-3 py-1.5 font-mono-ledger text-[11px] uppercase tracking-wider ${
                            activeDraft.id === d.id
                              ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                              : "border-[var(--rule)] bg-[var(--paper-elevated)] text-[var(--ink)]"
                          }`}
                        >
                          {d.kind === "task_list"
                            ? "Task List"
                            : d.kind === "fix_plan"
                              ? "Fix Plan"
                              : "Client Email"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 border border-[var(--rule)] bg-[var(--paper-elevated)] p-4">
                    {activeDraft.subject && (
                      <p className="mb-2 border-b border-[var(--rule)] pb-2 font-mono-ledger text-xs">
                        <strong>Subject:</strong> {activeDraft.subject}
                      </p>
                    )}
                    <pre className="whitespace-pre-wrap break-words font-mono-ledger text-xs leading-relaxed text-[var(--ink)]">
                      {activeDraft.body}
                    </pre>
                  </div>

                  <div className="mt-3 flex flex-col gap-3 border border-[var(--rule)] p-3 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex items-start gap-2.5 text-xs text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={
                          activeDraft.confirmed ||
                          Boolean(confirmCheckByDraft[activeDraft.id])
                        }
                        disabled={activeDraft.confirmed}
                        onChange={(e) =>
                          setConfirmCheckByDraft((prev) => ({
                            ...prev,
                            [activeDraft.id]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--ink)]"
                      />
                      <span>
                        {activeDraft.confirmed
                          ? `Confirmed by user at ${activeDraft.confirmedAt?.slice(0, 19).replace("T", " ")} UTC`
                          : "Confirm draft accuracy before copying or opening an outbound message (nothing is sent automatically)."}
                      </span>
                    </label>

                    <div className="flex flex-wrap gap-2">
                      {!activeDraft.confirmed ? (
                        <LedgerButton
                          variant="primary"
                          disabled={!confirmCheckByDraft[activeDraft.id]}
                          onClick={() => void confirmActionDraft(activeDraft)}
                          className="min-h-[44px]"
                        >
                          Confirm Draft
                        </LedgerButton>
                      ) : (
                        <>
                          <LedgerButton
                            variant="secondary"
                            onClick={() => void copyConfirmedDraft(activeDraft)}
                            className="min-h-[44px]"
                          >
                            Copy Confirmed Draft
                          </LedgerButton>
                          {activeDraft.kind === "client_email" && (
                            <a
                              href={`mailto:?subject=${encodeURIComponent(
                                activeDraft.subject ?? "Audit Summary"
                              )}&body=${encodeURIComponent(activeDraft.body)}`}
                              className="ledger-btn inline-flex min-h-[44px] items-center border border-[var(--ink)] bg-[var(--ink)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider text-[var(--paper)]"
                            >
                              Open Email Client
                            </a>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </article>
          ) : (
            <EmptyState
              title="No active enquiry on sheet"
              description="Submit a plain-language question above or choose one of the quick enquiries. Every answer renders as numbered entries with evidence in the margin."
            />
          )}
        </div>

        {/* Right Margin: Citations Rail + Saved Questions & History */}
        <aside aria-label="Margin evidence and history" className="min-w-0 space-y-6">
          {/* Margin Evidence Panel */}
          <section className="border border-[var(--rule)] bg-[var(--paper-elevated)] p-4">
            <div className="border-b border-[var(--rule)] pb-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
                MARGIN EVIDENCE
              </p>
              <h2 className="font-serif-ledger text-lg font-semibold">
                Cited Findings & Pages
              </h2>
            </div>

            {activeResult && activeResult.citations.length > 0 ? (
              <ul className="mt-3 space-y-3">
                {activeResult.citations.map((cit) => {
                  const isFocused = highlightedCitationId === cit.citationId;
                  const ruleTitle = cit.ruleId
                    ? getRuleMeta(cit.ruleId)?.title
                    : undefined;
                  return (
                    <li
                      key={cit.citationId}
                      className={`border p-3 text-xs ${
                        isFocused
                          ? "border-[var(--ink)] bg-[var(--paper)]"
                          : "border-[var(--rule)] bg-[var(--paper)]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-mono-ledger font-semibold">
                          {viewMode === "simple" && ruleTitle
                            ? `[${cit.citationId}] ${ruleTitle}`
                            : `[${cit.citationId}] ${cit.ruleId ?? cit.kind.toUpperCase()}`}
                        </span>
                        {cit.severity && (
                          <span className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                            {cit.severity}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 break-words leading-relaxed text-[var(--ink)]">
                        {cit.excerpt}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2 font-mono-ledger text-[11px]">
                        {cit.ruleId && (
                          <Link
                            href={`/issues/${encodeURIComponent(cit.ruleId)}${auditQuery}`}
                            className="underline underline-offset-2 hover:text-[var(--signal)]"
                          >
                            {viewMode === "simple"
                              ? `Fix guide (${cit.ruleId})`
                              : `Rule ${cit.ruleId}`}
                          </Link>
                        )}
                        {cit.pageUrl && (
                          <Link
                            href={`/pages/${urlToPathSlug(cit.pageUrl)}${auditQuery}`}
                            className="break-all underline underline-offset-2 hover:text-[var(--signal)]"
                          >
                            Inspect page
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-[var(--ink-muted)]">
                No margin citations attached to the current entry.
              </p>
            )}
          </section>

          {/* Saved Questions & History Archive */}
          <section className="border border-[var(--rule)] bg-[var(--paper)] p-4">
            <div className="flex items-center justify-between border-b border-[var(--rule)] pb-2">
              <div>
                <p className="font-mono-ledger text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
                  SAVED ({savedEntries.length}) • HISTORY ({history.length})
                </p>
                <h2 className="font-serif-ledger text-lg font-semibold">
                  Enquiry Ledger
                </h2>
              </div>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearAllHistory()}
                  className="min-h-[36px] border border-[var(--rule)] px-2.5 py-1 font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--signal)] hover:border-[var(--signal)]"
                >
                  Clear History
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--ink-muted)]">
                No stored enquiry history for this snapshot.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--rule)]">
                {history.map((item) => (
                  <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveEnquiryId(item.id);
                        setActiveResult(item.result);
                        setHighlightedCitationId(null);
                      }}
                      className="block w-full text-left"
                    >
                      <span className="block break-words text-sm font-medium text-[var(--ink)] hover:underline">
                        {item.question}
                      </span>
                      <span className="mt-0.5 block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                        {item.isSaved ? "SAVED • " : ""}
                        {item.sourceChannel} • {item.createdAt.slice(0, 10)}
                      </span>
                    </button>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void toggleSaved(item.id)}
                        className="min-h-[30px] border border-[var(--rule)] px-2 py-0.5 font-mono-ledger text-[10px] uppercase hover:border-[var(--ink)]"
                      >
                        {item.isSaved ? "Unsave" : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteSingleEntry(item.id)}
                        className="min-h-[30px] border border-[var(--rule)] px-2 py-0.5 font-mono-ledger text-[10px] uppercase text-[var(--signal)] hover:border-[var(--signal)]"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
