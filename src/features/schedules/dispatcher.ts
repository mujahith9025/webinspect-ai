import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { send } from "@vercel/queue";
import { LIGHTHOUSE_ENGINE_VERSION, SCORING_VERSION } from "@/analyzers/contracts";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { runCrawlStep } from "@/features/crawler/runner";
import { isScheduledAuditsEnabled } from "@/flags";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { MEMBER_AUDIT_POLICY } from "@/workers/contracts";
import {
  AUTO_PAUSE_FAILURE_THRESHOLD,
  DEFAULT_SCHEDULE_TIMEZONE,
  evaluateDueSlots,
  formatSlotKey,
  type MissedRunPolicy,
  type ScheduleCadence,
} from "./slot-engine";

export interface ScheduleRow {
  id: string;
  project_id: string;
  user_id: string;
  cadence: ScheduleCadence;
  is_active: boolean;
  timezone: string;
  run_hour: number;
  run_minute: number;
  day_of_week: number | null;
  day_of_month: number | null;
  missed_run_policy: MissedRunPolicy;
  digest_enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_slot_key: string | null;
  last_run_status: string | null;
  consecutive_failures: number;
  paused_reason: string | null;
  paused_at: string | null;
}

export interface QueuedScheduledAuditPayload {
  scheduleId: string;
  auditId: string;
  projectId: string;
  userId: string;
  slotKey: string;
}

export interface DispatchSummary {
  flagDisabled: boolean;
  checked: number;
  dispatched: number;
  skippedOverlap: number;
  skippedPolicy: number;
  missedRecorded: number;
  auditIds: string[];
}

export interface ScheduleTriggerResult {
  queued: boolean;
  reason: string;
  auditId: string | null;
  slotKey: string;
}

/**
 * Enqueues a single due or manual ("run now") run for a schedule while guaranteeing:
 * 1) at most 1 run per (project_id, slot_key), and
 * 2) never overlapping an already running/queued audit on the same project.
 */
export async function triggerScheduleSlot(params: {
  admin: SupabaseClient;
  schedule: ScheduleRow;
  slotKey: string;
  scheduledFor: Date;
  nextRunAt: Date | null;
  enqueueToVercelQueue?: boolean;
}): Promise<ScheduleTriggerResult> {
  const { admin, schedule, slotKey, scheduledFor, nextRunAt } = params;

  // 1. Acquire atomic slot reservation in schedule_runs
  const { error: slotErr } = await admin.from("schedule_runs").insert({
    schedule_id: schedule.id,
    project_id: schedule.project_id,
    user_id: schedule.user_id,
    slot_key: slotKey,
    scheduled_for: scheduledFor.toISOString(),
    status: "queued",
  });

  if (slotErr) {
    if (slotErr.code === "23505") {
      return {
        queued: false,
        reason: "Slot already claimed (unique slot deduplication).",
        auditId: null,
        slotKey,
      };
    }
    throw new Error(`Failed claiming schedule slot: ${slotErr.message}`);
  }

  // 2. Enforce non-overlap across ANY active audit on this project
  const { data: activeAudits } = await admin
    .from("audits")
    .select("id")
    .eq("project_id", schedule.project_id)
    .in("status", ["queued", "crawling", "analyzing", "scoring"])
    .limit(1);

  if (activeAudits && activeAudits.length > 0) {
    await admin
      .from("schedule_runs")
      .update({
        status: "overlap_skipped",
        reason: `Skipped because audit ${activeAudits[0].id} is still active on this project.`,
      })
      .eq("project_id", schedule.project_id)
      .eq("slot_key", slotKey);

    if (nextRunAt) {
      await admin
        .from("schedules")
        .update({
          next_run_at: nextRunAt.toISOString(),
          last_run_status: "overlap_skipped",
          last_slot_key: slotKey,
        })
        .eq("id", schedule.id);
    }

    return {
      queued: false,
      reason: "Skipped: an audit for this project is already running.",
      auditId: null,
      slotKey,
    };
  }

  // 3. Look up project origin cleanly
  const { data: projectRow, error: projErr } = await admin
    .from("projects")
    .select("id, origin")
    .eq("id", schedule.project_id)
    .single();

  if (projErr || !projectRow) {
    await admin
      .from("schedule_runs")
      .update({ status: "failed", reason: "Project origin could not be loaded." })
      .eq("project_id", schedule.project_id)
      .eq("slot_key", slotKey);
    return {
      queued: false,
      reason: "Project missing.",
      auditId: null,
      slotKey,
    };
  }

  // 4. Insert scheduled audit & durable job row
  const { data: auditRow, error: auditErr } = await admin
    .from("audits")
    .insert({
      project_id: schedule.project_id,
      user_id: schedule.user_id,
      target_url: projectRow.origin,
      status: "queued",
      progress: 0,
      scoring_version: SCORING_VERSION,
      lighthouse_version: LIGHTHOUSE_ENGINE_VERSION,
      is_guest: false,
      max_pages: MEMBER_AUDIT_POLICY.maxPages,
      max_depth: MEMBER_AUDIT_POLICY.maxDepth,
      schedule_id: schedule.id,
      schedule_slot_key: slotKey,
    })
    .select("id, created_at")
    .single();

  if (auditErr || !auditRow) {
    await admin
      .from("schedule_runs")
      .update({
        status: auditErr?.code === "23505" ? "overlap_skipped" : "failed",
        reason: auditErr?.message ?? "Audit insert rejected.",
      })
      .eq("project_id", schedule.project_id)
      .eq("slot_key", slotKey);
    return {
      queued: false,
      reason: auditErr?.message ?? "Audit insert rejected.",
      auditId: null,
      slotKey,
    };
  }

  const checkpoint = createInitialCheckpoint(projectRow.origin, projectRow.origin);
  await admin.from("audit_jobs").insert({
    audit_id: auditRow.id,
    user_id: schedule.user_id,
    status: "queued",
    attempt_count: 0,
    max_attempts: 3,
    checkpoint,
  });

  await admin
    .from("schedule_runs")
    .update({ audit_id: auditRow.id })
    .eq("project_id", schedule.project_id)
    .eq("slot_key", slotKey);

  await admin
    .from("schedules")
    .update({
      ...(nextRunAt ? { next_run_at: nextRunAt.toISOString() } : {}),
      last_run_at: scheduledFor.toISOString(),
      last_slot_key: slotKey,
      last_run_status: "queued",
    })
    .eq("id", schedule.id);

  // 5. Publish to Vercel Queues when requested (safe no-op fallback if queue OIDC unavailable)
  if (params.enqueueToVercelQueue !== false) {
    try {
      const payload: QueuedScheduledAuditPayload = {
        scheduleId: schedule.id,
        auditId: auditRow.id,
        projectId: schedule.project_id,
        userId: schedule.user_id,
        slotKey,
      };
      await send("scheduled-audits-tick", payload, {
        idempotencyKey: slotKey,
      });
    } catch {
      // Fallback: queue delivery unavailable locally; audit still runs via worker/step.
    }
  }

  emitProductionMetric("schedules.run.queued", 1, { cadence: schedule.cadence });
  logOperationalEvent("info", "schedule.slot_queued", {
    scheduleId: schedule.id,
    projectId: schedule.project_id,
    auditId: auditRow.id,
    slotKey,
  });

  return {
    queued: true,
    reason: "Scheduled audit queued.",
    auditId: auditRow.id,
    slotKey,
  };
}

