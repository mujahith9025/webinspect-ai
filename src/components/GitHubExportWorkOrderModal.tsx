"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";
import type { Finding } from "@/types/inspection";

interface DraftPreview {
  fingerprint: string;
  ruleId: string;
  title: string;
  body: string;
  labels: string[];
  affectedUrls: string[];
  aiRewritten: boolean;
  aiMode: "none" | "ai_gateway" | "deterministic_fallback";
  aiModelId: string | null;
  truncated: boolean;
  sanitizedMentionsCount: number;
}

interface PreviewResponse {
  project: { id: string; name: string };
  integration: {
    id: string;
    account_login: string;
    status: string;
  } | null;
  repoLink: {
    id: string;
    fullName: string;
    isPrivate: boolean;
    requiresPublicConfirmation: boolean;
  } | null;
  existingLinks: Array<{
    rule_id: string;
    fingerprint: string;
    github_issue_number: number;
    github_issue_url: string;
    issue_state: string;
    sync_status: string;
  }>;
  drafts: DraftPreview[];
  error?: string;
  happened?: string;
  nextAction?: string;
}

interface ExportResultSummary {
  repoFullName: string;
  repoIsPrivate: boolean;
  createdCount: number;
  deduplicatedCount: number;
  failedCount: number;
  results: Array<{
    ruleId: string;
    findingIds: string[];
    fingerprint: string;
    outcome: "created" | "deduplicated" | "failed";
    issueNumber: number | null;
    issueUrl: string | null;
    issueTitle: string;
    aiRewritten: boolean;
    errorCode?: string;
    errorMessage?: string;
  }>;
}

export interface GitHubExportWorkOrderModalProps {
  open: boolean;
  auditId: string | null;
  findings: Finding[];
  defaultMode?: "single" | "grouped" | "batch";
  onClose: () => void;
  onExportCompleted?: (summary: ExportResultSummary) => void;
}

export function GitHubExportWorkOrderModal(props: GitHubExportWorkOrderModalProps) {
  if (!props.open) return null;
  const resetKey = `${props.auditId ?? ""}-${props.defaultMode ?? "single"}-${props.findings
    .map((f) => f.id ?? f.ruleId)
    .join(",")}`;
  return <GitHubExportWorkOrderContent key={resetKey} {...props} />;
}

