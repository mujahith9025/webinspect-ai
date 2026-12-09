"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { getRuleMeta } from "@/analyzers/registry";
import { AiMarginExplanation } from "@/components/AiMarginExplanation";
import { GitHubExportWorkOrderModal } from "@/components/GitHubExportWorkOrderModal";
import { EvidenceBlock, MarginNote } from "@/components/ledger/LedgerDataDisplay";
import { LedgerDrawer, LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  LedgerButton,
  SampleBanner,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { pagePathToSlug } from "@/lib/page-slug";
import type {
  Finding,
  FindingCommentRecord,
  FindingResolutionStatus,
} from "@/types/inspection";

function formatEffortLabel(effort: Finding["effort"]): string {
  if (effort === "quick") return "Quick fix (~5 min)";
  if (effort === "moderate") return "Moderate fix (~30 min)";
  if (effort === "substantial") return "Larger change";
  return effort;
}

export function FindingDetailClient({
  ruleId,
  auditId,
  targetUrl,
  isSample,
  initialOccurrences,
  initialComments,
  githubIssuesEnabled = true,
}: {
  ruleId: string;
  auditId: string | null;
  targetUrl: string;
  isSample: boolean;
  initialOccurrences: Finding[];
  initialComments: FindingCommentRecord[];
  githubIssuesEnabled?: boolean;
}) {
  const { viewMode, setViewMode } = useWorkspaceView();
  const [occurrences, setOccurrences] = useState<Finding[]>(initialOccurrences);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [comments, setComments] = useState<FindingCommentRecord[]>(initialComments);

  const active = occurrences[selectedIdx] ?? occurrences[0];
  const ruleMeta = getRuleMeta(ruleId);
  const [githubDrawerOpen, setGithubDrawerOpen] = useState(false);
  const [linkedIssueBadge, setLinkedIssueBadge] = useState<{
    issueNumber: number;
    issueUrl: string;
  } | null>(
    active.githubIssueNumber && active.githubIssueUrl
      ? {
          issueNumber: active.githubIssueNumber,
          issueUrl: active.githubIssueUrl,
        }
      : null
  );

  const [statusInput, setStatusInput] = useState<FindingResolutionStatus>(
    active?.status ?? "open"
  );
  const [reasonInput, setReasonInput] = useState<string>(active?.statusReason ?? "");
  const [savingStatus, setSavingStatus] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [commentBody, setCommentBody] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  if (!active) return null;

  const isPersisted = Boolean(active.id) && !active.id!.startsWith("sample-");
  const auditQuery = auditId ? `?auditId=${encodeURIComponent(auditId)}` : "";

  const activeComments = comments.filter(
    (c) => !active.id || c.findingId === active.id
  );

  function selectOccurrence(idx: number) {
    setSelectedIdx(idx);
    const next = occurrences[idx];
    if (next) {
      setStatusInput(next.status ?? "open");
      setReasonInput(next.statusReason ?? "");
    }
  }

  async function handleSaveStatus(e: FormEvent) {
    e.preventDefault();
    if (!isPersisted || !active.id) {
      setToast("Sign in or run an inspection first to persist status changes.");
      return;
    }
    if (statusInput === "ignored" && !reasonInput.trim()) {
      setToast("Enter an explanation before ignoring this finding.");
      return;
    }
    setSavingStatus(true);
    try {
      const res = await fetch(`/api/findings/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: statusInput,
          statusReason: reasonInput.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setToast(data.happened ?? "Could not save status.");
        return;
      }
      setOccurrences((prev) =>
        prev.map((item, idx) =>
          idx === selectedIdx
            ? {
                ...item,
                status: data.finding.status,
                statusReason: data.finding.status_reason,
                statusUpdatedAt: data.finding.status_updated_at,
              }
            : item
        )
      );
      setToast(`Status updated to "${statusInput}".`);
    } finally {
      setSavingStatus(false);
    }
  }

  async function handleVerifySingle() {
    if (!isPersisted || !active.id) {
      setToast("Live verification requires a saved audit finding.");
      return;
    }
    setVerifying(true);
    try {
      const res = await fetch(`/api/findings/${active.id}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setToast(data.happened ?? "Verification check failed.");
        return;
      }
      setOccurrences((prev) =>
        prev.map((item, idx) =>
          idx === selectedIdx
            ? {
                ...item,
                status: data.finding.status ?? item.status,
                statusReason: data.finding.status_reason ?? item.statusReason,
                verifiedAt: data.finding.verified_at,
                verifyOutcome: data.finding.verify_outcome,
                verifyDetail: data.finding.verify_detail,
              }
            : item
        )
      );
      setStatusInput(data.finding.status ?? statusInput);
      setReasonInput(data.finding.status_reason ?? reasonInput);
      setToast(
        data.verification.outcome === "passed"
          ? "Verified fixed on live URL."
          : `Verification: ${data.verification.outcome}`
      );
    } finally {
      setVerifying(false);
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!commentBody.trim()) return;
    if (!isPersisted || !active.id) {
      setToast("Run an inspection first to attach reviewer comments.");
      return;
    }
    setSubmittingComment(true);
    try {
      const res = await fetch(`/api/findings/${active.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: commentBody.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setToast(data.happened ?? "Could not add comment.");
        return;
      }
      setComments((prev) => [...prev, data.comment as FindingCommentRecord]);
      setCommentBody("");
      setToast("Comment added to ledger.");
    } finally {
      setSubmittingComment(false);
    }
  }

  let routePath = "/";
  try {
    routePath = new URL(active.pageUrl).pathname || "/";
  } catch {
    routePath = "/";
  }

  const visibleOccurrences =
    occurrences.length > 5 && !showAllLocations ? occurrences.slice(0, 5) : occurrences;

  return (
    <div className="space-y-8">
      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${targetUrl} · RULE ${active.ruleId}`}
        />
      )}

      <nav
        aria-label="Breadcrumb"
        className="font-mono-ledger text-xs text-[var(--ink-muted)]"
      >
        <Link
          href={`/issues${auditQuery}`}
          className="underline underline-offset-4 hover:text-[var(--ink)]"
        >
          Fix List
        </Link>{" "}
        / <span>{active.ruleId}</span>
      </nav>

      <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <SeverityMark
              severity={active.severity === "info" ? "low" : active.severity}
            />
            <span className="font-mono-ledger text-xs uppercase border px-2 py-0.5 rounded-[2px]">
              {active.category}
            </span>
            <span className="font-mono-ledger text-xs uppercase border px-2 py-0.5 rounded-[2px] bg-[var(--paper-elevated)]">
              STATUS: {(active.status ?? "open").replace("_", " ")}
            </span>
            {linkedIssueBadge && (
              <a
                href={linkedIssueBadge.issueUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono-ledger text-xs uppercase border border-[var(--ink)] px-2 py-0.5 rounded-[2px] bg-[var(--paper)] hover:text-[var(--signal)]"
              >
                GITHUB #{linkedIssueBadge.issueNumber}
              </a>
            )}
            <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
              {formatEffortLabel(active.effort)} · {occurrences.length}{" "}
              {occurrences.length === 1 ? "page" : "pages"}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            {active.ruleId}:{" "}
            {ruleMeta?.title ??
              (active.category === "accessibility"
                ? "WCAG 2.2 AA Compliance Finding"
                : active.category.toUpperCase() + " Finding")}
          </h1>
          <p className="text-sm text-[var(--ink-muted)] max-w-[65ch]">
            {ruleMeta?.description ?? active.evidence}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {isPersisted && (
            <>
              <LedgerButton
                variant="primary"
                disabled={verifying}
                onClick={handleVerifySingle}
              >
                {verifying ? "Verifying Live URL..." : "Verify Single Fix"}
              </LedgerButton>
              {githubIssuesEnabled && (
                <LedgerButton
                  variant="secondary"
                  onClick={() => setGithubDrawerOpen(true)}
                >
                  {linkedIssueBadge
                    ? `GitHub #${linkedIssueBadge.issueNumber}`
                    : "Export to GitHub"}
                </LedgerButton>
              )}
            </>
          )}
          <Link
            href={`/pages/${pagePathToSlug(routePath)}${auditQuery}`}
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
          >
            Inspect Page Sheet
          </Link>
        </div>
      </header>

      {/* Plain-English Quick Summary Strip */}
      <section
        aria-label="Plain-English fix overview"
        className="border-l-2 border-l-[var(--ink)] border bg-[var(--paper-elevated)] px-4 py-3 rounded-[2px] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
      >
        <p className="text-sm text-[var(--ink)] max-w-[70ch]">
          <strong className="font-semibold">Why fix this:</strong> {active.whyItMatters}
        </p>
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="lg:hidden ledger-btn border border-[var(--ink)] bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider self-start shrink-0 cursor-pointer"
        >
          View How to Fix &amp; AI Helper
        </button>
      </section>

      {/* Main Sheet (7 cols) + Right Margin Column (5 cols on desktop, Drawer on mobile) */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 space-y-6 min-w-0">
          {viewMode === "developer" ? (
            <EvidenceBlock
              pageUrl={active.pageUrl}
              selector={active.selector}
              snippet={active.snippet}
              evidence={active.evidence}
              highlightToken={active.highlightToken}
              screenshotUrl={
                auditId && active.screenshotPath
                  ? `/api/audits/${auditId}/screenshot?path=${encodeURIComponent(
                      active.screenshotPath
                    )}`
                  : null
              }
              highlightRect={active.highlightRect}
            />
          ) : (
            <section className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  WHAT WE FOUND ON {routePath}
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode("developer")}
                  className="font-mono-ledger text-[11px] underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  Show code &amp; CSS selector
                </button>
              </div>
              <p className="text-sm text-[var(--ink)]">{active.evidence}</p>
            </section>
          )}

          {/* Resolution Status Form + Live Verify Outcome */}
          <section
            aria-labelledby="resolution-status-heading"
            className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-4"
          >
            <div>
              <h2
                id="resolution-status-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                RESOLUTION STATUS &amp; VERIFICATION
              </h2>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                Fixed this on your site? Re-check the live page or update its progress
                status below.
              </p>
            </div>

            {active.verifyOutcome && (
              <div
                role="status"
                className={`border-l-2 bg-[var(--paper-elevated)] p-3 rounded-[2px] text-xs space-y-1 ${
                  active.verifyOutcome === "passed"
                    ? "border-[var(--ink)]"
                    : "border-[var(--signal)]"
                }`}
              >
                <p className="font-mono-ledger font-semibold uppercase">
                  LIVE VERIFY RESULT: {active.verifyOutcome.replace("_", " ")}{" "}
                  {active.verifiedAt
                    ? `· ${new Date(active.verifiedAt).toLocaleString()}`
                    : ""}
                </p>
                {active.verifyDetail && <p>{active.verifyDetail}</p>}
              </div>
            )}

            <form onSubmit={handleSaveStatus} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="finding-status-select"
                    className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] mb-1"
                  >
                    Workflow Status
                  </label>
                  <select
                    id="finding-status-select"
                    value={statusInput}
                    onChange={(e) =>
                      setStatusInput(e.target.value as FindingResolutionStatus)
                    }
                    className="w-full min-h-[40px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-2.5 text-xs font-mono-ledger rounded-[2px]"
                  >
                    <option value="open">Open</option>
                    <option value="awaiting_verification">Awaiting Verification</option>
                    <option value="fixed">Fixed</option>
                    <option value="ignored">Ignored</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="finding-status-reason"
                    className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] mb-1"
                  >
                    Reason / Context{" "}
                    {statusInput === "ignored" ? "(required)" : "(optional)"}
                  </label>
                  <input
                    id="finding-status-reason"
                    type="text"
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    placeholder={
                      statusInput === "ignored"
                        ? "e.g. Intentional marketing campaign landing page"
                        : "e.g. Added meta description in PR #48"
                    }
                    className="w-full min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 text-xs font-mono-ledger rounded-[2px]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <LedgerButton
                  type="submit"
                  variant="secondary"
                  disabled={savingStatus || !isPersisted}
                >
                  {savingStatus ? "Saving Status..." : "Save Status"}
                </LedgerButton>
                <LedgerButton
                  type="button"
                  variant="secondary"
                  onClick={() => setDrawerOpen(true)}
                  className="lg:hidden"
                >
                  Open Margin Note
                </LedgerButton>
              </div>
            </form>
          </section>

          {/* All Affected Pages Table */}
          <section
            aria-labelledby="affected-pages-heading"
            className="border bg-[var(--paper)] rounded-[2px] overflow-hidden"
          >
            <div className="border-b bg-[var(--paper-elevated)] px-4 py-2.5 flex items-center justify-between">
              <h2
                id="affected-pages-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                ALL AFFECTED LOCATIONS ({occurrences.length})
              </h2>
            </div>

            <div
              className="overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label="Affected locations table"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] bg-[var(--paper-elevated)]">
                    <th className="p-2.5">Page URL</th>
                    <th className="p-2.5">Status</th>
                    {viewMode === "developer" && <th className="p-2.5">Selector</th>}
                    <th className="p-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibleOccurrences.map((occ, idx) => (
                    <tr
                      key={occ.id ?? `${occ.pageUrl}-${idx}`}
                      className={
                        idx === selectedIdx ? "bg-[var(--paper-elevated)]" : ""
                      }
                    >
                      <td className="p-2.5 font-mono-ledger break-all">
                        {occ.pageUrl}
                      </td>
                      <td className="p-2.5 font-mono-ledger uppercase">
                        {occ.status ?? "open"}
                      </td>
                      {viewMode === "developer" && (
                        <td className="p-2.5 font-mono-ledger text-[var(--ink-muted)] max-w-[180px] truncate">
                          {occ.selector}
                        </td>
                      )}
                      <td className="p-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => selectOccurrence(idx)}
                          className="font-mono-ledger underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer"
                        >
                          {idx === selectedIdx ? "Focused" : "Focus"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {occurrences.length > 5 && (
              <div className="border-t bg-[var(--paper-elevated)] px-4 py-2 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllLocations((prev) => !prev)}
                  className="font-mono-ledger text-xs underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  {showAllLocations
                    ? "Show fewer pages"
                    : `Show all ${occurrences.length} affected locations`}
                </button>
              </div>
            )}
          </section>

          {/* Comments Thread */}
          <section
            aria-labelledby="comments-heading"
            className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-4"
          >
            <h2
              id="comments-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              REVIEWER COMMENTS ({activeComments.length})
            </h2>

            {activeComments.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)] font-mono-ledger">
                No reviewer comments recorded for this occurrence yet.
              </p>
            ) : (
              <ul className="divide-y">
                {activeComments.map((c) => (
                  <li key={c.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                      <span className="font-semibold text-[var(--ink)]">
                        {c.authorLabel}
                      </span>
                      <span>{new Date(c.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="text-sm text-[var(--ink)]">{c.body}</p>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={handleAddComment} className="space-y-2 pt-2 border-t">
              <label
                htmlFor="finding-comment-input"
                className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
              >
                Add Comment
              </label>
              <textarea
                id="finding-comment-input"
                rows={2}
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Document handoff notes, template file path, or verification context..."
                className="w-full border border-[var(--ink)] bg-[var(--paper)] p-2.5 text-sm rounded-[2px]"
              />
              <LedgerButton
                type="submit"
                variant="secondary"
                disabled={submittingComment || !isPersisted}
              >
                {submittingComment ? "Posting Comment..." : "Post Comment"}
              </LedgerButton>
            </form>
          </section>
        </div>

        {/* Sticky Margin Note (Desktop) */}
        <aside
          aria-label="Finding margin note and code patch"
          className="hidden lg:block lg:col-span-5 space-y-4 lg:sticky lg:top-20"
        >
          <MarginNote
            label={
              viewMode === "simple"
                ? `HOW TO FIX // ${active.ruleId}`
                : `MARGIN NOTE // ${active.ruleId}`
            }
            title={
              viewMode === "simple"
                ? formatEffortLabel(active.effort)
                : `${active.category.toUpperCase()} · ${active.effort.toUpperCase()} EFFORT`
            }
            whyItMatters={active.whyItMatters}
            howToFix={active.howToFix}
            codePatch={viewMode === "developer" ? active.codePatch : undefined}
            critical={active.severity === "critical"}
          />
          <AiMarginExplanation
            key={active.id ?? active.ruleId}
            findingId={active.id}
            ruleId={active.ruleId}
            category={active.category}
            isPersisted={isPersisted}
          />
        </aside>
      </div>

      {/* Bottom Drawer on Mobile */}
      <LedgerDrawer
        open={drawerOpen}
        title={
          viewMode === "simple"
            ? `How to Fix — ${active.ruleId}`
            : `Margin Note — ${active.ruleId}`
        }
        onClose={() => setDrawerOpen(false)}
      >
        <div className="space-y-4">
          <MarginNote
            label={
              viewMode === "simple" ? `HOW TO FIX // ${active.ruleId}` : "MARGIN NOTE"
            }
            title={
              viewMode === "simple" ? formatEffortLabel(active.effort) : active.ruleId
            }
            whyItMatters={active.whyItMatters}
            howToFix={active.howToFix}
            codePatch={viewMode === "developer" ? active.codePatch : undefined}
            critical={active.severity === "critical"}
          />
          <AiMarginExplanation
            key={`mobile-${active.id ?? active.ruleId}`}
            findingId={active.id}
            ruleId={active.ruleId}
            category={active.category}
            isPersisted={isPersisted}
          />
        </div>
      </LedgerDrawer>

      <GitHubExportWorkOrderModal
        open={githubDrawerOpen}
        auditId={auditId}
        findings={occurrences.length > 1 ? occurrences : [active]}
        defaultMode={occurrences.length > 1 ? "grouped" : "single"}
        onClose={() => setGithubDrawerOpen(false)}
        onExportCompleted={(summary) => {
          const hit = summary.results.find((r) => r.issueNumber !== null && r.issueUrl);
          if (hit && hit.issueNumber !== null && hit.issueUrl) {
            setLinkedIssueBadge({
              issueNumber: hit.issueNumber,
              issueUrl: hit.issueUrl,
            });
          }
          setToast(
            `GitHub dispatch: ${summary.createdCount} created, ${summary.deduplicatedCount} linked.`
          );
        }}
      />

      <LedgerToast
        open={Boolean(toast)}
        message={toast ?? ""}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
