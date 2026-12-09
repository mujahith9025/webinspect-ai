"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  LedgerButton,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type { AiReadinessReport } from "@/features/ai-readiness/analyzer";
import {
  buildRobotsAccessMatrix,
  generateRobotsTxtDraft,
  type MatrixCellStatus,
  type RobotsMatrixCell,
} from "@/features/ai-readiness/robots-matrix";
import { DOCUMENTED_AI_CRAWLERS } from "@/features/ai-readiness/rules";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { pagePathToSlug } from "@/lib/page-slug";

function renderCellBadge(cell: RobotsMatrixCell): {
  mark: string;
  word: string;
  className: string;
} {
  const status: MatrixCellStatus = cell.effectiveStatus;
  if (status === "not_applicable") {
    return {
      mark: "—",
      word: "Not documented",
      className: "text-[var(--ink-muted)] border-transparent",
    };
  }
  if (status === "allowed") {
    return {
      mark: "✓",
      word: "Allowed",
      className: "border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)]",
    };
  }
  if (status === "blocked") {
    return {
      mark: "✕",
      word: "Blocked",
      className:
        "border-[var(--signal)] bg-[var(--paper)] text-[var(--signal)] font-semibold",
    };
  }
  if (status === "ignores_robots_txt") {
    return {
      mark: "!",
      word: "Ignores robots.txt",
      className:
        "border-dashed border-[var(--signal)] bg-[var(--paper)] text-[var(--signal)]",
    };
  }
  return {
    mark: "!",
    word: "May bypass robots.txt",
    className: "border-dashed border-[var(--ink)] text-[var(--ink)]",
  };
}

