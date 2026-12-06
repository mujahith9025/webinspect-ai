import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  computeNextScheduledRun,
  DEFAULT_SCHEDULE_TIMEZONE,
  isValidIanaTimeZone,
  MAX_ACTIVE_SCHEDULES_PER_USER,
} from "@/features/schedules/slot-engine";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CreateScheduleSchema = z.object({
  projectId: z.string().uuid(),
  cadence: z.enum(["daily", "weekly", "monthly"]),
  timezone: z
    .string()
    .trim()
    .min(1)
    .default(DEFAULT_SCHEDULE_TIMEZONE)
    .refine(isValidIanaTimeZone, { message: "Invalid IANA timezone name." }),
  runHour: z.number().int().min(0).max(23).default(9),
  runMinute: z.number().int().min(0).max(59).default(0),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  missedRunPolicy: z.enum(["coalesce_latest", "skip"]).default("coalesce_latest"),
  digestEnabled: z.boolean().default(true),
  includeBrandedReport: z.boolean().default(false),
  reportTemplate: z.enum(["executive", "developer", "progress"]).default("executive"),
});

export async function GET() {
  const featureEnabled = await isScheduledAuditsEnabled();
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in to view or configure project schedules.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database credentials are unavailable for schedule lookup.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  const sinceIso = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();

  const [projectsRes, schedulesRes, runsRes] = await Promise.all([
    admin
      .from("projects")
      .select("id, name, origin")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    admin
      .from("schedules")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    admin
      .from("schedule_runs")
      .select(
        "id, schedule_id, project_id, audit_id, slot_key, scheduled_for, status, reason, created_at"
      )
      .eq("user_id", user.id)
      .gte("scheduled_for", sinceIso)
      .order("scheduled_for", { ascending: false }),
  ]);

  const schedules = schedulesRes.data ?? [];
  const activeCount = schedules.filter((s) => s.is_active).length;

  return NextResponse.json({
    ok: true,
    featureEnabled,
    quota: {
      used: activeCount,
      max: MAX_ACTIVE_SCHEDULES_PER_USER,
    },
    projects: projectsRes.data ?? [],
    schedules,
    runs: runsRes.data ?? [],
  });
}

export async function POST(request: NextRequest) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Scheduled audits are temporarily switched off by feature flag.",
        nextAction: "Enable the scheduled-audits-enabled flag and retry.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in before scheduling recurring audits.",
      },
      { status: 401 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = CreateScheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_SCHEDULE_INPUT",
        happened: parsed.error.issues[0]?.message ?? "Invalid schedule settings.",
        nextAction: "Provide valid cadence, IANA timezone, and run hour.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database credentials are unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY.",
      },
      { status: 503 }
    );
  }

  const { data: projectRow } = await admin
    .from("projects")
    .select("id, user_id")
    .eq("id", parsed.data.projectId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!projectRow) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: "Project not found under your account.",
        nextAction: "Select an existing project or run an audit first.",
      },
      { status: 404 }
    );
  }

  const { data: existingSchedules } = await admin
    .from("schedules")
    .select("id, project_id, is_active")
    .eq("user_id", user.id);

  const alreadyExists = existingSchedules?.find(
    (s) => s.project_id === parsed.data.projectId
  );
  const activeOtherCount =
    existingSchedules?.filter(
      (s) => s.is_active && s.project_id !== parsed.data.projectId
    ).length ?? 0;

  if (!alreadyExists && activeOtherCount >= MAX_ACTIVE_SCHEDULES_PER_USER) {
    return NextResponse.json(
      {
        error: "SCHEDULE_QUOTA_EXCEEDED",
        happened: `Schedule quota reached (${MAX_ACTIVE_SCHEDULES_PER_USER} active project schedules max).`,
        nextAction: "Pause or delete an existing schedule before adding another.",
      },
      { status: 429 }
    );
  }

  const dayOfWeek =
    parsed.data.cadence === "weekly" ? (parsed.data.dayOfWeek ?? 1) : null;
  const dayOfMonth =
    parsed.data.cadence === "monthly" ? (parsed.data.dayOfMonth ?? 1) : null;

  const nextRun = computeNextScheduledRun(
    {
      projectId: parsed.data.projectId,
      cadence: parsed.data.cadence,
      timezone: parsed.data.timezone,
      runHour: parsed.data.runHour,
      runMinute: parsed.data.runMinute,
      dayOfWeek,
      dayOfMonth,
    },
    new Date()
  );

  const payload = {
    project_id: parsed.data.projectId,
    user_id: user.id,
    cadence: parsed.data.cadence,
    timezone: parsed.data.timezone,
    run_hour: parsed.data.runHour,
    run_minute: parsed.data.runMinute,
    day_of_week: dayOfWeek,
    day_of_month: dayOfMonth,
    missed_run_policy: parsed.data.missedRunPolicy,
    digest_enabled: parsed.data.digestEnabled,
    include_branded_report: parsed.data.includeBrandedReport,
    report_template: parsed.data.reportTemplate,
    is_active: true,
    next_run_at: nextRun.scheduledAt.toISOString(),
    consecutive_failures: 0,
    paused_reason: null,
    paused_at: null,
  };

  const { data: saved, error: saveErr } = alreadyExists
    ? await admin
        .from("schedules")
        .update(payload)
        .eq("id", alreadyExists.id)
        .eq("user_id", user.id)
        .select("*")
        .single()
    : await admin.from("schedules").insert(payload).select("*").single();

  if (saveErr || !saved) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: saveErr?.message ?? "Could not save project schedule.",
        nextAction: "Verify project ownership and retry.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { ok: true, schedule: saved },
    { status: alreadyExists ? 200 : 201 }
  );
}