/**
 * Sweeps all active schedules due at or before `now` and dispatches unique slots.
 */
export async function dispatchDueSchedules(params: {
  admin: SupabaseClient;
  now?: Date;
  enqueueToVercelQueue?: boolean;
}): Promise<DispatchSummary> {
  return withServerSpan("schedules.dispatch_due", {}, async () => {
    const enabled = await isScheduledAuditsEnabled();
    if (!enabled) {
      return {
        flagDisabled: true,
        checked: 0,
        dispatched: 0,
        skippedOverlap: 0,
        skippedPolicy: 0,
        missedRecorded: 0,
        auditIds: [],
      };
    }

    const now = params.now ?? new Date();
    const { data: dueRows } = await params.admin
      .from("schedules")
      .select("*")
      .eq("is_active", true)
      .lte("next_run_at", now.toISOString())
      .order("next_run_at", { ascending: true })
      .limit(100);

    const schedules = (dueRows ?? []) as ScheduleRow[];
    const summary: DispatchSummary = {
      flagDisabled: false,
      checked: schedules.length,
      dispatched: 0,
      skippedOverlap: 0,
      skippedPolicy: 0,
      missedRecorded: 0,
      auditIds: [],
    };

    for (const schedule of schedules) {
      const evaluated = evaluateDueSlots(
        {
          id: schedule.id,
          projectId: schedule.project_id,
          cadence: schedule.cadence,
          timezone: schedule.timezone || DEFAULT_SCHEDULE_TIMEZONE,
          runHour: schedule.run_hour ?? 9,
          runMinute: schedule.run_minute ?? 0,
          dayOfWeek: schedule.day_of_week,
          dayOfMonth: schedule.day_of_month,
          missedRunPolicy: schedule.missed_run_policy || "coalesce_latest",
          nextRunAt: schedule.next_run_at,
        },
        now
      );

      for (const missed of evaluated.skippedSlots) {
        const { error: missedErr } = await params.admin.from("schedule_runs").insert({
          schedule_id: schedule.id,
          project_id: schedule.project_id,
          user_id: schedule.user_id,
          slot_key: missed.slotKey,
          scheduled_for: missed.scheduledAt.toISOString(),
          status: missed.status,
          reason: missed.reason,
        });
        if (!missedErr) {
          if (missed.status === "missed") summary.missedRecorded += 1;
          else summary.skippedPolicy += 1;
        }
      }

      if (!evaluated.dispatchSlot) {
        await params.admin
          .from("schedules")
          .update({
            next_run_at: evaluated.nextRunAt.toISOString(),
            last_run_status:
              evaluated.skippedSlots.length > 0 ? "skipped" : schedule.last_run_status,
          })
          .eq("id", schedule.id);
        continue;
      }

      const result = await triggerScheduleSlot({
        admin: params.admin,
        schedule,
        slotKey: evaluated.dispatchSlot.slotKey,
        scheduledFor: evaluated.dispatchSlot.scheduledAt,
        nextRunAt: evaluated.nextRunAt,
        enqueueToVercelQueue: params.enqueueToVercelQueue,
      });

      if (result.queued && result.auditId) {
        summary.dispatched += 1;
        summary.auditIds.push(result.auditId);
      } else if (result.reason.includes("already running")) {
        summary.skippedOverlap += 1;
      }
    }

    return summary;
  });
}

