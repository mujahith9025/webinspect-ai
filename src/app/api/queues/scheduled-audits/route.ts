import { handleCallback } from "@vercel/queue";
import { evaluateAndPersistAuditAlerts } from "@/features/alerts/evaluator";
import { dispatchMlCollectionJob } from "@/features/ml/collection";
import { dispatchAlertEventNotifications } from "@/features/notifications/deliver";
import {
  dispatchDueSchedules,
  executeQueuedScheduledAudit,
  recordScheduleExecutionOutcome,
  type QueuedScheduledAuditPayload,
} from "@/features/schedules/dispatcher";
import { isScheduledAuditsEnabled } from "@/flags";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

export const POST = handleCallback(async (message: unknown) => {
  const enabled = await isScheduledAuditsEnabled();
  if (!enabled) {
    return;
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return;
  }

  const maybeJob = message as Partial<QueuedScheduledAuditPayload> | null;
  if (
    maybeJob &&
    typeof maybeJob.auditId === "string" &&
    typeof maybeJob.scheduleId === "string"
  ) {
    await executeQueuedScheduledAudit({ admin, auditId: maybeJob.auditId });

    const { data: auditRow } = await admin
      .from("audits")
      .select("status, blocked_reason, error_code")
      .eq("id", maybeJob.auditId)
      .maybeSingle();

    const succeeded = auditRow?.status === "done" || auditRow?.status === "partial";
    await recordScheduleExecutionOutcome({
      admin,
      scheduleId: maybeJob.scheduleId,
      auditId: maybeJob.auditId,
      slotKey: maybeJob.slotKey ?? null,
      succeeded,
      failureReason: auditRow?.blocked_reason ?? auditRow?.error_code ?? null,
    });

    const alertOutcome = await evaluateAndPersistAuditAlerts({
      admin,
      auditId: maybeJob.auditId,
    });
    if (alertOutcome.insertedAlertIds.length > 0) {
      await dispatchAlertEventNotifications({
        admin,
        alertEventIds: alertOutcome.insertedAlertIds,
      });
    }
    if (succeeded) {
      await dispatchMlCollectionJob(admin, {
        kind: "audit_completed",
        auditId: maybeJob.auditId,
      });
    }
    return;
  }

  // Otherwise triggered by the 15-minute static Vercel Schedule tick
  await dispatchDueSchedules({ admin, enqueueToVercelQueue: true });
});
