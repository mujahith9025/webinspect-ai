"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AUTOMATED_A11Y_MANUAL_CHECKLIST } from "@/analyzers/registry";
import { CwvRuledScales } from "@/components/CwvRuledScales";
import { PageField } from "@/components/PageField";
import { ScoringBreakdownLedgerView } from "@/components/ScoringBreakdownLedger";
import { SiteCore } from "@/components/SiteCore";
import {
  EvidenceBlock,
  LedgerTable,
  MarginNote,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import {
  EmptyState,
  ErrorState,
  LedgerButton,
  NotMeasuredBadge,
  PartialState,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import type {
  AuditRecord,
  PersistedFindingRow,
  PersistedPageRow,
  PersistedPerformanceMetricRow,
  PersistedScoreRow,
} from "@/features/crawler/jobs";
import type {
  AuditJobRow,
  AuditLogRecord,
  AuditStatus,
  FrontierEntry,
} from "@/features/crawler/types";
import { LEDGER_STATE_COPY, type ErrorCode } from "@/lib/microcopy";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  SITE_CORE_LAYERS,
  type CategoryScore,
  type CrawledPageSummary,
} from "@/types/inspection";

interface LiveAuditStreamClientProps {
  initialAudit: AuditRecord;
  initialJob: AuditJobRow | null;
  initialPages: PersistedPageRow[];
  initialLogs: AuditLogRecord[];
  initialFindings?: PersistedFindingRow[];
  initialScores?: PersistedScoreRow[];
  initialPerformanceMetrics?: PersistedPerformanceMetricRow[];
}

const ACTIVE_STATUSES = new Set<AuditStatus>([
  "queued",
  "crawling",
  "analyzing",
  "scoring",
]);

function mapPersistedPageToFieldSummary(page: PersistedPageRow): CrawledPageSummary {
  return {
    url: page.url,
    path: page.path || "/",
    httpStatus: page.http_status,
    status: page.crawl_status,
    findingCount: 0,
    criticalCount: page.crawl_status === "critical" ? 1 : 0,
    measuredAt: page.measured_at,
  };
}

function mapQueueEntryToFieldSummary(entry: FrontierEntry): CrawledPageSummary {
  let path = "/";
  try {
    const parsed = new URL(entry.url);
    path = `${parsed.pathname || "/"}${parsed.search}`;
  } catch {
    path = entry.url;
  }

  return {
    url: entry.url,
    path,
    httpStatus: null,
    status: "queued",
    findingCount: 0,
    criticalCount: 0,
    measuredAt: null,
  };
}

function mapAuditErrorCode(code: string | null): ErrorCode {
  switch (code) {
    case "TARGET_BLOCKED_SSRF":
    case "DISALLOWED_PORT":
    case "CREDENTIALS_NOT_ALLOWED":
      return "TARGET_BLOCKED_SSRF";
    case "UNSUPPORTED_SCHEME":
      return "UNSUPPORTED_SCHEME";
    case "INVALID_URL_SYNTAX":
      return "INVALID_URL_SYNTAX";
    case "CRAWL_DISALLOWED":
      return "CRAWL_DISALLOWED";
    default:
      return "TARGET_UNREACHABLE";
  }
}

function formatLogTime(iso?: string): string {
  if (!iso) return "--:--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toISOString().slice(11, 19);
}

const LOG_COLUMNS: LedgerColumn<AuditLogRecord>[] = [
  {
    key: "time",
    header: "UTC",
    render: (row) => (
      <span className="font-mono-ledger text-xs tabular-nums text-[var(--ink-muted)]">
        {formatLogTime(row.created_at)}
      </span>
    ),
  },
  {
    key: "stage",
    header: "Stage",
    render: (row) => (
      <span className="font-mono-ledger text-xs uppercase font-medium">
        {row.stage}
      </span>
    ),
  },
  {
    key: "level",
    header: "Level",
    render: (row) => (
      <span
        className={`font-mono-ledger text-xs uppercase ${
          row.level === "error"
            ? "text-[var(--signal)] font-semibold"
            : row.level === "warn"
              ? "text-[var(--ink)] font-medium"
              : "text-[var(--ink-muted)]"
        }`}
      >
        {row.level}
      </span>
    ),
  },
  {
    key: "message",
    header: "Activity Event",
    render: (row) => (
      <div className="space-y-0.5">
        <p className="font-mono-ledger text-xs text-[var(--ink)]">{row.message}</p>
        {row.url && (
          <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)] break-all">
            {row.url}
          </p>
        )}
      </div>
    ),
  },
];

interface LiveProgressStep {
  stepNumber: string;
  label: string;
  state: "done" | "active" | "waiting" | "stopped";
  detail: string;
}