/**
 * Updates consecutive failure counters and auto-pauses the schedule after repeated failures.
 */
export async function recordScheduleExecutionOutcome(params: {
  admin: SupabaseClient;
  scheduleId: string;
  auditId: string;
  slotKey: string | null;
  succeeded: boolean;
  failureReason?: string | null;
}): Promise<{ autoPaused: boolean; consecutiveFailures: number }> {
  const { data: sched } = await params.admin
    .from("schedules")
    .select(
      "id, user_id, project_id, org_id, consecutive_failures, include_branded_report, report_template"
    )
    .eq("id", params.scheduleId)
    .maybeSingle();

  if (!sched) {
    return { autoPaused: false, consecutiveFailures: 0 };
  }

  if (params.slotKey) {
    await params.admin
      .from("schedule_runs")
      .update({
        status: params.succeeded ? "completed" : "failed",
        reason: params.failureReason ?? null,
      })
      .eq("project_id", sched.project_id)
      .eq("slot_key", params.slotKey);
  }

  if (params.succeeded) {
    await params.admin
      .from("schedules")
      .update({
        consecutive_failures: 0,
        last_run_status: "completed",
      })
      .eq("id", params.scheduleId);

    if (sched.include_branded_report && sched.org_id && params.auditId) {
      try {
        const { createPendingReportApproval } =
          await import("@/features/reports/approvals");
        await createPendingReportApproval(params.admin, {
          orgId: sched.org_id as string,
          auditId: params.auditId,
          scheduleId: sched.id as string,
          createdBy: sched.user_id as string,
          template:
            (sched.report_template as "executive" | "developer" | "progress") ??
            "executive",
        });
      } catch {
        // Non-fatal: schedule completion stays intact even if approval queueing errors
      }
    }

    return { autoPaused: false, consecutiveFailures: 0 };
  }

  const nextFailures = Number(sched.consecutive_failures ?? 0) + 1;
  const shouldAutoPause = nextFailures >= AUTO_PAUSE_FAILURE_THRESHOLD;
  const pauseMessage = shouldAutoPause
    ? `Auto-paused after ${nextFailures} consecutive failed scheduled runs (${params.failureReason ?? "crawler failure"}).`
    : null;

  await params.admin
    .from("schedules")
    .update({
      consecutive_failures: nextFailures,
      last_run_status: "failed",
      ...(shouldAutoPause
        ? {
            is_active: false,
            paused_reason: pauseMessage,
            paused_at: new Date().toISOString(),
          }
        : {}),
    })
    .eq("id", params.scheduleId);

  if (shouldAutoPause && pauseMessage) {
    await params.admin.from("alert_events").insert({
      user_id: sched.user_id,
      project_id: sched.project_id,
      schedule_id: sched.id,
      audit_id: params.auditId,
      event_kind: "schedule_auto_paused",
      severity: "high",
      dedupe_key: `schedule_auto_paused:${sched.id}`,
      title: "Scheduled audit auto-paused after repeated failures",
      summary: pauseMessage,
      evidence: {
        consecutiveFailures: nextFailures,
        threshold: AUTO_PAUSE_FAILURE_THRESHOLD,
        lastReason: params.failureReason ?? "Unknown failure",
      },
      status: "unread",
    });
  }

  return { autoPaused: shouldAutoPause, consecutiveFailures: nextFailures };
}

/**
 * Executes a queued scheduled audit to completion inside bounded steps when consumed by queue worker.
 */
export async function executeQueuedScheduledAudit(params: {
  admin: SupabaseClient;
  auditId: string;
}): Promise<void> {
  const store = createSupabaseAuditStore(params.admin);
  for (let i = 0; i < 15; i += 1) {
    const step = await runCrawlStep({
      store,
      auditId: params.auditId,
      workerId: `sched-q-${crypto.randomUUID().slice(0, 8)}`,
      batchSize: 5,
      collectRenderedTelemetry: true,
      runAnalyzers: true,
    });
    if (step.completed) {
      break;
    }
  }
}

export function buildManualRunSlotKey(projectId: string, now = new Date()): string {
  return formatSlotKey(projectId, "manual", now, DEFAULT_SCHEDULE_TIMEZONE);
}
