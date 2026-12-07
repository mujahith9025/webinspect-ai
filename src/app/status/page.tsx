import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { StatusAlertTestClient } from "@/components/StatusAlertTestClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState, NotMeasuredBadge } from "@/components/ledger/LedgerPrimitives";
import { getSystemHealthSnapshot } from "@/lib/env";
import {
  ALERT_THRESHOLDS,
  collectMonitoringSnapshot,
} from "@/lib/observability/monitoring";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "System Status & Telemetry | WebInspect AI",
  description:
    "Public operational status, queue depth, audit completion rate, latency, AI spend, and alert thresholds.",
};

async function LiveSystemStatusContent() {
  await connection();
  const { readiness } = getSystemHealthSnapshot();
  const admin = createSupabaseAdminClient();
  const snapshot = admin ? await collectMonitoringSnapshot(admin) : null;

  return (
    <div className="space-y-8">
      <section aria-labelledby="env-readiness-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
          <h2
            id="env-readiness-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            01 // SUBSYSTEM READINESS
          </h2>
          <a
            href="/api/health"
            className="font-mono-ledger text-xs underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            JSON /api/health
          </a>
        </div>

        <div className="border divide-y bg-[var(--paper)]">
          {readiness.map((item) => (
            <div
              key={item.id}
              className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm"
            >
              <div>
                <p className="font-medium">{item.label}</p>
                <p className="text-xs text-[var(--ink-muted)] mt-0.5">{item.detail}</p>
              </div>
              {item.state === "configured" ? (
                <span className="border border-[var(--ink)] px-2.5 py-0.5 font-mono-ledger text-[11px] uppercase bg-[var(--paper-elevated)]">
                  OPERATIONAL
                </span>
              ) : (
                <NotMeasuredBadge label="FALLBACK / OPTIONAL" />
              )}
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="ops-metrics-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
          <h2
            id="ops-metrics-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            02 // 24-HOUR AUDIT &amp; QUEUE TELEMETRY (REDACTED)
          </h2>
          {snapshot && (
            <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
              Updated {snapshot.generatedAt.slice(0, 19).replace("T", " ")} UTC
            </span>
          )}
        </div>

        {!snapshot ? (
          <div className="border p-5 text-sm text-[var(--ink-muted)]">
            Live telemetry queries require server database credentials.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                AUDIT SUCCESS RATE (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.auditSuccessRatePct !== null
                  ? `${snapshot.auditSuccessRatePct}%`
                  : "—"}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {snapshot.auditsSucceeded24h} passed · {snapshot.auditsFailed24h} failed
                ({snapshot.auditsTotal24h} started)
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                DURATION (AVG / P95)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.avgDurationMs !== null
                  ? `${(snapshot.avgDurationMs / 1000).toFixed(1)}s`
                  : "—"}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                p95:{" "}
                {snapshot.p95DurationMs !== null
                  ? `${(snapshot.p95DurationMs / 1000).toFixed(1)}s`
                  : "—"}
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                QUEUE DEPTH &amp; LEASES
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.queueDepth}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                Active jobs · {snapshot.staleLeases} stale lease(s)
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                PAGESPEED INSIGHTS (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.psiFailures24h}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                Not-measured fallbacks out of {snapshot.psiMeasurements24h} runs
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                AI GATEWAY &amp; COST (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                ${snapshot.aiCostUsd24h.toFixed(4)}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {snapshot.aiCalls24h} explanation(s) · {snapshot.aiFallback24h}{" "}
                deterministic fallback
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                ACTIVE ALERTS
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.activeAlerts.length}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                SLO: success &gt;= {ALERT_THRESHOLDS.minSuccessRatePct}% · queue &lt;={" "}
                {ALERT_THRESHOLDS.maxQueueDepth}
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                MISSED SCHEDULES (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.missedSchedules24h}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {snapshot.autoPausedSchedulesCount} auto-paused · threshold &lt;{" "}
                {ALERT_THRESHOLDS.maxMissedSchedules24h}
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                DELIVERY FAILURES (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.deliveryFailureRatePct !== null
                  ? `${snapshot.deliveryFailureRatePct}%`
                  : "0%"}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {snapshot.deliveriesFailed24h} failed out of{" "}
                {snapshot.deliveriesTotal24h} deliveries
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                GITHUB EXPORT ERRORS (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.githubExportErrors24h}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                Threshold &lt; {ALERT_THRESHOLDS.maxGitHubExportErrors24h} (exports +
                webhooks)
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                AI QUALITY &amp; ASK GROUNDING (24H)
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.askEnquiries24h}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {snapshot.askMissingData24h} honest missing ·{" "}
                {snapshot.aiNegativeFeedback24h}/{snapshot.aiTotalFeedback24h} unhelpful
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                ML DATA GATE &amp; DRIFT
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                {snapshot.mlActiveModelsCount} Active
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                {snapshot.mlOptedInUsers} opt-ins · {snapshot.mlRealSamplesTotal} real
                samples · {snapshot.mlDriftedModelsCount} drifted
              </p>
            </div>

            <div className="border p-4 bg-[var(--paper)] space-y-1">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                COMBINED AI COST &amp; ORG QUOTAS
              </p>
              <p className="ledger-numeral text-3xl font-semibold">
                ${snapshot.aiCombinedCostUsd24h.toFixed(4)}
              </p>
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                Cap &lt; ${ALERT_THRESHOLDS.maxAiCostUsd24h.toFixed(2)} ·{" "}
                {snapshot.orgQuotaNearLimitCount} org(s) &ge; 80% monthly cap
              </p>
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="alerts-heading" className="space-y-3">
        <h2
          id="alerts-heading"
          className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)] border-b pb-3"
        >
          03 // OPERATIONAL ALERT THRESHOLDS &amp; RECENT EVENTS
        </h2>
        <StatusAlertTestClient />
        {snapshot && snapshot.recentAlerts24h.length > 0 && (
          <div className="border divide-y bg-[var(--paper)]">
            {snapshot.recentAlerts24h.map((ev) => (
              <div
                key={ev.id}
                className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-mono-ledger font-semibold text-[var(--signal)] mr-2">
                    [{ev.code}]
                  </span>
                  <span>{ev.detail}</span>
                </div>
                <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                  {ev.createdAt.slice(0, 19).replace("T", " ")} UTC
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function StatusPage() {
  return (
    <LedgerShell sheetCode="STATUS">
      <div className="space-y-8">
        <header className="border-b pb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              OPERATIONS // PUBLIC SYSTEM STATUS
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Service Readiness &amp; Audit Telemetry
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Sanitized operational counters tracking audit reliability, worker queue
              depth, PageSpeed telemetry availability, and daily AI cost controls.
            </p>
          </div>
          <Link
            href="/"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
          >
            Run New Audit
          </Link>
        </header>

        <Suspense fallback={<LoadingState label="LOADING LIVE TELEMETRY" rows={5} />}>
          <LiveSystemStatusContent />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