function buildLiveProgressSteps(params: {
  status: AuditStatus;
  crawledCount: number;
  discoveredTotal: number;
  findingsCount: number;
  priorityCount: number;
}): LiveProgressStep[] {
  const { status, crawledCount, discoveredTotal, findingsCount, priorityCount } =
    params;
  const isTerminalDone = status === "done" || status === "partial";
  const isStopped = status === "failed" || status === "cancelled";

  const step1State: LiveProgressStep["state"] = isStopped
    ? "stopped"
    : status === "analyzing" || status === "scoring" || isTerminalDone
      ? "done"
      : "active";

  const step2State: LiveProgressStep["state"] = isStopped
    ? crawledCount > 0
      ? "stopped"
      : "waiting"
    : status === "scoring" || isTerminalDone
      ? "done"
      : status === "analyzing" || (status === "crawling" && crawledCount > 0)
        ? "active"
        : "waiting";

  const step3State: LiveProgressStep["state"] = isTerminalDone
    ? "done"
    : isStopped
      ? "stopped"
      : status === "scoring"
        ? "active"
        : "waiting";

  return [
    {
      stepNumber: "1",
      label: "Finding your pages",
      state: step1State,
      detail: `${crawledCount} of ${Math.max(discoveredTotal, crawledCount)} page(s) visited`,
    },
    {
      stepNumber: "2",
      label: "Checking quality & speed",
      state: step2State,
      detail:
        findingsCount > 0
          ? `${priorityCount} priority fix(es) spotted (${findingsCount} total checks)`
          : "Inspecting SEO, links, images & accessibility",
    },
    {
      stepNumber: "3",
      label: "Building your fix plan",
      state: step3State,
      detail: isTerminalDone
        ? "Ready — open Summary & Fix Plan"
        : "Preparing plain-English fix steps",
    },
  ];
}

