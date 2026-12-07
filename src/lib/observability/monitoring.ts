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
    | "MISSED_SCHEDULES_HIGH"
    | "DELIVERY_FAILURE_RATE_HIGH"
    | "GITHUB_EXPORT_ERROR_RATE"
    | "AI_QUALITY_DEGRADATION"
    | "ML_MODEL_DRIFT_HIGH"
    | "COST_QUOTA_PRESSURE"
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
  missedSchedules24h: number;
  autoPausedSchedulesCount: number;
  deliveriesTotal24h: number;
  deliveriesFailed24h: number;
  deliveryFailureRatePct: number | null;
  githubExportErrors24h: number;
  askEnquiries24h: number;
  askMissingData24h: number;
  askCostUsd24h: number;
  aiNegativeFeedback24h: number;
  aiTotalFeedback24h: number;
  aiCombinedCostUsd24h: number;
  mlOptedInUsers: number;
  mlRealSamplesTotal: number;
  mlDriftedModelsCount: number;
  mlActiveModelsCount: number;
  orgQuotaNearLimitCount: number;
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
  maxMissedSchedules24h: 2,
  maxOverdueGraceMinutes: 30,
  minDeliverySamplesForRate: 2,
  maxDeliveryFailureRatePct: 25,
  maxGitHubExportErrors24h: 3,
  minAiFeedbackSamples: 5,
  maxAiNegativeFeedbackRatePct: 40,
  minAiFallbackSamples: 5,
  maxAiFallbackRatePct: 50,
  maxMlDriftPsi: 0.25,
  aiCostWarningUsd24h: 3.75,
  maxOrgQuotaPressureCount: 3,
} as const;

export type OperationalAlertEvaluationInput = Omit<
  MonitoringSnapshot,
  | "activeAlerts"
  | "missedSchedules24h"
  | "autoPausedSchedulesCount"
  | "deliveriesTotal24h"
  | "deliveriesFailed24h"
  | "deliveryFailureRatePct"
  | "githubExportErrors24h"
  | "askEnquiries24h"
  | "askMissingData24h"
  | "askCostUsd24h"
  | "aiNegativeFeedback24h"
  | "aiTotalFeedback24h"
  | "aiCombinedCostUsd24h"
  | "mlOptedInUsers"
  | "mlRealSamplesTotal"
  | "mlDriftedModelsCount"
  | "mlActiveModelsCount"
  | "orgQuotaNearLimitCount"
> & {
  missedSchedules24h?: number;
  autoPausedSchedulesCount?: number;
  deliveriesTotal24h?: number;
  deliveriesFailed24h?: number;
  deliveryFailureRatePct?: number | null;
  githubExportErrors24h?: number;
  askEnquiries24h?: number;
  askMissingData24h?: number;
  askCostUsd24h?: number;
  aiNegativeFeedback24h?: number;
  aiTotalFeedback24h?: number;
  aiCombinedCostUsd24h?: number;
  mlOptedInUsers?: number;
  mlRealSamplesTotal?: number;
  mlDriftedModelsCount?: number;
  mlActiveModelsCount?: number;
  orgQuotaNearLimitCount?: number;
};

