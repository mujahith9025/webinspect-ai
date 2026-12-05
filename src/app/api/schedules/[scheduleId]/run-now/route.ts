import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { evaluateAndPersistAuditAlerts } from "@/features/alerts/evaluator";
import { getAuthenticatedUser } from "@/features/auth/session";
import { dispatchAlertEventNotifications } from "@/features/notifications/deliver";
import {
  buildManualRunSlotKey,
  executeQueuedScheduledAudit,
  recordScheduleExecutionOutcome,
  triggerScheduleSlot,
  type ScheduleRow,
} from "@/features/schedules/dispatcher";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ scheduleId: string }> }
) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Scheduled audits are temporarily switched off by feature flag.",
        nextAction: "Re-enable scheduled-audits-enabled and retry.",
      },
      { status: 503 }
    );
  }

  const { scheduleId } = await context.params;
  if (!z.string().uuid().safeParse(scheduleId).success) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in first.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });
  }

  const { data: schedule } = await admin
    .from("schedules")
    .select("*")
    .eq("id", scheduleId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!schedule) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: "Schedule not found.",
        nextAction: "Return to /schedules.",
      },
      { status: 404 }
    );
  }

  const now = new Date();
  const slotKey = buildManualRunSlotKey(schedule.project_id, now);
  const triggerResult = await triggerScheduleSlot({
    admin,
    schedule: schedule as ScheduleRow,
    slotKey,
    scheduledFor: now,
    nextRunAt: null,
    enqueueToVercelQueue: false,
  });

  if (!triggerResult.queued || !triggerResult.auditId) {
    return NextResponse.json(
      {
        error: "SCHEDULE_RUN_SKIPPED",
        happened: triggerResult.reason,
        nextAction:
          "Wait for the active project audit to complete before starting another.",
      },
      { status: 409 }
    );
  }

  const auditId = triggerResult.auditId;
  try {
    after(async () => {
      await executeQueuedScheduledAudit({ admin, auditId });
      const { data: auditRow } = await admin
        .from("audits")
        .select("status, blocked_reason, error_code")
        .eq("id", auditId)
        .maybeSingle();

      const succeeded = auditRow?.status === "done" || auditRow?.status === "partial";
      await recordScheduleExecutionOutcome({
        admin,
        scheduleId: schedule.id,
        auditId,
        slotKey,
        succeeded,
        failureReason: auditRow?.blocked_reason ?? auditRow?.error_code ?? null,
      });
      const alertRes = await evaluateAndPersistAuditAlerts({ admin, auditId });
      if (alertRes.insertedAlertIds.length > 0) {
        await dispatchAlertEventNotifications({
          admin,
          alertEventIds: alertRes.insertedAlertIds,
        });
      }
    });
  } catch {
    // Non-fatal outside request scope
  }

  return NextResponse.json(
    {
      ok: true,
      auditId,
      slotKey,
    },
    { status: 201 }
  );
}
