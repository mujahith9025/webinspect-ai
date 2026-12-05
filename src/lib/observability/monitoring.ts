import type { SupabaseClient } from "@supabase/supabase-js";
import {
  emitProductionMetric,
  logOperationalEvent,
} from "@/lib/observability/telemetry";

export interface OperationalAlert {
  code:
    | "AUDIT_FAILURE_RATE_HIGH"
    | "QUEUE_BACKLOG_HIGH"
    | "PSI_OUTAGE_RATE"
    | "AI_DAILY_BUDGET_ALERT"
    | "SYNTHETIC_TEST_ALERT";
  severity: "warning" | "critical";
  title: string;
  detail: string;
  threshold: string;
  observed: string;
  triggeredAt: string;
}

export interface MonitoringSnapshot {
  windowHours: number;
  generatedAt: string;
  auditsTotal24h: number;
  auditsSucceeded24h: number;
  auditsFailed24h: number;
  auditSuccessRatePct: number | null;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  queueDepth: number;
  staleLeases: number;
  psiMeasurements24h: number;
  psiFailures24h: number;
  aiCalls24h: number;
  aiFallback24h: number;
  aiCostUsd24h: number;
  recentAlerts24h: Array<{
    id: string;
    code: string;
    severity: string;
    detail: string;
    createdAt: string;
  }>;
  activeAlerts: OperationalAlert[];
}

export const ALERT_THRESHOLDS = {
  minSuccessRatePct: 85,
  maxQueueDepth: 25,
  maxStaleLeases: 3,
  maxPsiFailures24h: 5,
  maxAiCostUsd24h: 5.0,
} as const;

export function evaluateOperationalAlerts(
  snapshot: Omit<MonitoringSnapshot, "activeAlerts">
): OperationalAlert[] {
  const alerts: OperationalAlert[] = [];
  const nowIso = snapshot.generatedAt;
  const terminalTotal = snapshot.auditsSucceeded24h + snapshot.auditsFailed24h;

  if (
    terminalTotal >= 3 &&
    snapshot.auditSuccessRatePct !== null &&
    snapshot.auditSuccessRatePct < ALERT_THRESHOLDS.minSuccessRatePct
  ) {
    alerts.push({
      code: "AUDIT_FAILURE_RATE_HIGH",
      severity: "critical",
      title: "Audit completion rate below SLO",
      detail: "Terminal audit success rate dropped below 85% over the past 24 hours.",
      threshold: `>= ${ALERT_THRESHOLDS.minSuccessRatePct}%`,
      observed: `${snapshot.auditSuccessRatePct}% (${snapshot.auditsFailed24h} failed)`,
      triggeredAt: nowIso,
    });
  }

  if (
    snapshot.queueDepth > ALERT_THRESHOLDS.maxQueueDepth ||
    snapshot.staleLeases > ALERT_THRESHOLDS.maxStaleLeases
  ) {
    alerts.push({
      code: "QUEUE_BACKLOG_HIGH",
      severity: "warning",
      title: "Audit queue backlog or stale worker leases",
      detail: "Active queue depth or expired job leases exceeded threshold.",
      threshold: `depth <= ${ALERT_THRESHOLDS.maxQueueDepth}, stale <= ${ALERT_THRESHOLDS.maxStaleLeases}`,
      observed: `depth=${snapshot.queueDepth}, stale=${snapshot.staleLeases}`,
      triggeredAt: nowIso,
    });
  }

  if (snapshot.psiFailures24h >= ALERT_THRESHOLDS.maxPsiFailures24h) {
    alerts.push({
      code: "PSI_OUTAGE_RATE",
      severity: "warning",
      title: "PageSpeed Insights failure spike",
      detail: "Multiple PSI checks fell back to Not measured inside 24h.",
      threshold: `< ${ALERT_THRESHOLDS.maxPsiFailures24h}`,
      observed: String(snapshot.psiFailures24h),
      triggeredAt: nowIso,
    });
  }

  if (snapshot.aiCostUsd24h >= ALERT_THRESHOLDS.maxAiCostUsd24h) {
    alerts.push({
      code: "AI_DAILY_BUDGET_ALERT",
      severity: "critical",
      title: "Daily AI Gateway spend threshold reached",
      detail: "Estimated 24h AI explanation cost crossed threshold.",
      threshold: `< $${ALERT_THRESHOLDS.maxAiCostUsd24h.toFixed(2)}`,
      observed: `$${snapshot.aiCostUsd24h.toFixed(4)}`,
      triggeredAt: nowIso,
    });
  }

  return alerts;
}