function GitHubExportWorkOrderContent({
  auditId,
  findings,
  defaultMode = "single",
  onClose,
  onExportCompleted,
}: GitHubExportWorkOrderModalProps) {
  const [mode, setMode] = useState<"single" | "grouped" | "batch">(defaultMode);
  const [aiRewrite, setAiRewrite] = useState(false);
  const [confirmPublicRepo, setConfirmPublicRepo] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [previewState, setPreviewState] = useState<{
    loadedKey: string;
    data: PreviewResponse | null;
    error: string | null;
  }>({ loadedKey: "", data: null, error: null });
  const [activeDraftIdx, setActiveDraftIdx] = useState(0);
  const [exportErrorBanner, setExportErrorBanner] = useState<string | null>(null);
  const [exportSummary, setExportSummary] = useState<ExportResultSummary | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const validIds = useMemo(
    () =>
      findings
        .map((f) => f.id)
        .filter((id): id is string => Boolean(id && !id.startsWith("sample-"))),
    [findings]
  );

  const requestKey = `${auditId ?? ""}:${mode}:${aiRewrite}:${validIds.join(",")}:${refreshTick}`;
  const loadingPreview =
    Boolean(auditId) && validIds.length > 0 && previewState.loadedKey !== requestKey;
  const previewData = previewState.loadedKey === requestKey ? previewState.data : null;
  const errorBanner =
    exportErrorBanner ??
    (validIds.length === 0
      ? "Run a live inspection first before exporting findings to GitHub."
      : previewState.loadedKey === requestKey
        ? previewState.error
        : null);

  useEffect(() => {
    if (!auditId || validIds.length === 0) return;
    let cancelled = false;

    fetch("/api/github/issues", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "preview",
        auditId,
        findingIds: validIds,
        mode,
        aiRewrite,
      }),
    })
      .then(async (res) => {
        const json = (await res.json()) as PreviewResponse;
        if (cancelled) return;
        if (!res.ok) {
          setPreviewState({
            loadedKey: requestKey,
            data: null,
            error: json.happened || "Unable to prepare GitHub issue preview.",
          });
        } else {
          setPreviewState({ loadedKey: requestKey, data: json, error: null });
          setActiveDraftIdx(0);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewState({
            loadedKey: requestKey,
            data: null,
            error: "Network error while preparing GitHub work order preview.",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [aiRewrite, auditId, mode, requestKey, validIds]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleConfirmExport() {
    if (!auditId || validIds.length === 0) return;

    setExporting(true);
    setExportErrorBanner(null);
    try {
      const res = await fetch("/api/github/issues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "export",
          auditId,
          findingIds: validIds,
          mode,
          aiRewrite,
          confirmPublicRepoExport: confirmPublicRepo,
        }),
      });
      const json = (await res.json()) as ExportResultSummary & {
        happened?: string;
        nextAction?: string;
      };
      if (!res.ok) {
        setExportErrorBanner(
          [json.happened, json.nextAction].filter(Boolean).join(" ") ||
            "GitHub export failed."
        );
        return;
      }
      setExportSummary(json);
      onExportCompleted?.(json);
      setRefreshTick((t) => t + 1);
    } catch {
      setExportErrorBanner("Network error while submitting issues to GitHub.");
    } finally {
      setExporting(false);
    }
  }

  const drafts = previewData?.drafts ?? [];
  const activeDraft = drafts[activeDraftIdx] ?? drafts[0] ?? null;
  const repoLink = previewData?.repoLink ?? null;
  const integrationConnected = previewData?.integration?.status === "connected";
  const publicWarningRequired = Boolean(repoLink && !repoLink.isPrivate);
  const existingForActive = activeDraft
    ? (previewData?.existingLinks ?? []).find(
        (item) => item.fingerprint === activeDraft.fingerprint
      )
    : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45"
      role="dialog"
      aria-modal="true"
      aria-label="GitHub Issue Work Order Drawer"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-[var(--paper)] border-l-2 border-[var(--ink)] h-full flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--ink)] bg-[var(--paper-elevated)] px-5 py-3.5 shrink-0">
          <div>
            <p className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
              WORK ORDER // ISSUE DISPATCH LEDGER
            </p>
            <h2 className="text-base font-semibold">
              Export Findings to GitHub ({findings.length} selected)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GitHub work order drawer"
            className="border border-[var(--ink)] px-2.5 py-1 font-mono-ledger text-xs hover:bg-[var(--paper)] cursor-pointer"
          >
            CLOSE [ESC]
          </button>
        </div>

        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--ink)]/20">
          {/* LEFT PANE: Finding Selection & Work Order Controls */}
          <div className="lg:col-span-5 p-5 space-y-5 bg-[var(--paper)]">
            <div className="space-y-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                1. Target Repository
              </p>
              {!integrationConnected ? (
                <div className="border border-[var(--signal)] bg-[var(--paper-elevated)] p-3 text-xs space-y-2">
                  <p className="font-semibold text-[var(--signal)]">
                    GitHub account not connected
                  </p>
                  <p className="text-[var(--ink-muted)]">
                    Connect your own GitHub account (issues:write, metadata:read) and
                    map a repository before dispatching work orders.
                  </p>
                  <Link
                    href="/settings#github-integration-heading"
                    className="inline-block font-mono-ledger text-xs underline underline-offset-4"
                  >
                    Open GitHub Connection Settings →
                  </Link>
                </div>
              ) : !repoLink ? (
                <div className="border border-[var(--signal)] bg-[var(--paper-elevated)] p-3 text-xs space-y-2">
                  <p className="font-semibold text-[var(--signal)]">
                    No repository mapped to {previewData?.project.name}
                  </p>
                  <p className="text-[var(--ink-muted)]">
                    Each project maps to one repository to prevent duplicate or
                    misplaced issues.
                  </p>
                  <Link
                    href="/settings#github-integration-heading"
                    className="inline-block font-mono-ledger text-xs underline underline-offset-4"
                  >
                    Map Project Repository in Settings →
                  </Link>
                </div>
              ) : (
                <div className="border bg-[var(--paper-elevated)] p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-ledger text-xs font-semibold">
                      {repoLink.fullName}
                    </span>
                    <span
                      className={`font-mono-ledger text-[10px] uppercase px-1.5 py-0.5 border ${
                        repoLink.isPrivate
                          ? "border-[var(--ink)] text-[var(--ink)]"
                          : "border-[var(--signal)] text-[var(--signal)] font-semibold"
                      }`}
                    >
                      {repoLink.isPrivate ? "PRIVATE REPO" : "PUBLIC REPO"}
                    </span>
                  </div>
                  <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                    Connected as @{previewData?.integration?.account_login}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                2. Export Granularity
              </p>
              <div className="grid grid-cols-3 gap-1.5 font-mono-ledger text-[11px]">
                {(["single", "grouped", "batch"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setMode(option)}
                    className={`border px-2 py-1.5 uppercase cursor-pointer ${
                      mode === option
                        ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                        : "border-[var(--ink)]/30 bg-[var(--paper)] hover:border-[var(--ink)]"
                    }`}
                  >
                    {option === "single"
                      ? "1 Finding"
                      : option === "grouped"
                        ? "Grouped Rule"
                        : "Selected Batch"}
                  </button>
                ))}
              </div>
            </div>

            <div className="border bg-[var(--paper-elevated)] p-3 space-y-2">
              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiRewrite}
                  onChange={(e) => setAiRewrite(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--signal)]"
                />
                <span>
                  <span className="font-semibold block">
                    AI-assisted description rewrite
                  </span>
                  <span className="text-[var(--ink-muted)] block text-[11px]">
                    Uses stored inspection evidence only; explicitly labelled as AI in
                    the GitHub issue body. Falls back cleanly if AI is offline.
                  </span>
                </span>
              </label>
            </div>

            {publicWarningRequired && (
              <div
                role="alert"
                className="border-2 border-[var(--signal)] bg-[var(--paper)] p-3.5 space-y-2 text-xs"
              >
                <p className="font-mono-ledger font-semibold uppercase text-[var(--signal)]">
                  PRIVACY WARNING // PUBLIC REPOSITORY
                </p>
                <p className="text-[var(--ink)]">
                  Target repository <strong>{repoLink?.fullName}</strong> is public.
                  URLs, DOM selectors, and evidence snippets from this audit will be
                  visible to anyone on GitHub.
                </p>
                <label className="flex items-start gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={confirmPublicRepo}
                    onChange={(e) => setConfirmPublicRepo(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--signal)]"
                  />
                  <span className="font-medium">
                    Confirm publishing this inspection evidence to {repoLink?.fullName}
                  </span>
                </label>
              </div>
            )}

            <div className="space-y-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                3. Queue ({drafts.length} ticket{drafts.length === 1 ? "" : "s"})
              </p>
              <div className="divide-y border bg-[var(--paper)] max-h-48 overflow-y-auto">
                {drafts.map((draft, idx) => {
                  const matchedExisting = (previewData?.existingLinks ?? []).find(
                    (l) => l.fingerprint === draft.fingerprint
                  );
                  return (
                    <button
                      key={draft.fingerprint}
                      type="button"
                      onClick={() => setActiveDraftIdx(idx)}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        idx === activeDraftIdx
                          ? "bg-[var(--paper-elevated)] font-semibold"
                          : ""
                      }`}
                    >
                      <span className="truncate font-mono-ledger">
                        {draft.ruleId} ({draft.affectedUrls.length} URL
                        {draft.affectedUrls.length === 1 ? "" : "s"})
                      </span>
                      {matchedExisting ? (
                        <span className="font-mono-ledger text-[10px] border border-[var(--ink)] px-1.5 py-0.5 shrink-0">
                          #{matchedExisting.github_issue_number} LINKED
                        </span>
                      ) : (
                        <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)] shrink-0">
                          NEW
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {errorBanner && (
              <div
                role="alert"
                className="border border-[var(--signal)] bg-[var(--paper-elevated)] p-3 text-xs text-[var(--signal)]"
              >
                {errorBanner}
              </div>
            )}

            <div className="pt-2 flex flex-wrap gap-2">
              <LedgerButton
                variant="primary"
                disabled={
                  exporting ||
                  loadingPreview ||
                  !integrationConnected ||
                  !repoLink ||
                  drafts.length === 0 ||
                  (publicWarningRequired && !confirmPublicRepo)
                }
                onClick={handleConfirmExport}
              >
                {exporting
                  ? "Dispatching to GitHub..."
                  : `Confirm & Export (${drafts.length})`}
              </LedgerButton>
              <LedgerButton variant="secondary" onClick={onClose}>
                Cancel
              </LedgerButton>
            </div>
          </div>

          {/* RIGHT PANE: Exact Issue Body Preview & Batch Summary */}
          <div className="lg:col-span-7 p-5 space-y-4 bg-[var(--paper-elevated)]">
            {exportSummary && (
              <div className="border border-[var(--ink)] bg-[var(--paper)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                  <p className="font-mono-ledger text-xs font-semibold uppercase">
                    DISPATCH SUMMARY // {exportSummary.repoFullName}
                  </p>
                  <p className="font-mono-ledger text-[11px] tabular-nums">
                    {exportSummary.createdCount} created ·{" "}
                    {exportSummary.deduplicatedCount} deduplicated ·{" "}
                    {exportSummary.failedCount} failed
                  </p>
                </div>
                <ul className="divide-y text-xs">
                  {exportSummary.results.map((item) => (
                    <li
                      key={item.fingerprint}
                      className="py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <span className="font-mono-ledger font-semibold mr-2">
                          {item.ruleId}
                        </span>
                        <span className="font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5">
                          {item.outcome}
                        </span>
                        {item.errorMessage && (
                          <p className="text-[var(--signal)] mt-1">
                            {item.errorMessage}
                          </p>
                        )}
                      </div>
                      {item.issueUrl && item.issueNumber !== null && (
                        <a
                          href={item.issueUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono-ledger underline underline-offset-4 hover:text-[var(--signal)]"
                        >
                          #{item.issueNumber} on GitHub →
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                Exact GitHub Issue Preview
              </p>
              {activeDraft && (
                <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                  {activeDraft.sanitizedMentionsCount > 0
                    ? `${activeDraft.sanitizedMentionsCount} @mention(s) neutralized`
                    : "Escaped & sanitized"}
                </span>
              )}
            </div>

            {loadingPreview ? (
              <div className="border bg-[var(--paper)] p-6 font-mono-ledger text-xs text-[var(--ink-muted)]">
                Generating exact escaped issue preview...
              </div>
            ) : activeDraft ? (
              <div className="border border-[var(--ink)] bg-[var(--paper)] p-4 space-y-3">
                {existingForActive && (
                  <div className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-ledger">
                      Fingerprint matched existing issue{" "}
                      <strong>#{existingForActive.github_issue_number}</strong> (
                      {existingForActive.sync_status})
                    </span>
                    <a
                      href={existingForActive.github_issue_url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono-ledger underline underline-offset-4"
                    >
                      Open #{existingForActive.github_issue_number} →
                    </a>
                  </div>
                )}

                <div className="space-y-1.5 border-b pb-3">
                  <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                    ISSUE TITLE
                  </p>
                  <p className="text-sm font-semibold">{activeDraft.title}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {activeDraft.labels.map((label) => (
                      <span
                        key={label}
                        className="font-mono-ledger text-[10px] border border-[var(--ink)]/40 px-1.5 py-0.5 bg-[var(--paper-elevated)]"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                    EXACT MARKDOWN BODY
                  </p>
                  <pre
                    tabIndex={0}
                    role="region"
                    aria-label="Exact GitHub issue Markdown preview"
                    className="font-mono-ledger text-[11px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--paper-elevated)] border p-3 max-h-[460px] overflow-y-auto"
                  >
                    {activeDraft.body}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="border bg-[var(--paper)] p-6 text-xs text-[var(--ink-muted)]">
                Select one or more findings to preview the generated GitHub issue body.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
