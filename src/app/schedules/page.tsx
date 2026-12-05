import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SchedulesCalendarClient,
  type ScheduleProjectItem,
  type ScheduleRecordItem,
  type ScheduleRunItem,
} from "@/components/SchedulesCalendarClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { ErrorState, LoadingState } from "@/components/ledger/LedgerPrimitives";
import { MAX_ACTIVE_SCHEDULES_PER_USER } from "@/features/schedules/slot-engine";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Scheduled Audits | WebInspect AI",
  description:
    "Configure daily, weekly, or monthly audits in Asia/Kolkata or your timezone with a ruled calendar sheet.",
};

async function loadSchedulesWindow() {
  const now = new Date();
  const sinceIso = new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000).toISOString();
  return {
    sinceIso,
    calYear: now.getUTCFullYear(),
    calMonthIdx: now.getUTCMonth(),
    monthHeading: new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
    })
      .format(now)
      .toUpperCase(),
  };
}

async function SchedulesServerLoader() {
  await connection();
  const featureEnabled = await isScheduledAuditsEnabled();
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return <ErrorState notice={LEDGER_ERRORS.AUTH_REQUIRED} />;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <ErrorState
        notice={LEDGER_ERRORS.AUTH_REQUIRED}
        action={
          <Link
            href="/sign-in?next=%2Fschedules"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
          >
            Sign In on /sign-in
          </Link>
        }
      />
    );
  }

  const { sinceIso, calYear, calMonthIdx, monthHeading } = await loadSchedulesWindow();
  const [projectsRes, schedulesRes, runsRes] = await Promise.all([
    supabase
      .from("projects")
      .select("id, name, origin")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("schedules")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("schedule_runs")
      .select(
        "id, schedule_id, project_id, audit_id, slot_key, scheduled_for, status, reason"
      )
      .eq("user_id", user.id)
      .gte("scheduled_for", sinceIso)
      .order("scheduled_for", { ascending: false }),
  ]);

  const schedules = (schedulesRes.data ?? []) as ScheduleRecordItem[];
  const activeCount = schedules.filter((s) => s.is_active).length;

  return (
    <SchedulesCalendarClient
      initialFeatureEnabled={featureEnabled}
      initialQuota={{ used: activeCount, max: MAX_ACTIVE_SCHEDULES_PER_USER }}
      initialProjects={(projectsRes.data ?? []) as ScheduleProjectItem[]}
      initialSchedules={schedules}
      initialRuns={(runsRes.data ?? []) as ScheduleRunItem[]}
      calendarYear={calYear}
      calendarMonthIdx={calMonthIdx}
      monthHeading={monthHeading}
    />
  );
}

export default function SchedulesPage() {
  return (
    <LedgerShell sheetCode="SHEET 13">
      <Suspense
        fallback={<LoadingState label="Loading scheduled audits calendar..." />}
      >
        <SchedulesServerLoader />
      </Suspense>
    </LedgerShell>
  );
}