export function evaluateOperationalAlerts(
  snapshot: OperationalAlertEvaluationInput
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

  const combinedCost24h =
    snapshot.aiCombinedCostUsd24h ??
    snapshot.aiCostUsd24h + (snapshot.askCostUsd24h ?? 0);

  if (combinedCost24h >= ALERT_THRESHOLDS.maxAiCostUsd24h) {
    alerts.push({
      code: "AI_DAILY_BUDGET_ALERT",
      severity: "critical",
      title: "Daily AI Gateway spend threshold reached",
      detail: "Estimated 24h AI explanation + Ask Your Audit cost crossed threshold.",
      threshold: `< $${ALERT_THRESHOLDS.maxAiCostUsd24h.toFixed(2)}`,
      observed: `$${combinedCost24h.toFixed(4)}`,
      triggeredAt: nowIso,
    });
  } else if (
    combinedCost24h >= ALERT_THRESHOLDS.aiCostWarningUsd24h ||
    (snapshot.orgQuotaNearLimitCount ?? 0) >= ALERT_THRESHOLDS.maxOrgQuotaPressureCount
  ) {
    alerts.push({
      code: "COST_QUOTA_PRESSURE",
      severity: "warning",
      title: "AI budget or organization monthly quota pressure detected",
      detail:
        "Combined 24h AI spend neared free-tier warning cap or multiple organizations reached >=80% monthly audit quota.",
      threshold: `spend < $${ALERT_THRESHOLDS.aiCostWarningUsd24h.toFixed(2)}, orgsNearCap < ${ALERT_THRESHOLDS.maxOrgQuotaPressureCount}`,
      observed: `$${combinedCost24h.toFixed(4)}, orgsNearCap=${snapshot.orgQuotaNearLimitCount ?? 0}`,
      triggeredAt: nowIso,
    });
  }

  const aiTotalFeedback = snapshot.aiTotalFeedback24h ?? 0;
  const aiNegativeFeedback = snapshot.aiNegativeFeedback24h ?? 0;
  const aiNegPct =
    aiTotalFeedback > 0 ? Math.round((aiNegativeFeedback / aiTotalFeedback) * 100) : 0;
  const totalAiRequests = snapshot.aiCalls24h + (snapshot.askEnquiries24h ?? 0);
  const aiFallbackPct =
    totalAiRequests > 0
      ? Math.round((snapshot.aiFallback24h / totalAiRequests) * 100)
      : 0;

  if (
    (aiTotalFeedback >= ALERT_THRESHOLDS.minAiFeedbackSamples &&
      aiNegPct >= ALERT_THRESHOLDS.maxAiNegativeFeedbackRatePct) ||
    (totalAiRequests >= ALERT_THRESHOLDS.minAiFallbackSamples &&
      aiFallbackPct >= ALERT_THRESHOLDS.maxAiFallbackRatePct)
  ) {
    alerts.push({
      code: "AI_QUALITY_DEGRADATION",
      severity: "warning",
      title: "AI grounding quality or fallback spike detected",
      detail:
        "Unhelpful feedback rate or deterministic fallback share exceeded safe V3 quality thresholds.",
      threshold: `unhelpful < ${ALERT_THRESHOLDS.maxAiNegativeFeedbackRatePct}%, fallback < ${ALERT_THRESHOLDS.maxAiFallbackRatePct}%`,
      observed: `unhelpful=${aiNegPct}% (${aiNegativeFeedback}/${aiTotalFeedback}), fallback=${aiFallbackPct}% (${snapshot.aiFallback24h}/${totalAiRequests})`,
      triggeredAt: nowIso,
    });
  }

  const driftedCount = snapshot.mlDriftedModelsCount ?? 0;
  if (driftedCount > 0) {
    alerts.push({
      code: "ML_MODEL_DRIFT_HIGH",
      severity: "critical",
      title: "ML model distribution drift detected",
      detail:
        "One or more registered ML models exceeded PSI drift limits; engage kill switch or fall back to deterministic ranking.",
      threshold: `driftedModels = 0 (PSI < ${ALERT_THRESHOLDS.maxMlDriftPsi})`,
      observed: `${driftedCount} model(s) drifted`,
      triggeredAt: nowIso,
    });
  }

  const missedSchedules24h = snapshot.missedSchedules24h ?? 0;
  const autoPausedSchedulesCount = snapshot.autoPausedSchedulesCount ?? 0;
  if (
    missedSchedules24h >= ALERT_THRESHOLDS.maxMissedSchedules24h ||
    autoPausedSchedulesCount > 0
  ) {
    alerts.push({
      code: "MISSED_SCHEDULES_HIGH",
      severity: autoPausedSchedulesCount > 0 ? "critical" : "warning",
      title: "Missed or auto-paused scheduled audits detected",
      detail:
        "Scheduled audits missed due windows or auto-paused after repeated failures over the past 24 hours.",
      threshold: `missed < ${ALERT_THRESHOLDS.maxMissedSchedules24h}, autoPaused = 0`,
      observed: `missed=${missedSchedules24h}, autoPaused=${autoPausedSchedulesCount}`,
      triggeredAt: nowIso,
    });
  }

  const deliveriesTotal24h = snapshot.deliveriesTotal24h ?? 0;
  const deliveriesFailed24h = snapshot.deliveriesFailed24h ?? 0;
  const deliveryFailureRatePct = snapshot.deliveryFailureRatePct ?? null;
  if (
    deliveriesTotal24h >= ALERT_THRESHOLDS.minDeliverySamplesForRate &&
    deliveryFailureRatePct !== null &&
    deliveryFailureRatePct >= ALERT_THRESHOLDS.maxDeliveryFailureRatePct
  ) {
    alerts.push({
      code: "DELIVERY_FAILURE_RATE_HIGH",
      severity: "critical",
      title: "Notification delivery failure spike",
      detail:
        "Outbound email, webhook, or chat deliveries exceeded the failure rate threshold.",
      threshold: `< ${ALERT_THRESHOLDS.maxDeliveryFailureRatePct}%`,
      observed: `${deliveryFailureRatePct}% (${deliveriesFailed24h}/${deliveriesTotal24h} failed)`,
      triggeredAt: nowIso,
    });
  }

  const githubExportErrors24h = snapshot.githubExportErrors24h ?? 0;
  if (githubExportErrors24h >= ALERT_THRESHOLDS.maxGitHubExportErrors24h) {
    alerts.push({
      code: "GITHUB_EXPORT_ERROR_RATE",
      severity: "warning",
      title: "GitHub issue export / webhook error spike",
      detail:
        "Multiple GitHub issue export failures or webhook processing errors occurred in the past 24 hours.",
      threshold: `< ${ALERT_THRESHOLDS.maxGitHubExportErrors24h}`,
      observed: `${githubExportErrors24h} error(s)`,
      triggeredAt: nowIso,
    });
  }

  return alerts;
}

