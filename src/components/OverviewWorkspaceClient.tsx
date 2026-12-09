"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AiMarginExplanation } from "@/components/AiMarginExplanation";
import { CwvRuledScales } from "@/components/CwvRuledScales";
import { ExecutiveSummaryPanel } from "@/components/ExecutiveSummaryPanel";
import { MlPredictionPlaceholder } from "@/components/MlPredictionPlaceholder";
import { PageField } from "@/components/PageField";
import { SiteCore } from "@/components/SiteCore";
import {
  EvidenceBlock,
  LedgerTable,
  MarginNote,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import {
  LedgerDrawer,
  LedgerTabs,
  LedgerToast,
} from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  LedgerButton,
  NotMeasuredBadge,
  PartialState,
  SampleBanner,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type {
  AuditRecord,
  PersistedPerformanceMetricRow,
} from "@/features/crawler/jobs";
import type { WorkspaceCategoryDelta } from "@/features/workspace/loader";
import type { V2FlagStates } from "@/flags";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { pagePathToSlug } from "@/lib/page-slug";
import {
  SITE_CORE_LAYERS,
  type CategoryScore,
  type Finding,
  type InspectionRunSummary,
} from "@/types/inspection";

interface CategoryOverviewRow extends CategoryScore {
  delta: number | null;
  previousScore: number | null;
}

function formatDuration(startedAt: string | null, completedAt: string | null): string {
  if (!startedAt || !completedAt) return "Not measured";
  const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "Not measured";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function buildHealthVerdict(overallScore: number | null, topCount: number): string {
  if (overallScore === null) {
    return "Partial check recorded — review measured areas and checks below.";
  }
  if (overallScore >= 85) {
    return topCount > 0
      ? "Looking strong — finish the top priority fixes below to keep pages fast and clear."
      : "Looking strong — all priority categories are in good health.";
  }
  if (overallScore >= 65) {
    return "Good foundation — tackling your top priority fixes below will lift speed, search reach, and clarity.";
  }
  return "Needs attention — start with Fix #1 below for the highest visitor and search impact.";
}

function formatEffortLabel(effort: string): string {
  if (effort === "small") return "Quick fix";
  if (effort === "medium") return "Medium fix";
  if (effort === "large") return "Larger fix";
  return `${effort} effort`;
}

export function OverviewWorkspaceClient({
  run,
  audit,
  previousAudit,
  categoryDeltas,
  performanceMetrics,
  isSample,
  v2Flags = {
    scheduledAudits: true,
    githubIssues: true,
    siteStructureMap: true,
    aiReadiness: true,
  },
  askYourAuditEnabled = true,
}: {
  run: InspectionRunSummary;
  audit: AuditRecord | null;
  previousAudit: AuditRecord | null;
  categoryDeltas: Record<string, WorkspaceCategoryDelta>;
  performanceMetrics: PersistedPerformanceMetricRow[];
  isSample: boolean;
  v2Flags?: V2FlagStates;
  askYourAuditEnabled?: boolean;
}) {
  const router = useRouter();
  const { viewMode, setViewMode } = useWorkspaceView();
  const [selectedRuleId, setSelectedRuleId] = useState<string>(
    run.findings[0]?.ruleId ?? ""
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [activeDetailTab, setActiveDetailTab] = useState("pages");
  const [rerunning, setRerunning] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const auditQuery = audit ? `?auditId=${encodeURIComponent(audit.id)}` : "";

  const categoryRows: CategoryOverviewRow[] = useMemo(() => {
    return run.categories.map((cat) => {
      const deltaInfo = categoryDeltas[cat.category];
      return {
        ...cat,
        previousScore: deltaInfo?.previousScore ?? null,
        delta: deltaInfo?.delta ?? null,
      };
    });
  }, [categoryDeltas, run.categories]);

  const topFiveTasks = useMemo(() => {
    const grouped = audit?.scoring_breakdown?.fixFirst;
    if (grouped && grouped.length > 0) {
      return grouped.slice(0, 5).map((task) => ({
        rank: task.rank,
        ruleId: task.ruleId,
        title: task.title,
        category: task.category,
        severity: task.severity === "info" ? ("low" as const) : task.severity,
        effort: task.effort,
        affectedCount: task.affectedCount,
        expectedEffect: task.expectedEffect,
      }));
    }

    const byRule = new Map<string, Finding[]>();
    for (const f of run.findings) {
      if (f.category === "security") continue;
      const list = byRule.get(f.ruleId) ?? [];
      list.push(f);
      byRule.set(f.ruleId, list);
    }

    return Array.from(byRule.entries())
      .slice(0, 5)
      .map(([ruleId, list], idx) => ({
        rank: idx + 1,
        ruleId,
        title: list[0].evidence.slice(0, 88),
        category: list[0].category,
        severity: list[0].severity === "info" ? ("low" as const) : list[0].severity,
        effort: list[0].effort,
        affectedCount: new Set(list.map((i) => i.pageUrl)).size,
        expectedEffect: list[0].whyItMatters,
      }));
  }, [audit?.scoring_breakdown?.fixFirst, run.findings]);

  const filteredMarginFindings = useMemo(() => {
    if (!selectedPath) return run.findings;
    return run.findings.filter((f) => {
      try {
        return new URL(f.pageUrl).pathname === selectedPath;
      } catch {
        return f.pageUrl.includes(selectedPath);
      }
    });
  }, [run.findings, selectedPath]);

  const activeFinding =
    filteredMarginFindings.find((f) => f.ruleId === selectedRuleId) ??
    filteredMarginFindings[0] ??
    run.findings[0] ??
    null;

  const measuredCount = run.categories.filter((c) => c.status === "measured").length;
  const openCount = run.findings.filter((f) => (f.status ?? "open") === "open").length;
  const fixedCount = run.findings.filter((f) => f.status === "fixed").length;

  async function handleRerun() {
    if (!audit || rerunning) return;
    setRerunning(true);
    try {
      const res = await fetch(`/api/audits/${audit.id}/rerun`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setToast(data.happened ?? "Could not enqueue audit re-run.");
        return;
      }
      router.push(data.nextUrl ?? `/audit/${data.auditId}`);
    } catch {
      setToast("Network error while scheduling audit re-run.");
    } finally {
      setRerunning(false);
    }
  }

  const CATEGORY_COLUMNS: LedgerColumn<CategoryOverviewRow>[] = [
    {
      key: "layer",
      header: viewMode === "simple" ? "Area" : "Layer",
      render: (row) => {
        const spec = SITE_CORE_LAYERS.find((s) => s.category === row.category);
        return (
          <div className="space-y-0.5">
            {viewMode === "developer" && (
              <span className="font-mono-ledger text-xs text-[var(--ink-muted)] mr-2">
                {spec?.code}
              </span>
            )}
            <span className="font-medium">{row.label}</span>
          </div>
        );
      },
    },
    ...(viewMode === "developer"
      ? [
          {
            key: "weight",
            header: "Wt",
            align: "right" as const,
            render: (row: CategoryOverviewRow) => (
              <span className="font-mono-ledger text-xs tabular-nums">
                {row.weight}%
              </span>
            ),
          },
        ]
      : []),
    {
      key: "score",
      header: "Score",
      align: "right",
      render: (row) =>
        row.status === "measured" && row.score !== null ? (
          <span className="ledger-numeral text-sm font-semibold tabular-nums">
            {row.score}/100
          </span>
        ) : (
          <NotMeasuredBadge />
        ),
    },
    {
      key: "delta",
      header: "vs Previous",
      align: "right",
      render: (row) => {
        if (!previousAudit && !isSample) {
          return (
            <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
              BASELINE
            </span>
          );
        }
        if (row.delta === null) {
          return (
            <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
              —
            </span>
          );
        }
        const sign = row.delta > 0 ? `+${row.delta}` : `${row.delta}`;
        return (
          <span
            className={`font-mono-ledger text-xs font-semibold tabular-nums ${
              row.delta > 0
                ? "text-[var(--ink)]"
                : row.delta < 0
                  ? "text-[var(--signal)]"
                  : "text-[var(--ink-muted)]"
            }`}
          >
            {sign}
          </span>
        );
      },
    },
    {
      key: "findings",
      header: viewMode === "simple" ? "Issues Found" : "Counts",
      render: (row) => {
        if (viewMode === "simple") {
          const urgent = row.findingCounts.critical + row.findingCounts.high;
          const total = urgent + row.findingCounts.medium + row.findingCounts.low;
          return (
            <span className="font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
              {total === 0
                ? "All clear"
                : urgent > 0
                  ? `${urgent} priority · ${total} total`
                  : `${total} to review`}
            </span>
          );
        }
        return (
          <span className="font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
            C {row.findingCounts.critical} · H {row.findingCounts.high} · M{" "}
            {row.findingCounts.medium}
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-8">
      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${run.targetUrl} · ${run.pages.length} sample pages · ${run.findings.length} sample findings`}
        />
      )}

      {/* Header + Actions */}
      <section
        aria-labelledby="overview-heading"
        className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
      >
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            03 // INSPECTION OVERVIEW WORKSPACE{" "}
            {audit ? `· RUN ${audit.id.slice(0, 8).toUpperCase()}` : "· SAMPLE"}
          </p>
          <h1
            id="overview-heading"
            className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight break-all"
          >
            {run.targetUrl}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
            {viewMode === "simple"
              ? "Plain-English summary highlighting your site health score, top five fixes to tackle first, and page coverage."
              : "Weighted composite inspection across SEO (25%), Performance (25%), Accessibility (20%), Links (10%), Images (10%), and Content (10%)."}
          </p>
          <button
            type="button"
            onClick={() => setViewMode(viewMode === "simple" ? "developer" : "simple")}
            className="mt-2 font-mono-ledger text-[11px] underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
          >
            {viewMode === "simple"
              ? "Simple View active — show technical weights, selectors & code"
              : "Dev View active — switch to Simple View (plain English)"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {audit && (
            <LedgerButton variant="primary" disabled={rerunning} onClick={handleRerun}>
              {rerunning ? "Queueing Re-run..." : "Re-run Audit"}
            </LedgerButton>
          )}
          <Link
            href={`/issues${auditQuery}`}
            className={
              audit
                ? "ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
                : "ledger-btn min-h-[44px] inline-flex items-center border border-[var(--signal)] bg-[var(--signal)] text-[var(--signal-ink)] px-4 py-2 font-mono-ledger text-xs font-semibold uppercase tracking-wider hover:opacity-90"
            }
          >
            {viewMode === "simple"
              ? `Fix List (${openCount})`
              : `Open Issue Explorer (${openCount})`}
          </Link>
          {askYourAuditEnabled && (
            <Link
              href={`/ask${auditQuery}`}
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              {viewMode === "simple" ? "Ask AI" : "Ask Your Audit"}
            </Link>
          )}
          <button
            type="button"
            onClick={() => setMoreActionsOpen((prev) => !prev)}
            aria-expanded={moreActionsOpen}
            className="ledger-btn border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:border-[var(--ink)] hover:bg-[var(--paper-elevated)] cursor-pointer"
          >
            More views {moreActionsOpen ? "▴" : "▾"}
          </button>
        </div>
      </section>

      {moreActionsOpen && (
        <nav
          aria-label="Additional report views"
          className="border bg-[var(--paper-elevated)] px-4 py-3 rounded-[2px] flex flex-wrap items-center gap-2"
        >
          <Link
            href={`/reports${auditQuery}`}
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)]"
          >
            PDF &amp; Share Report
          </Link>
          {v2Flags.siteStructureMap && (
            <Link
              href={`/structure${auditQuery}`}
              className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)]"
            >
              Site Structure Map
            </Link>
          )}
          {v2Flags.aiReadiness && (
            <Link
              href={`/ai-readiness${auditQuery}`}
              className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)]"
            >
              AI Search Readiness
            </Link>
          )}
          <Link
            href="/history"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)]"
          >
            History
          </Link>
          <Link
            href="/compare"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)]"
          >
            Compare
          </Link>
        </nav>
      )}

      {/* Calm Human Verdict Card */}
      <div className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] px-4 py-3 rounded-[2px] flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-[var(--ink)]">
          {buildHealthVerdict(run.overallScore, topFiveTasks.length)}
        </p>
        <span className="font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
          {openCount} open · {fixedCount} fixed
        </span>
      </div>

      {/* Audit Facts Strip */}
      <section
        aria-label="Audit facts and runtime metadata"
        className={`border bg-[var(--paper-elevated)] px-4 py-3 rounded-[2px] grid grid-cols-2 ${
          viewMode === "developer" ? "sm:grid-cols-3 lg:grid-cols-6" : "sm:grid-cols-3"
        } gap-3 font-mono-ledger text-xs tabular-nums`}
      >
        <div>
          <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
            {viewMode === "simple" ? "Pages Checked" : "Pages Crawled"}
          </span>
          <span className="font-semibold">
            {audit?.pages_crawled ?? run.pages.length} / {audit?.max_pages ?? 50}
          </span>
        </div>
        <div>
          <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
            {viewMode === "simple" ? "Check Time" : "Crawl Duration"}
          </span>
          <span className="font-semibold">
            {formatDuration(run.startedAt, run.completedAt)}
          </span>
        </div>
        {viewMode === "developer" && (
          <>
            <div>
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Depth Limit
              </span>
              <span className="font-semibold">Depth {audit?.max_depth ?? 5}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Scoring Engine
              </span>
              <span className="font-semibold">
                {audit?.scoring_version ?? "ledger-v1.1.0"}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Lighthouse
              </span>
              <span className="font-semibold">
                {audit?.lighthouse_version ?? "psi-v5"}
              </span>
            </div>
          </>
        )}
        <div>
          <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
            {viewMode === "simple" ? "Fix Progress" : "Resolution"}
          </span>
          <span className="font-semibold">
            {openCount} open · {fixedCount} fixed
          </span>
        </div>
      </section>

      {measuredCount < run.categories.length && (
        <PartialState
          measuredCount={measuredCount}
          totalCount={run.categories.length}
          detail="Some inspection telemetry was unavailable during this run; measured layers were proportionally reweighted rather than coerced."
        />
      )}

      {/* Central Working Sheet (8 cols) + Right Margin Notes (4 cols on desktop, Drawer on mobile) */}
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-10 min-w-0">
          <SiteCore
            overallScore={run.overallScore}
            overallStatus={run.overallStatus}
            categories={run.categories}
            title={`Site Core // ${run.targetUrl}`}
          />

          <section aria-labelledby="layer-weights-heading" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="layer-weights-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                SIX CATEGORY LEDGER LINES{" "}
                {previousAudit
                  ? `(DELTA VS ${previousAudit.id.slice(0, 8).toUpperCase()})`
                  : "(25 / 25 / 20 / 10 / 10 / 10)"}
              </h2>
              {audit && (
                <Link
                  href={`/audit/${audit.id}`}
                  className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                >
                  Full Scoring Formula &amp; Logs →
                </Link>
              )}
            </div>

            <LedgerTable
              caption="Six weighted inspection categories with change since previous audit"
              columns={CATEGORY_COLUMNS}
              rows={categoryRows}
              rowKey={(row) => row.category}
            />
          </section>

          {/* Fix First Top 5 */}
          <section aria-labelledby="fix-first-top5-heading" className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2
                id="fix-first-top5-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                FIX FIRST // TOP {topFiveTasks.length} PRIORITY ACTIONS
              </h2>
              <Link
                href={`/issues${auditQuery}`}
                className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
              >
                Explore all findings →
              </Link>
            </div>

            <div className="border bg-[var(--paper)] rounded-[2px] divide-y">
              {topFiveTasks.map((task) => (
                <div
                  key={task.ruleId}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-ledger text-xs font-semibold border border-[var(--ink)] px-1.5 py-0.5 rounded-[2px] tabular-nums">
                        #{task.rank}
                      </span>
                      {viewMode === "developer" && (
                        <span className="font-mono-ledger text-xs font-semibold">
                          {task.ruleId}
                        </span>
                      )}
                      <SeverityMark severity={task.severity} />
                      <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)] uppercase">
                        {task.affectedCount}{" "}
                        {task.affectedCount === 1 ? "page" : "pages"} ·{" "}
                        {viewMode === "simple"
                          ? formatEffortLabel(task.effort)
                          : task.effort}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[var(--ink)]">
                      {task.title}
                    </p>
                    {viewMode === "simple" && task.expectedEffect && (
                      <p className="text-xs text-[var(--ink-muted)]">
                        {task.expectedEffect}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRuleId(task.ruleId);
                        if (window.innerWidth < 1024) setMobileDrawerOpen(true);
                      }}
                      className="ledger-btn border px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] hover:bg-[var(--paper-elevated)] cursor-pointer"
                    >
                      {viewMode === "simple" ? "How to fix" : "Margin Note"}
                    </button>
                    <Link
                      href={`/issues/${encodeURIComponent(task.ruleId)}${auditQuery}`}
                      className="ledger-btn border border-[var(--ink)] bg-[var(--paper-elevated)] px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] hover:bg-[var(--ink)] hover:text-[var(--paper)]"
                    >
                      Detail
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <LedgerTabs
            ariaLabel="Deep-dive inspection sections"
            activeId={activeDetailTab}
            onChange={setActiveDetailTab}
            tabs={[
              {
                id: "pages",
                label: `Pages Checked (${run.pages.length})`,
                content: (
                  <PageField
                    pages={run.pages}
                    selectedPath={selectedPath}
                    onSelectPath={(path) => {
                      setSelectedPath((prev) => (prev === path ? null : path));
                    }}
                  />
                ),
              },
              {
                id: "speed",
                label:
                  performanceMetrics.length > 0
                    ? `Speed & Vitals (${performanceMetrics.length})`
                    : "Speed & Vitals",
                content:
                  performanceMetrics.length > 0 ? (
                    <CwvRuledScales metrics={performanceMetrics} />
                  ) : (
                    <EmptyState
                      title="No speed metrics captured on this check"
                      description="Run a live check with PageSpeed Insights enabled to see mobile and desktop Core Web Vitals here."
                    />
                  ),
              },
              {
                id: "briefing",
                label: "Executive Brief",
                content: (
                  <ExecutiveSummaryPanel
                    auditId={audit?.id}
                    isPersisted={Boolean(audit && !isSample)}
                  />
                ),
              },
            ]}
          />

          <MlPredictionPlaceholder
            modelKey="content_clusterer"
            compact
            baselineNote={
              run.pages.length < 25
                ? `${run.pages.length}/25 crawled pages on this site (min 25 required for structural clustering).`
                : "TF-IDF lexical similarity baseline active on /structure."
            }
          />
        </div>

        {/* Right Margin Notes Column (Desktop) */}
        <aside
          aria-label="Working report margin notes"
          className="hidden lg:block lg:col-span-4 space-y-4 lg:sticky lg:top-20"
        >
          {selectedPath && (
            <div className="border bg-[var(--paper-elevated)] p-3 rounded-[2px] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                  ROUTE FOCUS
                </p>
                <p className="font-mono-ledger text-xs font-semibold truncate">
                  {selectedPath}
                </p>
              </div>
              <Link
                href={`/pages/${pagePathToSlug(selectedPath)}${auditQuery}`}
                className="ledger-btn border border-[var(--ink)] px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] bg-[var(--paper)] hover:bg-[var(--ink)] hover:text-[var(--paper)] shrink-0"
              >
                Open Page Sheet
              </Link>
            </div>
          )}

          {activeFinding && (
            <>
              {viewMode === "developer" && (
                <EvidenceBlock
                  pageUrl={activeFinding.pageUrl}
                  selector={activeFinding.selector}
                  snippet={activeFinding.snippet}
                  evidence={activeFinding.evidence}
                />
              )}
              <MarginNote
                label={
                  viewMode === "simple"
                    ? "PLAIN-ENGLISH GUIDANCE"
                    : `MARGIN NOTE // ${activeFinding.ruleId}`
                }
                title={
                  viewMode === "simple"
                    ? `${activeFinding.category.toUpperCase()} · ${activeFinding.effort} effort`
                    : `${activeFinding.category.toUpperCase()} · ${activeFinding.effort.toUpperCase()} EFFORT`
                }
                whyItMatters={activeFinding.whyItMatters}
                howToFix={activeFinding.howToFix}
                codePatch={
                  viewMode === "developer" ? activeFinding.codePatch : undefined
                }
                critical={activeFinding.severity === "critical"}
              />
              <AiMarginExplanation
                key={activeFinding.id ?? activeFinding.ruleId}
                findingId={activeFinding.id}
                ruleId={activeFinding.ruleId}
                category={activeFinding.category}
                isPersisted={Boolean(
                  audit &&
                  !isSample &&
                  activeFinding.id &&
                  !activeFinding.id.startsWith("sample-")
                )}
              />
              <Link
                href={`/issues/${encodeURIComponent(activeFinding.ruleId)}${auditQuery}`}
                className="ledger-btn w-full justify-center border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)] inline-flex items-center"
              >
                Open Finding Detail, Status &amp; Comments →
              </Link>
            </>
          )}
        </aside>
      </div>

      {/* Mobile Bottom Drawer for Margin Notes */}
      <LedgerDrawer
        open={mobileDrawerOpen}
        title={
          activeFinding
            ? `Margin Note — ${activeFinding.ruleId}`
            : "Overview Margin Note"
        }
        onClose={() => setMobileDrawerOpen(false)}
      >
        {activeFinding && (
          <div className="space-y-4">
            {viewMode === "developer" && (
              <EvidenceBlock
                pageUrl={activeFinding.pageUrl}
                selector={activeFinding.selector}
                snippet={activeFinding.snippet}
                evidence={activeFinding.evidence}
              />
            )}
            <MarginNote
              title={activeFinding.ruleId}
              whyItMatters={activeFinding.whyItMatters}
              howToFix={activeFinding.howToFix}
              codePatch={viewMode === "developer" ? activeFinding.codePatch : undefined}
              critical={activeFinding.severity === "critical"}
            />
            <AiMarginExplanation
              key={`mobile-${activeFinding.id ?? activeFinding.ruleId}`}
              findingId={activeFinding.id}
              ruleId={activeFinding.ruleId}
              category={activeFinding.category}
              isPersisted={Boolean(
                audit &&
                !isSample &&
                activeFinding.id &&
                !activeFinding.id.startsWith("sample-")
              )}
            />
          </div>
        )}
      </LedgerDrawer>

      <LedgerToast
        open={Boolean(toast)}
        message={toast ?? ""}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