export function LiveAuditStreamClient({
  initialAudit,
  initialJob,
  initialPages,
  initialLogs,
  initialFindings = [],
  initialScores = [],
  initialPerformanceMetrics = [],
}: LiveAuditStreamClientProps) {
  const { viewMode } = useWorkspaceView();
  const [audit, setAudit] = useState<AuditRecord>(initialAudit);
  const [job, setJob] = useState<AuditJobRow | null>(initialJob);
  const [pages, setPages] = useState<PersistedPageRow[]>(initialPages);
  const [logs, setLogs] = useState<AuditLogRecord[]>(initialLogs);
  const [findings, setFindings] = useState<PersistedFindingRow[]>(initialFindings);
  const [scores, setScores] = useState<PersistedScoreRow[]>(initialScores);
  const [performanceMetrics, setPerformanceMetrics] = useState<
    PersistedPerformanceMetricRow[]
  >(initialPerformanceMetrics);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    initialFindings[0]?.id ?? null
  );
  const [expandedCategory, setExpandedCategory] = useState<string | null>("seo");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] = useState<
    "connecting" | "subscribed" | "fallback"
  >(() => (createSupabaseBrowserClient() ? "connecting" : "fallback"));
  const [actionBusy, setActionBusy] = useState<"cancel" | "retry" | "step" | null>(
    null
  );
  const [logsCollapsed, setLogsCollapsed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const stepInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const isActive = ACTIVE_STATUSES.has(audit.status);

  const refreshSnapshot = useCallback(async () => {
    try {
      const response = await fetch(`/api/audits/${audit.id}`, {
        cache: "no-store",
      });
      if (!response.ok || !mountedRef.current) return;
      const data = await response.json();
      if (!mountedRef.current) return;
      if (data.audit) setAudit(data.audit as AuditRecord);
      if ("job" in data) setJob((data.job as AuditJobRow | null) ?? null);
      if (Array.isArray(data.pages)) setPages(data.pages as PersistedPageRow[]);
      if (Array.isArray(data.logs)) setLogs(data.logs as AuditLogRecord[]);
      if (Array.isArray(data.findings))
        setFindings(data.findings as PersistedFindingRow[]);
      if (Array.isArray(data.scores)) setScores(data.scores as PersistedScoreRow[]);
      if (Array.isArray(data.performanceMetrics)) {
        setPerformanceMetrics(
          data.performanceMetrics as PersistedPerformanceMetricRow[]
        );
      }
    } catch {
      // Transient fetch retry happens on next tick or Realtime push.
    }
  }, [audit.id]);

  const upsertPageInState = useCallback((incoming: PersistedPageRow) => {
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === incoming.id || p.url === incoming.url);
      if (idx === -1) {
        return [...prev, incoming];
      }
      const next = [...prev];
      next[idx] = incoming;
      return next;
    });
  }, []);

  const appendLogInState = useCallback((incoming: AuditLogRecord) => {
    setLogs((prev) => {
      if (incoming.id && prev.some((item) => item.id === incoming.id)) {
        return prev;
      }
      const merged = [...prev, incoming];
      return merged.slice(-200);
    });
  }, []);

  const mergeFindingsInState = useCallback((incoming: PersistedFindingRow[]) => {
    if (incoming.length === 0) return;
    setFindings((prev) => {
      const byKey = new Map<string, PersistedFindingRow>();
      for (const row of prev) {
        byKey.set(row.id, row);
      }
      for (const row of incoming) {
        byKey.set(row.id, row);
      }
      return Array.from(byKey.values());
    });
  }, []);

  const mergeScoresInState = useCallback((incoming: PersistedScoreRow[]) => {
    if (incoming.length === 0) return;
    setScores((prev) => {
      const byCat = new Map<string, PersistedScoreRow>();
      for (const row of prev) {
        byCat.set(row.category, row);
      }
      for (const row of incoming) {
        byCat.set(row.category, row);
      }
      return Array.from(byCat.values());
    });
  }, []);

  // Subscribe to Supabase Realtime (RLS postgres_changes + broadcast channel for guest & auth live updates)
  useEffect(() => {
    mountedRef.current = true;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      return () => {
        mountedRef.current = false;
      };
    }

    const channel = supabase
      .channel(`audit:${audit.id}`)
      .on("broadcast", { event: "audit_update" }, ({ payload }) => {
        if (!mountedRef.current || !payload) return;
        setAudit(payload as AuditRecord);
      })
      .on("broadcast", { event: "page_update" }, ({ payload }) => {
        if (!mountedRef.current || !payload) return;
        upsertPageInState(payload as PersistedPageRow);
      })
      .on("broadcast", { event: "audit_log" }, ({ payload }) => {
        if (!mountedRef.current || !payload) return;
        appendLogInState(payload as AuditLogRecord);
      })
      .on("broadcast", { event: "findings_batch" }, ({ payload }) => {
        if (!mountedRef.current || !Array.isArray(payload)) return;
        mergeFindingsInState(payload as PersistedFindingRow[]);
      })
      .on("broadcast", { event: "analyzer_progress" }, ({ payload }) => {
        if (!mountedRef.current || !Array.isArray(payload)) return;
        mergeScoresInState(payload as PersistedScoreRow[]);
      })
      .on("broadcast", { event: "performance_metrics" }, ({ payload }) => {
        if (!mountedRef.current || !Array.isArray(payload)) return;
        setPerformanceMetrics(payload as PersistedPerformanceMetricRow[]);
      })
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "audits",
          filter: `id=eq.${audit.id}`,
        },
        (payload) => {
          if (!mountedRef.current || !payload.new) return;
          setAudit(payload.new as AuditRecord);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "pages",
          filter: `audit_id=eq.${audit.id}`,
        },
        (payload) => {
          if (!mountedRef.current || !payload.new) return;
          upsertPageInState(payload.new as PersistedPageRow);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "audit_logs",
          filter: `audit_id=eq.${audit.id}`,
        },
        (payload) => {
          if (!mountedRef.current || !payload.new) return;
          appendLogInState(payload.new as AuditLogRecord);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "findings",
          filter: `audit_id=eq.${audit.id}`,
        },
        (payload) => {
          if (!mountedRef.current || !payload.new) return;
          mergeFindingsInState([payload.new as PersistedFindingRow]);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "scores",
          filter: `audit_id=eq.${audit.id}`,
        },
        (payload) => {
          if (!mountedRef.current || !payload.new) return;
          mergeScoresInState([payload.new as PersistedScoreRow]);
        }
      )
      .subscribe((status) => {
        if (!mountedRef.current) return;
        if (status === "SUBSCRIBED") {
          setRealtimeState("subscribed");
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setRealtimeState("fallback");
        }
      });

    return () => {
      mountedRef.current = false;
      void supabase.removeChannel(channel);
    };
  }, [
    audit.id,
    appendLogInState,
    mergeFindingsInState,
    mergeScoresInState,
    upsertPageInState,
  ]);

  // Pump crawler batch steps cleanly while audit is active
  const runBatchStep = useCallback(async () => {
    if (stepInFlightRef.current || !mountedRef.current) return;
    stepInFlightRef.current = true;
    try {
      const response = await fetch(`/api/audits/${audit.id}/step`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchSize: 4 }),
      });
      if (!response.ok) {
        const errPayload = await response.json().catch(() => null);
        if (mountedRef.current && errPayload?.happened) {
          setActionError(errPayload.happened as string);
        }
      }
      await refreshSnapshot();
    } finally {
      stepInFlightRef.current = false;
    }
  }, [audit.id, refreshSnapshot]);

  useEffect(() => {
    if (!isActive) return;

    let cancelled = false;
    async function tick() {
      if (cancelled) return;
      await runBatchStep();
      if (!cancelled) {
        timer = setTimeout(tick, 750);
      }
    }

    let timer: ReturnType<typeof setTimeout> | null = setTimeout(tick, 300);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [isActive, runBatchStep]);

  async function handleCancel() {
    setActionBusy("cancel");
    setActionError(null);
    try {
      const response = await fetch(`/api/audits/${audit.id}/cancel`, {
        method: "POST",
      });
      const payload = await response.json();
      if (!response.ok) {
        setActionError(payload?.happened ?? "Could not cancel audit.");
        return;
      }
      await refreshSnapshot();
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetry() {
    setActionBusy("retry");
    setActionError(null);
    try {
      const response = await fetch(`/api/audits/${audit.id}/retry`, {
        method: "POST",
      });
      const payload = await response.json();
      if (!response.ok) {
        setActionError(payload?.happened ?? "Could not retry audit.");
        return;
      }
      await refreshSnapshot();
    } finally {
      setActionBusy(null);
    }
  }

  async function handleManualStep() {
    setActionBusy("step");
    setActionError(null);
    try {
      await runBatchStep();
    } finally {
      setActionBusy(null);
    }
  }

  const fieldPages: CrawledPageSummary[] = useMemo(() => {
    const findingStatsByUrl = new Map<string, { total: number; critical: number }>();
    for (const f of findings) {
      if (!f.is_scored) continue;
      const cur = findingStatsByUrl.get(f.page_url) ?? { total: 0, critical: 0 };
      cur.total += 1;
      if (f.severity === "critical") cur.critical += 1;
      findingStatsByUrl.set(f.page_url, cur);
    }

    const crawledMap = new Map<string, CrawledPageSummary>();
    for (const row of pages) {
      const summary = mapPersistedPageToFieldSummary(row);
      const countsForUrl = findingStatsByUrl.get(row.url);
      crawledMap.set(row.url, {
        ...summary,
        findingCount: countsForUrl?.total ?? 0,
        criticalCount: countsForUrl?.critical ?? summary.criticalCount,
      });
    }

    const queue = job?.checkpoint?.queue ?? [];
    for (const entry of queue) {
      if (!crawledMap.has(entry.url)) {
        crawledMap.set(entry.url, mapQueueEntryToFieldSummary(entry));
      }
    }

    if (crawledMap.size === 0) {
      return [
        {
          url: audit.target_url,
          path: "/",
          httpStatus: null,
          status: isActive ? "crawling" : "not_measured",
          findingCount: 0,
          criticalCount: 0,
          measuredAt: null,
        },
      ];
    }

    return Array.from(crawledMap.values());
  }, [audit.target_url, findings, isActive, job?.checkpoint?.queue, pages]);

  const queueRemaining = job?.checkpoint?.queue?.length ?? 0;
  const discoveredTotal = Math.max(
    audit.pages_discovered,
    pages.length + queueRemaining
  );
  const crawledCount = Math.max(audit.pages_crawled, pages.length);
  const staticCount = pages.filter((p) => p.render_mode === "static").length;
  const browserCount = pages.filter((p) => p.render_mode === "browser").length;

  const selectedPageRow = useMemo(() => {
    if (!selectedPath) return null;
    return pages.find((p) => p.path === selectedPath) ?? null;
  }, [pages, selectedPath]);

  const orderedLogs = useMemo(() => [...logs].reverse(), [logs]);

  const filteredFindings = useMemo(() => {
    if (!selectedPath) return findings;
    return findings.filter((item) => {
      try {
        return new URL(item.page_url).pathname === selectedPath;
      } catch {
        return item.page_url.includes(selectedPath);
      }
    });
  }, [findings, selectedPath]);

  const activeFinding = useMemo(() => {
    return (
      filteredFindings.find((f) => f.id === selectedFindingId) ??
      filteredFindings[0] ??
      findings[0] ??
      null
    );
  }, [filteredFindings, findings, selectedFindingId]);

  const securityFindings = useMemo(
    () => filteredFindings.filter((f) => f.category === "security"),
    [filteredFindings]
  );

  const priorityCount = useMemo(
    () =>
      findings.filter(
        (f) => f.is_scored && (f.severity === "critical" || f.severity === "high")
      ).length,
    [findings]
  );

  const pagesPassingCount = useMemo(() => {
    const pagesWithIssues = new Set(
      findings.filter((f) => f.is_scored).map((f) => f.page_url)
    );
    return pages.filter((p) => !pagesWithIssues.has(p.url)).length;
  }, [findings, pages]);

  const progressSteps = useMemo(
    () =>
      buildLiveProgressSteps({
        status: audit.status,
        crawledCount,
        discoveredTotal,
        findingsCount: findings.length,
        priorityCount,
      }),
    [audit.status, crawledCount, discoveredTotal, findings.length, priorityCount]
  );

  const siteCoreCategories: CategoryScore[] = useMemo(() => {
    return SITE_CORE_LAYERS.map((layer) => {
      const row = scores.find((s) => s.category === layer.category);
      const breakdownCat = audit.scoring_breakdown?.categories.find(
        (c) => c.category === layer.category
      );
      return {
        category: layer.category,
        label: layer.label,
        weight: layer.weight,
        status: row?.status ?? breakdownCat?.status ?? "not_measured",
        score: row?.score ?? breakdownCat?.score ?? null,
        notMeasuredReason:
          row?.not_measured_reason ??
          breakdownCat?.notMeasuredReason ??
          (isActive ? "Evaluation in progress." : undefined),
        findingCounts: {
          critical: row?.critical_count ?? breakdownCat?.criticalCount ?? 0,
          high: row?.high_count ?? breakdownCat?.highCount ?? 0,
          medium: row?.medium_count ?? breakdownCat?.mediumCount ?? 0,
          low: row?.low_count ?? breakdownCat?.lowCount ?? 0,
        },
      };
    });
  }, [audit.scoring_breakdown, isActive, scores]);

  const handleInspectTaskLocation = useCallback(
    (pageUrl: string, ruleId: string) => {
      try {
        setSelectedPath(new URL(pageUrl).pathname);
      } catch {
        setSelectedPath(null);
      }
      const match = findings.find(
        (f) => f.rule_id === ruleId && f.page_url === pageUrl
      );
      if (match) {
        setExpandedCategory(match.category);
        setSelectedFindingId(match.id);
      }
    },
    [findings]
  );

  return (
    <div className="space-y-8">
      {/* Header & Real-Count Stage Line */}
      <section
        aria-labelledby="live-audit-run-heading"
        className="border-b pb-6 space-y-5"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1.5 min-w-0">
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              LIVE CHECK // {audit.id.slice(0, 8).toUpperCase()} ·{" "}
              {realtimeState === "subscribed"
                ? "REALTIME CONNECTED"
                : realtimeState === "connecting"
                  ? "REALTIME CONNECTING"
                  : "SYNC ACTIVE"}
            </p>
            <h1
              id="live-audit-run-heading"
              className="text-2xl sm:text-3xl font-semibold tracking-tight break-all"
            >
              {audit.target_url}
            </h1>
            {viewMode === "simple" && (
              <p className="text-sm text-[var(--ink-muted)] max-w-[65ch]">
                {isActive
                  ? "Checking your pages safely in real time. Results update here automatically — no refresh needed."
                  : audit.status === "done"
                    ? "Check complete. Review your plain-English Summary & Top Fixes or inspect individual pages below."
                    : LEDGER_STATE_COPY.partialRun}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isActive && (
              <>
                <LedgerButton
                  variant="secondary"
                  disabled={actionBusy !== null}
                  onClick={handleManualStep}
                >
                  {actionBusy === "step" ? "Running Batch..." : "Step Batch Now"}
                </LedgerButton>
                <LedgerButton
                  variant="primary"
                  disabled={actionBusy !== null}
                  onClick={handleCancel}
                >
                  {actionBusy === "cancel" ? "Cancelling..." : "Cancel Audit"}
                </LedgerButton>
              </>
            )}

            {(audit.status === "failed" ||
              audit.status === "cancelled" ||
              audit.status === "partial") && (
              <LedgerButton
                variant="primary"
                disabled={actionBusy !== null}
                onClick={handleRetry}
              >
                {actionBusy === "retry" ? "Re-queueing..." : "Retry Audit"}
              </LedgerButton>
            )}

            <Link
              href={`/overview?auditId=${encodeURIComponent(audit.id)}`}
              className={
                audit.status === "done"
                  ? "ledger-btn min-h-[44px] inline-flex items-center border border-[var(--signal)] bg-[var(--signal)] text-[var(--signal-ink)] px-4 py-2 font-mono-ledger text-xs font-semibold uppercase tracking-wider hover:opacity-90"
                  : "ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
              }
            >
              {audit.status === "done" ? "View Summary & Fix Plan →" : "Overview"}
            </Link>
            <Link
              href={`/issues?auditId=${encodeURIComponent(audit.id)}`}
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              {viewMode === "simple" ? "Fix List" : "Explorer"}
            </Link>
            <Link
              href="/audit"
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              New Inspection
            </Link>
          </div>
        </div>

        {/* Calm 3-Step Plain-Language Milestone Tracker (strictly NO fake progress bars) */}
        <ol
          aria-label="Website check progress milestones"
          className="grid grid-cols-1 md:grid-cols-3 gap-3"
        >
          {progressSteps.map((step) => (
            <li
              key={step.stepNumber}
              className={`border p-3.5 rounded-[2px] space-y-1 ${
                step.state === "active"
                  ? "border-[var(--signal)] bg-[var(--paper-elevated)]"
                  : step.state === "done"
                    ? "border-[var(--ink)] bg-[var(--paper)]"
                    : "border-[var(--rule)] bg-[var(--paper)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-mono-ledger text-[11px] uppercase tracking-wider">
                <span className="font-semibold">
                  Step {step.stepNumber} · {step.label}
                </span>
                <span
                  className={
                    step.state === "active"
                      ? "text-[var(--signal)] font-semibold"
                      : step.state === "done"
                        ? "text-[var(--ink)] font-semibold"
                        : "text-[var(--ink-muted)]"
                  }
                >
                  {step.state === "active"
                    ? "IN PROGRESS"
                    : step.state === "done"
                      ? "DONE"
                      : step.state === "stopped"
                        ? "STOPPED"
                        : "NEXT"}
                </span>
              </div>
              <p className="text-xs text-[var(--ink-muted)]">{step.detail}</p>
            </li>
          ))}
        </ol>

        {/* Live Early-Wins & Monospace Real-Count Stage Line */}
        <div
          role="status"
          aria-live="polite"
          className="border border-[var(--ink)] bg-[var(--paper-elevated)] px-4 py-3 rounded-[2px] flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-1">
            <p className="font-mono-ledger text-xs sm:text-sm uppercase tracking-wider tabular-nums">
              STAGE: <strong className="font-semibold">{audit.status}</strong> ·{" "}
              {crawledCount} CRAWLED · {discoveredTotal} DISCOVERED · {queueRemaining}{" "}
              QUEUED · {audit.pages_blocked} BLOCKED
            </p>
            {pages.length > 0 && (
              <p className="text-xs text-[var(--ink-muted)]">
                Early findings: {priorityCount} priority fix(es) found ·{" "}
                {pagesPassingCount} page(s) passing cleanly so far
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
            <span>
              CAP {audit.max_pages}p / DEPTH {audit.max_depth}
            </span>
            {viewMode === "developer" && (
              <>
                <span>·</span>
                <span>STATIC {staticCount}</span>
                <span>·</span>
                <span>SANDBOX {browserCount}</span>
              </>
            )}
            {audit.is_guest && (
              <>
                <span>·</span>
                <NotMeasuredBadge label="GUEST SESSION (10p)" />
              </>
            )}
          </div>
        </div>

        {audit.is_guest && (
          <div className="border bg-[var(--paper)] px-4 py-3 rounded-[2px] flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[var(--ink)]">
              <strong>Save this check to your account:</strong> Free guest checks cap at
              10 pages. Sign in anytime to keep history, track fixes, and unlock 50
              pages per check.
            </p>
            <Link
              href={`/sign-in?next=${encodeURIComponent(`/audit/${audit.id}`)}`}
              className="ledger-btn border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)] shrink-0"
            >
              Save Check &amp; Sign In →
            </Link>
          </div>
        )}

        {actionError && (
          <ErrorState
            notice={{
              code: "SAVE_FAILED",
              happened: actionError,
              nextAction: "Check session access and retry the control action.",
            }}
          />
        )}

        {(audit.blocked_reason || audit.status === "failed") && (
          <ErrorState
            notice={{
              code: mapAuditErrorCode(audit.error_code),
              happened:
                audit.blocked_reason ||
                job?.last_error_message ||
                "The target could not be crawled.",
              nextAction:
                audit.error_code === "TARGET_BLOCKED_SSRF" ||
                audit.error_code === "DISALLOWED_PORT" ||
                audit.error_code === "CREDENTIALS_NOT_ALLOWED"
                  ? "Enter a public http:// or https:// host on port 80/443 without credentials or private network IPs."
                  : audit.error_code === "CRAWL_DISALLOWED"
                    ? "Permit WebInspectAI-Bot in robots.txt or audit a publicly crawlable route, then click Retry Audit."
                    : "Verify the site responds cleanly over HTTP/HTTPS and click Retry Audit.",
            }}
            action={
              <Link
                href="/audit"
                className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
              >
                Inspect Another Target
              </Link>
            }
          />
        )}

        {audit.status === "partial" && (
          <PartialState
            measuredCount={Math.max(0, crawledCount - audit.pages_blocked)}
            totalCount={Math.max(crawledCount, 1)}
            detail={
              audit.pages_blocked > 0
                ? `Partial inspection completed: ${audit.pages_blocked} route(s) were blocked or unreachable while extracted routes remain saved.`
                : "Partial inspection completed: PageSpeed Insights telemetry failed or was unavailable, so remaining categories were proportionally reweighted."
            }
          />
        )}

        {audit.status === "cancelled" && (
          <div
            role="status"
            className="border-l-2 border-[var(--ink-muted)] bg-[var(--paper-elevated)] p-3.5 rounded-[2px] text-sm"
          >
            <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
              CANCELLED BY OPERATOR
            </p>
            <p className="mt-1">
              Crawl stopped cleanly at {crawledCount} persisted page(s). Click{" "}
              <strong>Retry Audit</strong> to resume remaining frontier URLs without
              duplicate rows.
            </p>
          </div>
        )}
      </section>

      {/* Live Site Core Radial Score + Category Breakdown */}
      {(scores.length > 0 || !isActive || audit.overall_score !== null) && (
        <section aria-labelledby="live-site-core-heading">
          <h2 id="live-site-core-heading" className="sr-only">
            Site Core Composite Health Score
          </h2>
          <SiteCore
            title={`Site Core // ${audit.target_url}`}
            overallScore={
              audit.scoring_breakdown?.overallScore ?? audit.overall_score ?? null
            }
            overallStatus={audit.overall_score !== null ? "measured" : "not_measured"}
            categories={siteCoreCategories}
          />
        </section>
      )}

      {/* Page Field updating square by square */}
      <section aria-labelledby="live-field-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="live-field-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            PAGE FIELD MATRIX ({fieldPages.length}{" "}
            {fieldPages.length === 1 ? "ROUTE" : "ROUTES"})
          </h2>
          {isActive && <NotMeasuredBadge label="STREAMING VIA SUPABASE REALTIME" />}
        </div>

        <PageField
          pages={fieldPages}
          selectedPath={selectedPath}
          onSelectPath={(path) =>
            setSelectedPath((prev) => (prev === path ? null : path))
          }
          title="Live Crawled Route Matrix"
        />

        {selectedPageRow && (
          <div className="border bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
              <p className="font-mono-ledger font-semibold break-all">
                ROUTE EVIDENCE: {selectedPageRow.path} ({selectedPageRow.crawl_status}
                {selectedPageRow.http_status
                  ? ` · HTTP ${selectedPageRow.http_status}`
                  : ""}
                )
              </p>
              <button
                type="button"
                onClick={() => setSelectedPath(null)}
                className="font-mono-ledger uppercase underline underline-offset-4 hover:text-[var(--signal)]"
              >
                Clear Selection
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 font-mono-ledger">
              <div>
                <span className="text-[var(--ink-muted)]">RENDER MODE: </span>
                <span className="uppercase">{selectedPageRow.render_mode}</span>
              </div>
              <div>
                <span className="text-[var(--ink-muted)]">WORDS: </span>
                <span>{selectedPageRow.word_count}</span>
              </div>
              <div>
                <span className="text-[var(--ink-muted)]">LANG: </span>
                <span>{selectedPageRow.language ?? "unset"}</span>
              </div>
              <div>
                <span className="text-[var(--ink-muted)]">REDIRECTS: </span>
                <span>{selectedPageRow.redirect_chain?.length ?? 0} hop(s)</span>
              </div>
            </div>
            <p className="text-sm font-medium text-[var(--ink)]">
              Title: {selectedPageRow.title ?? "(missing <title>)"}
            </p>
            {selectedPageRow.canonical_url && (
              <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)] break-all">
                Canonical: {selectedPageRow.canonical_url}
              </p>
            )}
            {selectedPageRow.error_reason && (
              <p className="font-mono-ledger text-[var(--signal)]">
                Block / Error: {selectedPageRow.error_reason}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Six Analyzer Ledger Lines filling with findings */}
      <section aria-labelledby="analyzer-ledger-lines-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="analyzer-ledger-lines-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            SIX ANALYZER LEDGER LINES ({findings.filter((f) => f.is_scored).length}{" "}
            SCORED FINDINGS · {securityFindings.length} PASSIVE SECURITY NOTES)
          </h2>
          <Link
            href="/rules"
            className="font-mono-ledger text-xs uppercase underline underline-offset-4 hover:text-[var(--signal)]"
          >
            Browse Rule Library →
          </Link>
        </div>

        <div className="border bg-[var(--paper)] rounded-[2px] divide-y">
          {SITE_CORE_LAYERS.map((layer) => {
            const scoreRow = scores.find((s) => s.category === layer.category);
            const catFindings = filteredFindings.filter(
              (f) => f.category === layer.category
            );
            const isExpanded = expandedCategory === layer.category;
            const isNotMeasured = scoreRow?.status === "not_measured";

            return (
              <div key={layer.category} className="p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="font-mono-ledger text-xs font-semibold border border-[var(--ink)] px-2 py-0.5 rounded-[2px]">
                      {layer.code}
                    </span>
                    <span className="text-sm font-semibold">{layer.label}</span>
                    <span className="font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
                      ({layer.weight}%)
                    </span>
                    {isNotMeasured ? (
                      <NotMeasuredBadge
                        label={
                          layer.category === "performance"
                            ? "NOT MEASURED · PSI UNAVAILABLE"
                            : "NOT MEASURED"
                        }
                      />
                    ) : scoreRow?.status === "measured" ? (
                      <span className="font-mono-ledger text-[11px] uppercase border border-[var(--ink)] px-1.5 py-0.5 rounded-[2px]">
                        MEASURED ·{" "}
                        {scoreRow.score !== null ? `${scoreRow.score}/100 · ` : ""}
                        {catFindings.length}{" "}
                        {catFindings.length === 1 ? "FINDING" : "FINDINGS"}
                      </span>
                    ) : (
                      <span className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                        {isActive ? "AWAITING ANALYSIS" : "PENDING"}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {scoreRow && scoreRow.status === "measured" && (
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
                        CRIT {scoreRow.critical_count} · HIGH {scoreRow.high_count} ·
                        MED {scoreRow.medium_count} · LOW/INFO {scoreRow.low_count}
                      </span>
                    )}
                    {catFindings.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedCategory((prev) =>
                            prev === layer.category ? null : layer.category
                          )
                        }
                        className="ledger-btn border px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] hover:bg-[var(--paper-elevated)]"
                      >
                        {isExpanded
                          ? "Hide Findings"
                          : `Inspect (${catFindings.length})`}
                      </button>
                    )}
                  </div>
                </div>

                {layer.category === "accessibility" && catFindings.length > 0 && (
                  <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                    Automated WCAG 2.2 AA &amp; rendered DOM checks — supplement with
                    manual keyboard/screen-reader walkthroughs listed on each finding.
                  </p>
                )}

                {isNotMeasured && (
                  <p className="text-xs text-[var(--ink-muted)]">
                    {scoreRow?.not_measured_reason ??
                      "Performance & PageSpeed Insights analyzer arrives in Phase 5."}
                  </p>
                )}

                {isExpanded && catFindings.length > 0 && (
                  <div className="border-t pt-3 space-y-2">
                    {catFindings.map((f) => {
                      const isSelected = activeFinding?.id === f.id;
                      return (
                        <div
                          key={f.id}
                          className={`border rounded-[2px] p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between ${
                            isSelected
                              ? "border-[var(--signal)] bg-[var(--paper-elevated)]"
                              : "bg-[var(--paper)]"
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <SeverityMark severity={f.severity} />
                              <Link
                                href={`/rules#${f.rule_id}`}
                                className="font-mono-ledger text-xs font-semibold underline underline-offset-4 hover:text-[var(--signal)]"
                              >
                                {f.rule_id}
                              </Link>
                              <span className="font-mono-ledger text-xs text-[var(--ink-muted)] break-all">
                                {f.page_url}
                              </span>
                            </div>
                            <p className="text-xs">{f.evidence}</p>
                          </div>
                          <LedgerButton
                            variant="secondary"
                            onClick={() => setSelectedFindingId(f.id)}
                          >
                            {isSelected ? "Showing Proof" : "Show Proof"}
                          </LedgerButton>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Passive Security Hygiene line (unscored, informational) */}
          <div className="p-4 space-y-3 bg-[var(--paper-elevated)]/60">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono-ledger text-xs font-semibold border border-[var(--rule)] px-2 py-0.5 rounded-[2px] text-[var(--ink-muted)]">
                  SEC
                </span>
                <span className="text-sm font-semibold">
                  Basic Security Hygiene (Passive Header Checks)
                </span>
                <span className="font-mono-ledger text-[10px] uppercase border border-[var(--rule)] px-1.5 py-0.5 rounded-[2px] text-[var(--ink-muted)]">
                  UNSCORED · INFORMATIONAL ONLY
                </span>
              </div>
              {securityFindings.length > 0 && (
                <button
                  type="button"
                  aria-expanded={expandedCategory === "security"}
                  onClick={() =>
                    setExpandedCategory((prev) =>
                      prev === "security" ? null : "security"
                    )
                  }
                  className="ledger-btn border px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] hover:bg-[var(--paper)]"
                >
                  {expandedCategory === "security"
                    ? "Hide Headers"
                    : `Inspect (${securityFindings.length})`}
                </button>
              )}
            </div>

            {expandedCategory === "security" && securityFindings.length > 0 && (
              <div className="border-t pt-3 space-y-2">
                {securityFindings.map((f) => (
                  <div
                    key={f.id}
                    className="border bg-[var(--paper)] p-3 rounded-[2px] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityMark severity={f.severity} />
                        <Link
                          href={`/rules#${f.rule_id}`}
                          className="font-mono-ledger text-xs font-semibold underline underline-offset-4 hover:text-[var(--signal)]"
                        >
                          {f.rule_id}
                        </Link>
                      </div>
                      <p className="text-xs">{f.evidence}</p>
                    </div>
                    <LedgerButton
                      variant="secondary"
                      onClick={() => setSelectedFindingId(f.id)}
                    >
                      Show Proof
                    </LedgerButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Highlighted Evidence & Screenshot Overlay for Selected Finding */}
        {activeFinding && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start pt-2">
            <div className="lg:col-span-7">
              <EvidenceBlock
                ruleId={activeFinding.rule_id}
                pageUrl={activeFinding.page_url}
                selector={activeFinding.selector}
                snippet={activeFinding.snippet}
                evidence={activeFinding.evidence}
                highlightToken={activeFinding.highlight_token}
                screenshotUrl={
                  activeFinding.screenshot_path
                    ? `/api/audits/${audit.id}/screenshot?path=${encodeURIComponent(
                        activeFinding.screenshot_path
                      )}`
                    : null
                }
                highlightRect={activeFinding.highlight_rect}
                sourcePages={activeFinding.source_pages}
                automatedCheck={activeFinding.category === "accessibility"}
                manualReviewRequired={
                  activeFinding.category === "accessibility"
                    ? [...AUTOMATED_A11Y_MANUAL_CHECKLIST]
                    : undefined
                }
              />
            </div>
            <div className="lg:col-span-5">
              <MarginNote
                title={`${activeFinding.rule_id} (${activeFinding.category.toUpperCase()})`}
                whyItMatters={activeFinding.why_it_matters}
                howToFix={activeFinding.how_to_fix}
                codePatch={activeFinding.code_patch ?? undefined}
                critical={activeFinding.severity === "critical"}
              />
            </div>
          </div>
        )}
      </section>

      {/* Core Web Vitals Ruled Scales (Lab vs CrUX Field) */}
      {(performanceMetrics.length > 0 || !isActive) && (
        <CwvRuledScales metrics={performanceMetrics} />
      )}

      {/* How this score was calculated + Numbered Fix First Priority Tasks */}
      {audit.scoring_breakdown && (
        <ScoringBreakdownLedgerView
          breakdown={audit.scoring_breakdown}
          onSelectRuleOrUrl={handleInspectTaskLocation}
        />
      )}

      {/* Monospace Activity Log */}
      <section aria-labelledby="mono-activity-log-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2
              id="mono-activity-log-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              MONO ACTIVITY LOG ({orderedLogs.length}{" "}
              {orderedLogs.length === 1 ? "EVENT" : "EVENTS"})
            </h2>
            <button
              type="button"
              onClick={() => setLogsCollapsed((prev) => !prev)}
              aria-expanded={!logsCollapsed}
              className="font-mono-ledger text-[11px] underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
            >
              {logsCollapsed ? "Show activity log" : "Hide activity log"}
            </button>
          </div>
          {audit.is_guest && (
            <Link
              href={`/sign-in?next=${encodeURIComponent(`/audit/${audit.id}`)}`}
              className="font-mono-ledger text-xs uppercase underline underline-offset-4 hover:text-[var(--signal)]"
            >
              Sign In to Claim Guest Audit (50p Limit)
            </Link>
          )}
        </div>

        {!logsCollapsed &&
          (orderedLogs.length === 0 ? (
            <EmptyState
              title="Awaiting first crawl event"
              description="No crawl events recorded yet; trigger Step Batch Now or wait for the worker heartbeat."
            />
          ) : (
            <LedgerTable
              caption="Monospace crawler and guard activity log"
              columns={LOG_COLUMNS}
              rows={orderedLogs}
              rowKey={(row) =>
                row.id ?? `${row.stage}-${row.created_at ?? ""}-${row.message}`
              }
            />
          ))}
      </section>
    </div>
  );
}