export function AiReadinessClient({
  report,
  auditId,
  isSample,
  featureEnabled = true,
}: {
  report: AiReadinessReport;
  auditId: string | null;
  isSample: boolean;
  featureEnabled?: boolean;
}) {
  const { viewMode } = useWorkspaceView();
  const [testPath, setTestPath] = useState("/");
  const [selectedCell, setSelectedCell] = useState<RobotsMatrixCell | null>(null);
  const [selectedPageUrl, setSelectedPageUrl] = useState<string>(
    report.rawVsRenderedDiffs[0]?.pageUrl ?? ""
  );

  // Interactive draft robots.txt workbench (strictly manual review, never auto-applied)
  const [allowSearchBots, setAllowSearchBots] = useState(true);
  const [allowUserRequestBots, setAllowUserRequestBots] = useState(true);
  const [allowTrainingBots, setAllowTrainingBots] = useState(false);
  const [tokenOverrides, setTokenOverrides] = useState<
    Record<string, "allow" | "disallow">
  >({});
  const [sharedDisallows, setSharedDisallows] = useState("/admin/, /checkout");
  const [toast, setToast] = useState<string | null>(null);

  const liveMatrix = useMemo(
    () =>
      buildRobotsAccessMatrix({
        robotsTxtRaw: report.robotsTxtRaw,
        robotsHttpStatus: report.robotsTxtStatus,
        targetPath: testPath || "/",
      }),
    [report.robotsTxtRaw, report.robotsTxtStatus, testPath]
  );

  const activeDiff =
    report.rawVsRenderedDiffs.find((d) => d.pageUrl === selectedPageUrl) ??
    report.rawVsRenderedDiffs[0] ??
    null;

  const activeControls =
    report.pageControls.find((c) => c.pageUrl === activeDiff?.pageUrl) ?? null;
  const activeSchema =
    report.structuredDataReports.find((s) => s.pageUrl === activeDiff?.pageUrl) ?? null;
  const activeClarity =
    report.claritySignals.find((c) => c.pageUrl === activeDiff?.pageUrl) ?? null;

  const generatedDraft = useMemo(
    () =>
      generateRobotsTxtDraft({
        allowSearchBots,
        allowUserRequestBots,
        allowTrainingBots,
        overrides: tokenOverrides,
        sharedDisallowedPaths: sharedDisallows
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        sitemapUrl: `${report.origin}/sitemap.xml`,
      }),
    [
      allowSearchBots,
      allowTrainingBots,
      allowUserRequestBots,
      report.origin,
      sharedDisallows,
      tokenOverrides,
    ]
  );

  async function handleCopyDraft() {
    try {
      await navigator.clipboard.writeText(generatedDraft);
      setToast("Copied draft robots.txt to clipboard (review before publishing).");
    } catch {
      setToast("Copy unavailable; use Download Draft robots.txt.");
    }
  }

  function handleDownloadDraft() {
    const blob = new Blob([generatedDraft], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "robots.draft.txt";
    a.click();
    URL.revokeObjectURL(url);
    setToast("Downloaded draft robots.draft.txt.");
  }

  if (!featureEnabled) {
    return (
      <EmptyState
        title="AI Search Readiness disabled"
        description="The ai-readiness-enabled feature flag is currently turned off. Enable it in Vercel Flags to inspect crawler access matrices and raw vs rendered HTML diffs."
      />
    );
  }

  return (
    <div className="space-y-10">
      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${report.origin} · RULES v${report.rulesVersion} · CHECKED ${report.lastChecked}`}
        />
      )}

      {/* Header + Explicit Separation Disclaimer */}
      <header className="border-b pb-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              {viewMode === "simple"
                ? `16 // AI SEARCH READINESS · CHECKED ${report.lastChecked}`
                : `16 // AI SEARCH READINESS · RULESET v${report.rulesVersion} (LAST CHECKED ${report.lastChecked})`}
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              AI Crawler Access, Rendering &amp; Citation Signals
            </h1>
            {viewMode === "simple" && (
              <p className="text-sm text-[var(--ink-muted)] max-w-[65ch]">
                See which AI search engines and model trainers can read your site, how
                much content loads without JavaScript, and generate a clean{" "}
                <code>robots.txt</code> draft.
              </p>
            )}
          </div>
          {(auditId || isSample) && (
            <Link
              href={
                isSample
                  ? "/overview?sample=1"
                  : `/overview?auditId=${encodeURIComponent(auditId!)}`
              }
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
            >
              Back to Overview
            </Link>
          )}
        </div>

        {/* At-a-Glance Readiness Strip */}
        <div
          aria-label="AI readiness quick summary"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1"
        >
          <div className="border bg-[var(--paper-elevated)] p-3 rounded-[2px]">
            <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
              AI Search Bots ({testPath || "/"})
            </p>
            <p className="ledger-numeral text-xl font-semibold mt-0.5">
              {liveMatrix.summary.searchAllowedCount}/
              {liveMatrix.summary.searchTotalCount} allowed
            </p>
          </div>
          <div className="border bg-[var(--paper-elevated)] p-3 rounded-[2px]">
            <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
              Training Crawlers ({testPath || "/"})
            </p>
            <p className="ledger-numeral text-xl font-semibold mt-0.5">
              {liveMatrix.summary.trainingAllowedCount}/
              {liveMatrix.summary.trainingTotalCount} allowed
            </p>
          </div>
          <div className="border bg-[var(--paper-elevated)] p-3 rounded-[2px]">
            <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
              Readable Without JS ({activeDiff?.path ?? "/"})
            </p>
            <p className="ledger-numeral text-xl font-semibold mt-0.5">
              {activeDiff ? `${activeDiff.rawCoveragePercent}% static HTML` : "N/A"}
            </p>
          </div>
        </div>

        <div
          role="note"
          className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] px-4 py-2.5 text-xs"
        >
          <strong>Standalone Readiness Checklist:</strong>{" "}
          {report.noHealthScoreImpactNotice}
        </div>
      </header>

      {/* 1. RULED ROBOTS.TXT ACCESS MATRIX (Crawlers as rows, Purposes as columns) */}
      <section aria-labelledby="robots-matrix-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              id="robots-matrix-heading"
              className="text-lg font-semibold tracking-tight"
            >
              {viewMode === "simple"
                ? "1. Which AI Bots Can Access Your Site (robots.txt)"
                : "1. Ruled AI Crawler Access Matrix (RFC 9309 Precedence)"}
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              {viewMode === "simple" ? (
                <>
                  Checked against{" "}
                  <span className="font-mono-ledger">
                    {report.origin}/robots.txt{" "}
                    {report.robotsTxtStatus
                      ? `(HTTP ${report.robotsTxtStatus})`
                      : "(not fetched)"}
                  </span>
                  . Click any cell to see the exact rule—or enter a page path to test
                  it.
                </>
              ) : (
                <>
                  Evaluated from{" "}
                  <span className="font-mono-ledger">
                    {report.origin}/robots.txt{" "}
                    {report.robotsTxtStatus
                      ? `(HTTP ${report.robotsTxtStatus})`
                      : "(not fetched)"}
                  </span>
                  . Click any cell to view the matched directive and line number.
                </>
              )}
            </p>
          </div>

          <div className="flex items-end gap-2">
            <div>
              <label
                htmlFor="robots-test-path"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Evaluate Route Path
              </label>
              <input
                id="robots-test-path"
                type="text"
                value={testPath}
                onChange={(e) => setTestPath(e.target.value)}
                placeholder="/"
                className="min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 font-mono-ledger text-xs min-w-[200px]"
              />
            </div>
          </div>
        </div>

        <div
          className="overflow-x-auto border border-[var(--ink)] bg-[var(--paper)] rounded-[2px]"
          tabIndex={0}
          role="region"
          aria-label="AI crawler robots.txt access matrix"
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--ink)] bg-[var(--paper-elevated)] font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                <th className="p-3 border-r">Operator &amp; Source</th>
                <th className="p-3 border-r">
                  Search ({liveMatrix.summary.searchAllowedCount}/
                  {liveMatrix.summary.searchTotalCount})
                </th>
                <th className="p-3 border-r">
                  User Request ({liveMatrix.summary.userRequestAllowedCount}/
                  {liveMatrix.summary.userRequestTotalCount})
                </th>
                <th className="p-3">
                  Training ({liveMatrix.summary.trainingAllowedCount}/
                  {liveMatrix.summary.trainingTotalCount})
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {liveMatrix.operators.map((row) => (
                <tr key={row.operator} className="hover:bg-[var(--paper-elevated)]/40">
                  <th scope="row" className="p-3 border-r font-normal align-top">
                    <span className="font-semibold block text-[var(--ink)]">
                      {row.operator}
                    </span>
                    <a
                      href={row.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono-ledger text-[10px] text-[var(--ink-muted)] underline underline-offset-4 hover:text-[var(--signal)]"
                    >
                      {row.sourceLabel} ({row.lastChecked})
                    </a>
                  </th>

                  {(["search", "user_request", "training"] as const).map((purpose) => {
                    const cell = row.cells[purpose];
                    const badge = renderCellBadge(cell);
                    if (!cell.spec) {
                      return (
                        <td
                          key={purpose}
                          className="p-3 border-r last:border-r-0 font-mono-ledger text-[11px] text-[var(--ink-muted)]"
                        >
                          <span aria-hidden="true" className="mr-1.5">
                            {badge.mark}
                          </span>
                          <span>{badge.word}</span>
                        </td>
                      );
                    }
                    return (
                      <td
                        key={purpose}
                        className="p-3 border-r last:border-r-0 align-top"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedCell(cell)}
                          className={`w-full text-left border px-2 py-1.5 rounded-[2px] font-mono-ledger text-[11px] cursor-pointer hover:ring-1 hover:ring-[var(--ink)] ${badge.className}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span>
                              <span aria-hidden="true" className="mr-1.5 font-bold">
                                {badge.mark}
                              </span>
                              <span>{badge.word}</span>
                            </span>
                            <span className="text-[10px] text-[var(--ink-muted)] font-normal">
                              {cell.spec.token}
                            </span>
                          </div>
                          {cell.matchedDirectiveText && (
                            <span className="block text-[10px] mt-1 text-[var(--ink-muted)] font-normal truncate">
                              {cell.matchedDirectiveText}
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {selectedCell && selectedCell.spec && (
          <div
            role="status"
            className="border border-[var(--ink)] bg-[var(--paper-elevated)] p-3.5 text-xs space-y-1.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono-ledger">
              <span className="font-semibold">
                {selectedCell.spec.operator} · {selectedCell.spec.token} (
                {selectedCell.purpose.replace("_", " ").toUpperCase()})
              </span>
              <span className="text-[10px] uppercase border px-1.5 py-0.5">
                {selectedCell.spec.standardStatus} · checked{" "}
                {selectedCell.spec.lastChecked}
              </span>
            </div>
            <p>{selectedCell.reason}</p>
            {selectedCell.spec.caveat && (
              <p className="text-[var(--ink-muted)]">
                Note: {selectedCell.spec.caveat}
              </p>
            )}
          </div>
        )}
      </section>

      {/* 2. SIDE-BY-SIDE RAW HTML VS RENDERED TEXT WITH DIFFERENCES MARKED IN THE MARGIN */}
      <section aria-labelledby="raw-rendered-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              id="raw-rendered-heading"
              className="text-lg font-semibold tracking-tight"
            >
              2. Content Without JavaScript (Raw HTML vs Rendered DOM)
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              Side-by-side comparison showing copy accessible to non-JS fetchers vs
              client-rendered DOM, with differences annotated in the margin.
            </p>
          </div>

          <div>
            <label
              htmlFor="raw-diff-page-select"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Inspect Page Route
            </label>
            <select
              id="raw-diff-page-select"
              value={activeDiff?.pageUrl ?? ""}
              onChange={(e) => setSelectedPageUrl(e.target.value)}
              className="min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 font-mono-ledger text-xs min-w-[240px]"
            >
              {report.rawVsRenderedDiffs.map((d) => (
                <option key={d.pageUrl} value={d.pageUrl}>
                  {d.path} ({d.rawCoveragePercent}% static)
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeDiff && (
          <div className="border border-[var(--ink)] bg-[var(--paper)] rounded-[2px] overflow-hidden">
            <div className="border-b bg-[var(--paper-elevated)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-ledger">
              <span>
                {activeDiff.path} · Raw words: {activeDiff.rawWordCount} vs Rendered:{" "}
                {activeDiff.renderedWordCount} ({activeDiff.rawCoveragePercent}%
                available without JS)
              </span>
              <span
                className={`uppercase px-2 py-0.5 border text-[10px] ${
                  activeDiff.assessment === "js_dependent"
                    ? "border-[var(--signal)] text-[var(--signal)] font-semibold"
                    : "border-[var(--ink)]/50 text-[var(--ink)]"
                }`}
              >
                {activeDiff.assessment.replace(/_/g, " ")}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x">
              {/* LEFT: Raw Static HTML */}
              <div className="p-4 space-y-2.5">
                <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  Raw Server HTML (No JS Executed) · {activeDiff.rawHeadingCount}{" "}
                  Heading(s)
                </p>
                {activeDiff.rawSegments.length === 0 ? (
                  <p className="text-xs text-[var(--signal)] font-mono-ledger">
                    No substantial visible text sentences present in raw static HTML.
                  </p>
                ) : (
                  <ul
                    tabIndex={0}
                    aria-label="Raw server HTML extracted text"
                    className="space-y-2 text-xs max-h-72 overflow-y-auto pr-1"
                  >
                    {activeDiff.rawSegments.map((seg, idx) => (
                      <li
                        key={idx}
                        className="flex items-start justify-between gap-3 border-b pb-1.5"
                      >
                        <span>{seg.text}</span>
                        <span className="font-mono-ledger text-[10px] uppercase shrink-0 text-[var(--ink-muted)] border px-1">
                          {seg.status === "matched" ? "RAW+JS" : "RAW ONLY"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* RIGHT: Rendered DOM + Margin Diff Tags */}
              <div className="p-4 space-y-2.5 bg-[var(--paper-elevated)]/40">
                <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  Rendered DOM · {activeDiff.renderedHeadingCount} Heading(s) (
                  {activeDiff.missingHeadingsInRaw.length} missing from raw)
                </p>
                {activeDiff.renderedSegments.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)] font-mono-ledger">
                    No rendered visible sentences captured.
                  </p>
                ) : (
                  <ul
                    tabIndex={0}
                    aria-label="Rendered DOM extracted text"
                    className="space-y-2 text-xs max-h-72 overflow-y-auto pr-1"
                  >
                    {activeDiff.renderedSegments.map((seg, idx) => (
                      <li
                        key={idx}
                        className={`flex items-start justify-between gap-3 border-b pb-1.5 ${
                          seg.status === "js_only"
                            ? "border-l-2 border-l-[var(--signal)] pl-2"
                            : ""
                        }`}
                      >
                        <span>{seg.text}</span>
                        <span
                          className={`font-mono-ledger text-[10px] uppercase shrink-0 border px-1 ${
                            seg.status === "js_only"
                              ? "border-[var(--signal)] text-[var(--signal)] font-semibold"
                              : "text-[var(--ink-muted)]"
                          }`}
                        >
                          {seg.status === "js_only" ? "+ JS ONLY" : "MATCHED"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Active Page Controls, Structured Data & Clarity Margin Strip */}
            {(activeControls || activeSchema || activeClarity) && (
              <div className="border-t bg-[var(--paper-elevated)] p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {activeControls && (
                  <div className="space-y-1">
                    <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                      Meta Robots &amp; X-Robots-Tag
                    </p>
                    <p className="font-semibold">
                      {activeControls.effect.replace(/_/g, " ")}
                    </p>
                    <p className="text-[var(--ink-muted)]">
                      {activeControls.effectSummary}
                    </p>
                  </div>
                )}

                {activeSchema && (
                  <div className="space-y-1">
                    <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                      Structured Data Match
                    </p>
                    <p className="font-semibold">
                      {activeSchema.typesDetected.length > 0
                        ? activeSchema.typesDetected.join(", ")
                        : "No JSON-LD blocks"}{" "}
                      ({activeSchema.status.replace(/_/g, " ")})
                    </p>
                    {activeSchema.mismatchedFields.map((m, i) => (
                      <p
                        key={i}
                        className="text-[var(--ink)] border-l-2 border-l-[var(--signal)] pl-2"
                      >
                        Mismatch: {m.reason}
                      </p>
                    ))}
                  </div>
                )}

                {activeClarity && (
                  <div className="space-y-1">
                    <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                      Clarity Signals (Title / Headings / Author / Date)
                    </p>
                    <p className="font-semibold">
                      {activeClarity.clarityStatus.replace(/_/g, " ")} · H1:{" "}
                      {activeClarity.h1Count}
                    </p>
                    <p className="text-[var(--ink-muted)]">
                      Author: {activeClarity.authorDetected ?? "Not specified"} · Date:{" "}
                      {activeClarity.dateDetected ?? "Not specified"}
                    </p>
                    <Link
                      href={`/pages/${pagePathToSlug(activeDiff.path)}${
                        auditId ? `?auditId=${encodeURIComponent(auditId)}` : ""
                      }`}
                      className="inline-block font-mono-ledger underline underline-offset-4 hover:text-[var(--signal)] pt-1"
                    >
                      Inspect Full Page Sheet →
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. EXPERIMENTAL CONVENTIONS (/llms.txt) + VERSIONED CHECKLIST */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Versioned Checklist (7 cols) */}
        <section
          aria-labelledby="checklist-heading"
          className="lg:col-span-7 border bg-[var(--paper)] p-5 rounded-[2px] space-y-4"
        >
          <div className="border-b pb-3">
            <h2 id="checklist-heading" className="text-lg font-semibold">
              3. Versioned AI Search Readiness Checklist
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              Documented web standards are clearly separated from experimental
              proposals; rules are never blended into your numeric health score.
            </p>
          </div>

          <ul className="divide-y text-xs">
            {report.checklist.map((item) => (
              <li key={item.ruleId} className="py-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sm">
                    <span className="font-mono-ledger text-xs mr-2 text-[var(--ink-muted)]">
                      {item.ruleId}
                    </span>
                    {item.title}
                  </span>
                  <div className="flex items-center gap-1.5 font-mono-ledger text-[10px] uppercase">
                    <span
                      className={`border px-1.5 py-0.5 ${
                        item.standardStatus === "experimental"
                          ? "border-dashed border-[var(--ink)] text-[var(--ink-muted)]"
                          : "border-[var(--ink)] bg-[var(--paper-elevated)]"
                      }`}
                    >
                      {item.standardStatus}
                    </span>
                    <span
                      className={`border px-1.5 py-0.5 ${
                        item.status === "attention"
                          ? "border-[var(--signal)] text-[var(--signal)]"
                          : "border-[var(--ink)]/50 text-[var(--ink)]"
                      }`}
                    >
                      {item.status.replace("_", " ")}
                    </span>
                  </div>
                </div>
                <p className="text-[var(--ink)]">{item.findingSummary}</p>
                <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                  Source:{" "}
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-4 hover:text-[var(--signal)]"
                  >
                    {item.sourceLabel}
                  </a>{" "}
                  · v{item.version} · Checked {item.lastChecked}
                </p>
                <p className="text-[11px] text-[var(--ink-muted)] italic">
                  {item.noRankingGuaranteeNote}
                </p>
              </li>
            ))}
          </ul>
        </section>

        {/* Experimental Files + Draft robots.txt Workbench (5 cols) */}
        <aside className="lg:col-span-5 space-y-6">
          <section
            aria-labelledby="experimental-heading"
            className="border border-dashed border-[var(--ink)] bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="experimental-heading" className="font-semibold text-sm">
                Optional Experimental Files (`/llms.txt`)
              </h2>
              <span className="font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5">
                EXPERIMENTAL · NO PENALTY
              </span>
            </div>
            <p>{report.experimentalLlmsTxt.summary}</p>
            {report.experimentalLlmsTxt.probe?.llmsTxt.preview && (
              <pre
                tabIndex={0}
                role="region"
                aria-label="Experimental llms.txt preview"
                className="font-mono-ledger text-[11px] whitespace-pre-wrap break-words bg-[var(--paper)] border p-2.5 max-h-40 overflow-y-auto"
              >
                {report.experimentalLlmsTxt.probe.llmsTxt.preview}
              </pre>
            )}
          </section>

          <section
            aria-labelledby="draft-generator-heading"
            className="border border-[var(--ink)] bg-[var(--paper)] p-4 rounded-[2px] space-y-4"
          >
            <div className="border-b pb-2.5">
              <p className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--signal)]">
                {viewMode === "simple"
                  ? "DRAFT HELPER // REVIEW BEFORE PUBLISHING"
                  : "DRAFT WORKBENCH // NEVER APPLIED AUTOMATICALLY"}
              </p>
              <h2
                id="draft-generator-heading"
                className="text-base font-semibold mt-0.5"
              >
                {viewMode === "simple"
                  ? "robots.txt Draft Helper"
                  : "robots.txt Draft Generator"}
              </h2>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowSearchBots}
                  onChange={(e) => setAllowSearchBots(e.target.checked)}
                  className="h-4 w-4 accent-[var(--signal)]"
                />
                <span>
                  Allow AI Search crawlers (`OAI-SearchBot`, `Claude-SearchBot`,
                  `PerplexityBot`, `Googlebot`, `Applebot`)
                </span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowUserRequestBots}
                  onChange={(e) => setAllowUserRequestBots(e.target.checked)}
                  className="h-4 w-4 accent-[var(--signal)]"
                />
                <span>
                  Allow on-demand User-Request fetchers (`ChatGPT-User`, `Claude-User`,
                  `DuckAssistBot`)
                </span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowTrainingBots}
                  onChange={(e) => setAllowTrainingBots(e.target.checked)}
                  className="h-4 w-4 accent-[var(--signal)]"
                />
                <span>
                  Allow Model Training bots/tokens (`GPTBot`, `ClaudeBot`,
                  `Google-Extended`, `CCBot`, `Applebot-Extended`, `meta-externalagent`)
                </span>
              </label>

              <div className="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                    Disallowed Paths (allowed bots)
                  </span>
                  <input
                    type="text"
                    value={sharedDisallows}
                    onChange={(e) => setSharedDisallows(e.target.value)}
                    className="w-full min-h-[34px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-2 font-mono-ledger text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                    Override Specific Bot
                  </span>
                  <select
                    aria-label="Override specific crawler token"
                    value=""
                    onChange={(e) => {
                      const [tok, val] = e.target.value.split(":");
                      if (tok && (val === "allow" || val === "disallow")) {
                        setTokenOverrides((prev) => ({ ...prev, [tok]: val }));
                      }
                    }}
                    className="w-full min-h-[34px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-2 font-mono-ledger text-xs"
                  >
                    <option value="">Add token override...</option>
                    {DOCUMENTED_AI_CRAWLERS.map((c) => (
                      <optgroup key={c.id} label={c.token}>
                        <option value={`${c.token}:allow`}>{c.token} → Allow</option>
                        <option value={`${c.token}:disallow`}>
                          {c.token} → Disallow /
                        </option>
                      </optgroup>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <pre
              tabIndex={0}
              role="region"
              aria-label="Generated draft robots.txt output"
              className="font-mono-ledger text-[11px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--paper-elevated)] border p-3 max-h-64 overflow-y-auto"
            >
              {generatedDraft}
            </pre>

            <div className="flex flex-wrap gap-2">
              <LedgerButton variant="primary" onClick={handleCopyDraft}>
                Copy Draft robots.txt
              </LedgerButton>
              <LedgerButton variant="secondary" onClick={handleDownloadDraft}>
                Download robots.draft.txt
              </LedgerButton>
            </div>
          </section>
        </aside>
      </div>

      <LedgerToast
        open={Boolean(toast)}
        message={toast ?? ""}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