async function safeQueryRows<T>(
  promise: PromiseLike<{ data: T[] | null } | null>
): Promise<T[]> {
  try {
    const res = await promise;
    return res?.data ?? [];
  } catch {
    return [];
  }
}

export async function collectMonitoringSnapshot(
  admin: SupabaseClient,
  nowMs = Date.now()
): Promise<MonitoringSnapshot> {
  const windowHours = 24;
  const sinceIso = new Date(nowMs - windowHours * 60 * 60 * 1000).toISOString();
  const monthStartIso = new Date(
    Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), 1)
  ).toISOString();
  const overdueCutoffIso = new Date(
    nowMs - ALERT_THRESHOLDS.maxOverdueGraceMinutes * 60 * 1000
  ).toISOString();
  const generatedAt = new Date(nowMs).toISOString();

  const [
    auditsRes,
    jobsRes,
    psiRes,
    aiRes,
    alertEventsRes,
    scheduleRunsRows,
    overdueSchedulesRows,
    autoPausedSchedulesRows,
    deliveriesRows,
    webhookErrorRows,
    githubExportErrorEvents,
    askEnquiryRows,
    mlConsentRows,
    mlRealSampleRows,
    mlRegistryRows,
    orgRows,
    orgUsageRows,
  ] = await Promise.all([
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
      .select("generation_mode, estimated_cost_usd, feedback_helpful")
      .gte("created_at", sinceIso),
    admin
      .from("usage_events")
      .select("id, metadata, created_at")
      .eq("event_type", "ops_alert_fired")
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .limit(10),
    safeQueryRows<{ status: string }>(
      admin
        .from("schedule_runs")
        .select("status")
        .in("status", ["missed", "failed"])
        .gte("created_at", sinceIso)
    ),
    safeQueryRows<{ id: string }>(
      admin
        .from("schedules")
        .select("id")
        .eq("is_active", true)
        .lt("next_run_at", overdueCutoffIso)
    ),
    safeQueryRows<{ id: string }>(
      admin
        .from("schedules")
        .select("id")
        .eq("is_active", false)
        .not("paused_reason", "is", null)
        .gte("paused_at", sinceIso)
    ),
    safeQueryRows<{ status: string }>(
      admin.from("deliveries").select("status").gte("created_at", sinceIso)
    ),
    safeQueryRows<{ id: string }>(
      admin
        .from("webhook_events")
        .select("id")
        .eq("processing_status", "error")
        .gte("received_at", sinceIso)
    ),
    safeQueryRows<{ id: string }>(
      admin
        .from("usage_events")
        .select("id")
        .eq("event_type", "github_export_error")
        .gte("created_at", sinceIso)
    ),
    safeQueryRows<{
      generation_mode: string | null;
      is_missing_data: boolean | null;
      estimated_cost_usd: number | null;
    }>(
      admin
        .from("audit_enquiries")
        .select("generation_mode, is_missing_data, estimated_cost_usd")
        .gte("created_at", sinceIso)
    ),
    safeQueryRows<{ user_id: string }>(
      admin.from("ml_consent_preferences").select("user_id").eq("opted_in", true)
    ),
    safeQueryRows<{ id: string }>(
      admin
        .from("ml_dataset_samples")
        .select("id")
        .eq("is_synthetic_excluded", false)
        .limit(50000)
    ),
    safeQueryRows<{
      status: string;
      kill_switch_engaged: boolean | null;
      drift_status: string | null;
      drift_psi: number | null;
    }>(
      admin
        .from("ml_model_registry")
        .select("status, kill_switch_engaged, drift_status, drift_psi")
    ),
    safeQueryRows<{ id: string; monthly_audit_limit: number | null }>(
      admin.from("organizations").select("id, monthly_audit_limit")
    ),
    safeQueryRows<{ org_id: string | null }>(
      admin
        .from("usage_events")
        .select("org_id")
        .eq("event_type", "audit_started")
        .not("org_id", "is", null)
        .gte("created_at", monthStartIso)
    ),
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
  const aiFallbackExplanations = aiRows.filter(
    (a) => a.generation_mode === "deterministic_fallback"
  ).length;
  const aiTotalFeedback24h = aiRows.filter(
    (a) => a.feedback_helpful === true || a.feedback_helpful === false
  ).length;
  const aiNegativeFeedback24h = aiRows.filter(
    (a) => a.feedback_helpful === false
  ).length;
  const aiCostUsd24h = aiRows.reduce((sum, row) => {
    const val = Number(row.estimated_cost_usd ?? 0);
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);

  const askEnquiries24h = askEnquiryRows.length;
  const askFallback24h = askEnquiryRows.filter(
    (q) => q.generation_mode === "deterministic_fallback"
  ).length;
  const askMissingData24h = askEnquiryRows.filter(
    (q) => q.is_missing_data === true
  ).length;
  const askCostUsd24h = askEnquiryRows.reduce((sum, row) => {
    const val = Number(row.estimated_cost_usd ?? 0);
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);
  const aiFallback24h = aiFallbackExplanations + askFallback24h;
  const aiCombinedCostUsd24h = aiCostUsd24h + askCostUsd24h;

  const mlOptedInUsers = mlConsentRows.length;
  const mlRealSamplesTotal = mlRealSampleRows.length;
  const mlActiveModelsCount = mlRegistryRows.filter(
    (m) => m.status === "active" && !m.kill_switch_engaged
  ).length;
  const mlDriftedModelsCount = mlRegistryRows.filter(
    (m) =>
      m.drift_status === "drifted" ||
      (m.drift_psi !== null &&
        Number.isFinite(Number(m.drift_psi)) &&
        Number(m.drift_psi) >= ALERT_THRESHOLDS.maxMlDriftPsi)
  ).length;

  const orgAuditCountByOrg = new Map<string, number>();
  for (const row of orgUsageRows) {
    if (row.org_id) {
      orgAuditCountByOrg.set(row.org_id, (orgAuditCountByOrg.get(row.org_id) ?? 0) + 1);
    }
  }
  const orgQuotaNearLimitCount = orgRows.filter((org) => {
    const cap = Math.max(1, Number(org.monthly_audit_limit ?? 40));
    const used = orgAuditCountByOrg.get(org.id) ?? 0;
    return used / cap >= 0.8;
  }).length;

  const missedSchedules24h = scheduleRunsRows.length + overdueSchedulesRows.length;
  const autoPausedSchedulesCount = autoPausedSchedulesRows.length;

  const deliveriesTotal24h = deliveriesRows.length;
  const deliveriesFailed24h = deliveriesRows.filter(
    (d) => d.status === "failed"
  ).length;
  const deliveryFailureRatePct =
    deliveriesTotal24h > 0
      ? Math.round((deliveriesFailed24h / deliveriesTotal24h) * 100)
      : null;

  const githubExportErrors24h =
    webhookErrorRows.length + githubExportErrorEvents.length;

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
    missedSchedules24h,
    autoPausedSchedulesCount,
    deliveriesTotal24h,
    deliveriesFailed24h,
    deliveryFailureRatePct,
    githubExportErrors24h,
    askEnquiries24h,
    askMissingData24h,
    askCostUsd24h: Number(askCostUsd24h.toFixed(6)),
    aiNegativeFeedback24h,
    aiTotalFeedback24h,
    aiCombinedCostUsd24h: Number(aiCombinedCostUsd24h.toFixed(6)),
    mlOptedInUsers,
    mlRealSamplesTotal,
    mlDriftedModelsCount,
    mlActiveModelsCount,
    orgQuotaNearLimitCount,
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
