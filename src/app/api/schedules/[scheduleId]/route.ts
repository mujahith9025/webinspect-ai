import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  computeNextScheduledRun,
  isValidIanaTimeZone,
  MAX_ACTIVE_SCHEDULES_PER_USER,
  type ScheduleCadence,
} from "@/features/schedules/slot-engine";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const UpdateScheduleSchema = z.object({
  isActive: z.boolean().optional(),
  cadence: z.enum(["daily", "weekly", "monthly"]).optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .refine(isValidIanaTimeZone, { message: "Invalid IANA timezone." })
    .optional(),
  runHour: z.number().int().min(0).max(23).optional(),
  runMinute: z.number().int().min(0).max(59).optional(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  missedRunPolicy: z.enum(["coalesce_latest", "skip"]).optional(),
  digestEnabled: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ scheduleId: string }> }
) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Scheduled audits are switched off by feature flag.",
        nextAction: "Enable scheduled-audits-enabled flag to modify schedules.",
      },
      { status: 503 }
    );
  }

  const { scheduleId } = await context.params;
  if (!z.string().uuid().safeParse(scheduleId).success) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: "Schedule not found.",
        nextAction: "Refresh schedules.",
      },
      { status: 404 }
    );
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

  const { data: existing } = await admin
    .from("schedules")
    .select("*")
    .eq("id", scheduleId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: "Schedule not found.",
        nextAction: "Return to /schedules.",
      },
      { status: 404 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = UpdateScheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_SCHEDULE_INPUT",
        happened: parsed.error.issues[0]?.message ?? "Invalid payload.",
        nextAction: "Fix input.",
      },
      { status: 400 }
    );
  }

  if (parsed.data.isActive === true && !existing.is_active) {
    const { count } = await admin
      .from("schedules")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_active", true);
    if ((count ?? 0) >= MAX_ACTIVE_SCHEDULES_PER_USER) {
      return NextResponse.json(
        {
          error: "SCHEDULE_QUOTA_EXCEEDED",
          happened: `Cannot resume: active quota limit (${MAX_ACTIVE_SCHEDULES_PER_USER}) reached.`,
          nextAction: "Pause another project schedule first.",
        },
        { status: 429 }
      );
    }
  }

  const cadence = (parsed.data.cadence ?? existing.cadence) as ScheduleCadence;
  const timezone = parsed.data.timezone ?? existing.timezone;
  const runHour = parsed.data.runHour ?? existing.run_hour;
  const runMinute = parsed.data.runMinute ?? existing.run_minute;
  const dayOfWeek =
    cadence === "weekly" ? (parsed.data.dayOfWeek ?? existing.day_of_week ?? 1) : null;
  const dayOfMonth =
    cadence === "monthly"
      ? (parsed.data.dayOfMonth ?? existing.day_of_month ?? 1)
      : null;

  const isActive = parsed.data.isActive ?? existing.is_active;
  const nextRun = computeNextScheduledRun(
    {
      projectId: existing.project_id,
      cadence,
      timezone,
      runHour,
      runMinute,
      dayOfWeek,
      dayOfMonth,
    },
    new Date()
  );

  const updates: Record<string, unknown> = {
    cadence,
    timezone,
    run_hour: runHour,
    run_minute: runMinute,
    day_of_week: dayOfWeek,
    day_of_month: dayOfMonth,
    missed_run_policy: parsed.data.missedRunPolicy ?? existing.missed_run_policy,
    digest_enabled: parsed.data.digestEnabled ?? existing.digest_enabled,
    is_active: isActive,
    next_run_at: isActive ? nextRun.scheduledAt.toISOString() : null,
  };

  if (parsed.data.isActive === true) {
    updates.consecutive_failures = 0;
    updates.paused_reason = null;
    updates.paused_at = null;
  } else if (parsed.data.isActive === false) {
    updates.paused_reason = "Paused manually by project owner.";
    updates.paused_at = new Date().toISOString();
  }

  const { data: updated, error } = await admin
    .from("schedules")
    .update(updates)
    .eq("id", scheduleId)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: error?.message ?? "Update failed.",
        nextAction: "Retry.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, schedule: updated });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ scheduleId: string }> }
) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Scheduled audits disabled by flag.",
        nextAction: "Enable flag first.",
      },
      { status: 503 }
    );
  }

  const { scheduleId } = await context.params;
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin)
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });

  await admin.from("schedules").delete().eq("id", scheduleId).eq("user_id", user.id);

  return NextResponse.json({ ok: true });
}
