"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageField } from "@/components/PageField";
import { LedgerTable, type LedgerColumn } from "@/components/ledger/LedgerDataDisplay";
import {
  EmptyState,
  ErrorState,
  LedgerButton,
  NotMeasuredBadge,
  PartialState,
} from "@/components/ledger/LedgerPrimitives";
import type { AuditRecord, PersistedPageRow } from "@/features/crawler/jobs";
import type {
  AuditJobRow,
  AuditLogRecord,
  AuditStatus,
  FrontierEntry,
} from "@/features/crawler/types";
import type { ErrorCode } from "@/lib/microcopy";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import type { CrawledPageSummary } from "@/types/inspection";

interface LiveAuditStreamClientProps {
  initialAudit: AuditRecord;
  initialJob: AuditJobRow | null;
  initialPages: PersistedPageRow[];
  initialLogs: AuditLogRecord[];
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

export function LiveAuditStreamClient({
  initialAudit,
  initialJob,
  initialPages,
  initialLogs,
}: LiveAuditStreamClientProps) {
  const [audit, setAudit] = useState<AuditRecord>(initialAudit);
  const [job, setJob] = useState<AuditJobRow | null>(initialJob);
  const [pages, setPages] = useState<PersistedPageRow[]>(initialPages);
  const [logs, setLogs] = useState<AuditLogRecord[]>(initialLogs);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] = useState<
    "connecting" | "subscribed" | "fallback"
  >(() => (createSupabaseBrowserClient() ? "connecting" : "fallback"));
  const [actionBusy, setActionBusy] = useState<"cancel" | "retry" | "step" | null>(
    null
  );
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
  }, [audit.id, appendLogInState, upsertPageInState]);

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
    const crawledMap = new Map<string, CrawledPageSummary>();
    for (const row of pages) {
      crawledMap.set(row.url, mapPersistedPageToFieldSummary(row));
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
  }, [audit.target_url, isActive, job?.checkpoint?.queue, pages]);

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
              LIVE AUDIT // {audit.id.slice(0, 8).toUpperCase()} ·{" "}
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
              href="/audit"
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              New Inspection
            </Link>
          </div>
        </div>

        {/* Monospace real-count stage line (strictly NO fake progress bar) */}
        <div
          role="status"
          aria-live="polite"
          className="border border-[var(--ink)] bg-[var(--paper-elevated)] px-4 py-3 rounded-[2px] flex flex-wrap items-center justify-between gap-3"
        >
          <p className="font-mono-ledger text-xs sm:text-sm uppercase tracking-wider tabular-nums">
            STAGE: <strong className="font-semibold">{audit.status}</strong> ·{" "}
            {crawledCount} CRAWLED · {discoveredTotal} DISCOVERED · {queueRemaining}{" "}
            QUEUED · {audit.pages_blocked} BLOCKED
          </p>
          <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
            <span>
              CAP {audit.max_pages}p / DEPTH {audit.max_depth}
            </span>
            <span>·</span>
            <span>STATIC {staticCount}</span>
            <span>·</span>
            <span>SANDBOX {browserCount}</span>
            {audit.is_guest && (
              <>
                <span>·</span>
                <NotMeasuredBadge label="GUEST SESSION (10p)" />
              </>
            )}
          </div>
        </div>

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
            detail={`Partial crawl completed: ${audit.pages_blocked} route(s) were blocked or unreachable while extracted routes remain saved.`}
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

      {/* Monospace Activity Log */}
      <section aria-labelledby="mono-activity-log-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="mono-activity-log-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            MONO ACTIVITY LOG ({orderedLogs.length}{" "}
            {orderedLogs.length === 1 ? "EVENT" : "EVENTS"})
          </h2>
          {audit.is_guest && (
            <Link
              href="/sign-in"
              className="font-mono-ledger text-xs uppercase underline underline-offset-4 hover:text-[var(--signal)]"
            >
              Sign In to Claim Guest Audit (50p Limit)
            </Link>
          )}
        </div>

        {orderedLogs.length === 0 ? (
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
        )}
      </section>
    </div>
  );
}