export async function collectMonitoringSnapshot(
  admin: SupabaseClient,
  nowMs = Date.now()
): Promise<MonitoringSnapshot> {
  const windowHours = 24;
  const sinceIso = new Date(nowMs - windowHours * 60 * 60 * 1000).toISOString();
  const generatedAt = new Date(nowMs).toISOString();

  const [auditsRes, jobsRes, psiRes, aiRes, alertEventsRes] = await Promise.all([
    admin
      .from("audits")
      .select("status, started_at, completed_at")
      .gte("created_at", sinceIso),
    admin
      .from("audit_jobs")
      .select("status, lease_until")
      .in("status", ["queued", "crawling", "analyzing", "scoring"]),
    admin.from("performance_metrics").select("status").gte("created_at", sinceIso),
    admin
      .from("ai_explanations")
      .select("generation_mode, estimated_cost_usd")
      .gte("created_at", sinceIso),
    admin
      .from("usage_events")
      .select("id, metadata, created_at")
      .eq("event_type", "ops_alert_fired")
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const audits = auditsRes.data ?? [];
  let auditsSucceeded24h = 0;
  let auditsFailed24h = 0;
  const durationsMs: number[] = [];

  for (const row of audits) {
    if (row.status === "done" || row.status === "partial") {
      auditsSucceeded24h += 1;
    } else if (row.status === "failed") {
      auditsFailed24h += 1;
    }
    if (row.started_at && row.completed_at) {
      const d =
        new Date(row.completed_at as string).getTime() -
        new Date(row.started_at as string).getTime();
      if (Number.isFinite(d) && d >= 0) durationsMs.push(d);
    }
  }

  durationsMs.sort((a, b) => a - b);
  const avgDurationMs =
    durationsMs.length > 0
      ? Math.round(durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length)
      : null;
  const p95DurationMs =
    durationsMs.length > 0
      ? durationsMs[
          Math.min(durationsMs.length - 1, Math.floor(durationsMs.length * 0.95))
        ]
      : null;

  const terminalTotal = auditsSucceeded24h + auditsFailed24h;
  const auditSuccessRatePct =
    terminalTotal > 0 ? Math.round((auditsSucceeded24h / terminalTotal) * 100) : null;

  const activeJobs = jobsRes.data ?? [];
  const staleLeases = activeJobs.filter(
    (j) => j.lease_until && new Date(j.lease_until as string).getTime() < nowMs
  ).length;

  const psiRows = psiRes.data ?? [];
  const psiFailures24h = psiRows.filter((p) => p.status === "not_measured").length;

  const aiRows = aiRes.data ?? [];
  const aiFallback24h = aiRows.filter(
    (a) => a.generation_mode === "deterministic_fallback"
  ).length;
  const aiCostUsd24h = aiRows.reduce((sum, row) => {
    const val = Number(row.estimated_cost_usd ?? 0);
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);

  const recentAlerts24h = (alertEventsRes.data ?? []).map((ev) => {
    const meta = (ev.metadata ?? {}) as Record<string, unknown>;
    return {
      id: ev.id as string,
      code: String(meta.code ?? "OPS_ALERT"),
      severity: String(meta.severity ?? "warning"),
      detail: String(meta.detail ?? "Operational alert recorded."),
      createdAt: ev.created_at as string,
    };
  });

  const baseSnapshot: Omit<MonitoringSnapshot, "activeAlerts"> = {
    windowHours,
    generatedAt,
    auditsTotal24h: audits.length,
    auditsSucceeded24h,
    auditsFailed24h,
    auditSuccessRatePct,
    avgDurationMs,
    p95DurationMs,
    queueDepth: activeJobs.length,
    staleLeases,
    psiMeasurements24h: psiRows.length,
    psiFailures24h,
    aiCalls24h: aiRows.length,
    aiFallback24h,
    aiCostUsd24h: Number(aiCostUsd24h.toFixed(6)),
    recentAlerts24h,
  };

  return {
    ...baseSnapshot,
    activeAlerts: evaluateOperationalAlerts(baseSnapshot),
  };
}

export async function dispatchMonitoringAlerts(params: {
  admin: SupabaseClient;
  alerts: OperationalAlert[];
  userId?: string | null;
  source?: string;
}): Promise<{ dispatched: number; webhookDelivered: boolean }> {
  if (params.alerts.length === 0) {
    return { dispatched: 0, webhookDelivered: false };
  }

  for (const alert of params.alerts) {
    emitProductionMetric("ops.alert.fired", 1, {
      code: alert.code,
      severity: alert.severity,
    });
    logOperationalEvent(
      alert.severity === "critical" ? "error" : "warn",
      "monitoring.alert",
      {
        code: alert.code,
        severity: alert.severity,
        observed: alert.observed,
        threshold: alert.threshold,
        source: params.source ?? "runtime_check",
      }
    );

    await params.admin.from("usage_events").insert({
      user_id: params.userId ?? null,
      event_type: "ops_alert_fired",
      metadata: {
        code: alert.code,
        severity: alert.severity,
        title: alert.title,
        detail: alert.detail,
        observed: alert.observed,
        threshold: alert.threshold,
        source: params.source ?? "runtime_check",
      },
    });
  }

  let webhookDelivered = false;
  const webhookUrl = process.env.OPS_ALERT_WEBHOOK_URL?.trim();
  if (webhookUrl && webhookUrl.startsWith("https://")) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service: "webinspect-ai",
          alerts: params.alerts,
        }),
      });
      webhookDelivered = res.ok;
    } catch {
      webhookDelivered = false;
    }
  }

  return { dispatched: params.alerts.length, webhookDelivered };
}
