"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";

export interface ScheduleProjectItem {
  id: string;
  name: string;
  origin: string;
}

export interface ScheduleRecordItem {
  id: string;
  project_id: string;
  cadence: "daily" | "weekly" | "monthly";
  is_active: boolean;
  timezone: string;
  run_hour: number;
  run_minute: number;
  day_of_week: number | null;
  day_of_month: number | null;
  missed_run_policy: "coalesce_latest" | "skip";
  digest_enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_run_status: string | null;
  consecutive_failures: number;
  paused_reason: string | null;
}

export interface ScheduleRunItem {
  id: string;
  schedule_id: string;
  project_id: string;
  audit_id: string | null;
  slot_key: string;
  scheduled_for: string;
  status: "queued" | "completed" | "missed" | "skipped" | "failed" | "overlap_skipped";
  reason: string | null;
}

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "Europe/London",
  "Asia/Singapore",
] as const;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function buildCalendarMonthCells(
  year: number,
  monthZeroIdx: number,
  runs: ScheduleRunItem[],
  nextRunAt: string | null,
  timeZone: string
) {
  const firstDay = new Date(Date.UTC(year, monthZeroIdx, 1));
  const daysInMonth = new Date(Date.UTC(year, monthZeroIdx + 1, 0)).getUTCDate();
  const mondayStartOffset = (firstDay.getUTCDay() + 6) % 7;

  const dayMap = new Map<number, ScheduleRunItem["status"]>();
  for (const run of runs) {
    const dt = new Date(run.scheduled_for);
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(dt);
    const [yStr, mStr, dStr] = fmt.split("-");
    if (Number(yStr) === year && Number(mStr) === monthZeroIdx + 1) {
      dayMap.set(Number(dStr), run.status);
    }
  }

  let nextRunDay: number | null = null;
  if (nextRunAt) {
    const dt = new Date(nextRunAt);
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(dt);
    const [yStr, mStr, dStr] = fmt.split("-");
    if (Number(yStr) === year && Number(mStr) === monthZeroIdx + 1) {
      nextRunDay = Number(dStr);
    }
  }

  const cells: Array<{
    day: number | null;
    mark: ScheduleRunItem["status"] | "upcoming" | null;
  }> = [];

  for (let i = 0; i < mondayStartOffset; i += 1) {
    cells.push({ day: null, mark: null });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const status = dayMap.get(d);
    cells.push({
      day: d,
      mark: status ?? (nextRunDay === d ? "upcoming" : null),
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ day: null, mark: null });
  }

  return cells;
}

export function SchedulesCalendarClient({
  initialFeatureEnabled,
  initialQuota,
  initialProjects,
  initialSchedules,
  initialRuns,
  calendarYear,
  calendarMonthIdx,
  monthHeading,
}: {
  initialFeatureEnabled: boolean;
  initialQuota: { used: number; max: number };
  initialProjects: ScheduleProjectItem[];
  initialSchedules: ScheduleRecordItem[];
  initialRuns: ScheduleRunItem[];
  calendarYear: number;
  calendarMonthIdx: number;
  monthHeading: string;
}) {
  const { viewMode } = useWorkspaceView();
  const [featureEnabled] = useState(initialFeatureEnabled);
  const [schedules, setSchedules] = useState(initialSchedules);
  const [runs, setRuns] = useState(initialRuns);
  const [quota, setQuota] = useState(initialQuota);

  const [selectedProjectId, setSelectedProjectId] = useState(
    initialProjects[0]?.id ?? ""
  );
  const activeSchedule = useMemo(
    () => schedules.find((s) => s.project_id === selectedProjectId) ?? null,
    [schedules, selectedProjectId]
  );

  const [cadence, setCadence] = useState<"daily" | "weekly" | "monthly">(
    activeSchedule?.cadence ?? "weekly"
  );
  const [timezone, setTimezone] = useState(activeSchedule?.timezone ?? "Asia/Kolkata");
  const [runHour, setRunHour] = useState(activeSchedule?.run_hour ?? 9);
  const [runMinute, setRunMinute] = useState(activeSchedule?.run_minute ?? 0);
  const [dayOfWeek, setDayOfWeek] = useState(activeSchedule?.day_of_week ?? 1);
  const [dayOfMonth, setDayOfMonth] = useState(activeSchedule?.day_of_month ?? 1);
  const [missedPolicy, setMissedPolicy] = useState<"coalesce_latest" | "skip">(
    activeSchedule?.missed_run_policy ?? "coalesce_latest"
  );
  const [digestEnabled, setDigestEnabled] = useState(
    activeSchedule?.digest_enabled ?? true
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const projectRuns = useMemo(
    () => runs.filter((r) => r.project_id === selectedProjectId),
    [runs, selectedProjectId]
  );

  const nextRunIso = activeSchedule?.next_run_at ?? null;
  const calendarCells = useMemo(
    () =>
      buildCalendarMonthCells(
        calendarYear,
        calendarMonthIdx,
        projectRuns,
        nextRunIso,
        timezone
      ),
    [calendarYear, calendarMonthIdx, projectRuns, nextRunIso, timezone]
  );

  async function refreshSchedules() {
    const res = await fetch("/api/schedules");
    if (!res.ok) return;
    const json = await res.json();
    setSchedules(json.schedules ?? []);
    setRuns(json.runs ?? []);
    setQuota(json.quota ?? initialQuota);
  }

  async function handleSaveSchedule() {
    if (!selectedProjectId) {
      setNotice("Create or run an audit on a project first.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: selectedProjectId,
          cadence,
          timezone,
          runHour,
          runMinute,
          dayOfWeek: cadence === "weekly" ? dayOfWeek : null,
          dayOfMonth: cadence === "monthly" ? dayOfMonth : null,
          missedRunPolicy: missedPolicy,
          digestEnabled,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice(json.happened ?? "Could not save schedule.");
        return;
      }
      if (json.schedule) {
        setSchedules((prev) => {
          const exists = prev.some((s) => s.id === json.schedule.id);
          const next = exists
            ? prev.map((s) => (s.id === json.schedule.id ? json.schedule : s))
            : [json.schedule, ...prev];
          setQuota((q) => ({ ...q, used: next.filter((s) => s.is_active).length }));
          return next;
        });
      }
      void refreshSchedules();
      setNotice(
        `Saved ${cadence} schedule (${timezone} at ${String(runHour).padStart(2, "0")}:${String(runMinute).padStart(2, "0")}).`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePause(nextActive: boolean) {
    if (!activeSchedule) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/schedules/${activeSchedule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice(json.happened ?? "Failed updating schedule state.");
        return;
      }
      if (json.schedule) {
        setSchedules((prev) => {
          const next = prev.map((s) => (s.id === json.schedule.id ? json.schedule : s));
          setQuota((q) => ({ ...q, used: next.filter((s) => s.is_active).length }));
          return next;
        });
      }
      void refreshSchedules();
      setNotice(nextActive ? "Schedule resumed cleanly." : "Schedule paused.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRunNow() {
    if (!activeSchedule) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/schedules/${activeSchedule.id}/run-now`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice(json.happened ?? "Could not start manual run.");
        return;
      }
      await refreshSchedules();
      setNotice(`Run queued (${json.slotKey}).`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8 max-w-5xl">
      <header className="border-b pb-5 flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            {viewMode === "simple"
              ? "13 // AUTOMATED CHECKS"
              : "SHEET 13 // SCHEDULED AUDITS"}
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-semibold tracking-tight">
            Scheduled Audits &amp; Calendar
          </h1>
          {viewMode === "simple" && (
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              Automatically re-check your websites daily, weekly, or monthly on your
              local schedule.
            </p>
          )}
        </div>
        <div className="font-mono-ledger text-xs flex flex-wrap items-center gap-3">
          {viewMode === "developer" && (
            <span className="border px-2.5 py-1 bg-[var(--paper-elevated)]">
              Active Flag: {featureEnabled ? "ON" : "OFF"}
            </span>
          )}
          <span className="border px-2.5 py-1 bg-[var(--paper-elevated)]">
            {viewMode === "simple"
              ? `Active schedules: ${quota.used} of ${quota.max}`
              : `Quota: ${quota.used}/${quota.max} active`}
          </span>
        </div>
      </header>

      {!featureEnabled && (
        <div
          role="alert"
          className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-4 text-sm space-y-1"
        >
          <p className="font-mono-ledger text-xs font-semibold uppercase text-[var(--signal)]">
            FEATURE_DISABLED // KILL SWITCH ACTIVE
          </p>
          <p className="text-[var(--ink-muted)]">
            Scheduled audits and outbound notifications are disabled via the{" "}
            <code>scheduled-audits-enabled</code> flag.
          </p>
        </div>
      )}

      {activeSchedule && !activeSchedule.is_active && activeSchedule.paused_reason && (
        <div
          role="alert"
          className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <p className="font-mono-ledger text-xs font-semibold uppercase text-[var(--signal)]">
              SCHEDULE PAUSED ({activeSchedule.consecutive_failures} consecutive
              failures)
            </p>
            <p className="text-sm text-[var(--ink)] mt-0.5">
              {activeSchedule.paused_reason}
            </p>
          </div>
          <LedgerButton
            variant="secondary"
            disabled={busy || !featureEnabled}
            onClick={() => handleTogglePause(true)}
            className="text-xs px-3 py-1.5"
          >
            Resume Schedule
          </LedgerButton>
        </div>
      )}

      {/* Schedule Control Strip */}
      <section
        aria-labelledby="sched-config-heading"
        className="border bg-[var(--paper)] p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <h2
            id="sched-config-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            {viewMode === "simple"
              ? "01 // SCHEDULE SETTINGS"
              : "01 // CADENCE & TIMEZONE CONFIGURATION"}
          </h2>
          {activeSchedule?.next_run_at && activeSchedule.is_active && (
            <span className="font-mono-ledger text-xs">
              NEXT RUN:{" "}
              {new Intl.DateTimeFormat("en-IN", {
                timeZone: activeSchedule.timezone,
                month: "short",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              }).format(new Date(activeSchedule.next_run_at))}{" "}
              ({activeSchedule.timezone})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5 text-xs font-mono-ledger">
            <span className="uppercase text-[var(--ink-muted)]">Project</span>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              disabled={!featureEnabled}
              className="w-full min-h-[42px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 text-sm font-sans"
            >
              {initialProjects.length === 0 ? (
                <option value="">No projects found — run an audit first</option>
              ) : (
                initialProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.origin})
                  </option>
                ))
              )}
            </select>
          </label>

          <div className="space-y-1.5 text-xs font-mono-ledger">
            <span className="uppercase text-[var(--ink-muted)] block">Cadence</span>
            <div className="grid grid-cols-3 border border-[var(--ink)]">
              {(["daily", "weekly", "monthly"] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  disabled={!featureEnabled}
                  onClick={() => setCadence(opt)}
                  aria-pressed={cadence === opt}
                  className={`min-h-[42px] uppercase text-xs font-mono-ledger cursor-pointer ${
                    cadence === opt
                      ? "bg-[var(--ink)] text-[var(--paper)]"
                      : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1.5 text-xs font-mono-ledger">
            <span className="uppercase text-[var(--ink-muted)]">
              {viewMode === "simple" ? "Time Zone" : "Time Zone (IANA)"}
            </span>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              disabled={!featureEnabled}
              className="w-full min-h-[42px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-sm"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5 text-xs font-mono-ledger">
              <span className="uppercase text-[var(--ink-muted)]">Hour (0–23)</span>
              <input
                type="number"
                min={0}
                max={23}
                value={runHour}
                onChange={(e) => setRunHour(Number(e.target.value))}
                disabled={!featureEnabled}
                className="w-full min-h-[42px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1.5 text-xs font-mono-ledger">
              <span className="uppercase text-[var(--ink-muted)]">Minute</span>
              <select
                value={runMinute}
                onChange={(e) => setRunMinute(Number(e.target.value))}
                disabled={!featureEnabled}
                className="w-full min-h-[42px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-sm"
              >
                {[0, 15, 30, 45].map((m) => (
                  <option key={m} value={m}>
                    :{String(m).padStart(2, "0")}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {cadence === "weekly" && (
            <label className="block space-y-1.5 text-xs font-mono-ledger">
              <span className="uppercase text-[var(--ink-muted)]">Day of Week</span>
              <select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                disabled={!featureEnabled}
                className="w-full min-h-[42px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-sm"
              >
                <option value={1}>Monday</option>
                <option value={2}>Tuesday</option>
                <option value={3}>Wednesday</option>
                <option value={4}>Thursday</option>
                <option value={5}>Friday</option>
                <option value={6}>Saturday</option>
                <option value={0}>Sunday</option>
              </select>
            </label>
          )}

          {cadence === "monthly" && (
            <label className="block space-y-1.5 text-xs font-mono-ledger">
              <span className="uppercase text-[var(--ink-muted)]">Day of Month</span>
              <input
                type="number"
                min={1}
                max={31}
                value={dayOfMonth}
                onChange={(e) => setDayOfMonth(Number(e.target.value))}
                disabled={!featureEnabled}
                className="w-full min-h-[42px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-sm"
              />
            </label>
          )}

          <label className="block space-y-1.5 text-xs font-mono-ledger">
            <span className="uppercase text-[var(--ink-muted)]">
              {viewMode === "simple" ? "If a run is delayed" : "Missed-Run Policy"}
            </span>
            <select
              value={missedPolicy}
              onChange={(e) =>
                setMissedPolicy(e.target.value as "coalesce_latest" | "skip")
              }
              disabled={!featureEnabled}
              className="w-full min-h-[42px] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-sm"
            >
              <option value="coalesce_latest">
                {viewMode === "simple"
                  ? "Run once for the latest slot (recommended)"
                  : "Coalesce to latest missed slot (no burst)"}
              </option>
              <option value="skip">
                {viewMode === "simple"
                  ? "Skip if delayed more than 2 hours"
                  : "Skip runs overdue past 2 hours"}
              </option>
            </select>
          </label>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-mono-ledger cursor-pointer">
          <input
            type="checkbox"
            checked={digestEnabled}
            onChange={(e) => setDigestEnabled(e.target.checked)}
            disabled={!featureEnabled}
            className="h-4 w-4 accent-[var(--ink)]"
          />
          <span>Include this project in Weekly Issue Digest</span>
        </label>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t">
          <LedgerButton
            variant="primary"
            disabled={busy || !featureEnabled || !selectedProjectId}
            onClick={handleSaveSchedule}
          >
            {activeSchedule ? "Update Schedule" : "Enable Schedule"}
          </LedgerButton>

          {activeSchedule && (
            <>
              <LedgerButton
                variant="secondary"
                disabled={busy || !featureEnabled}
                onClick={() => handleTogglePause(!activeSchedule.is_active)}
              >
                {activeSchedule.is_active ? "Pause" : "Resume"}
              </LedgerButton>
              <LedgerButton
                variant="secondary"
                disabled={busy || !featureEnabled}
                onClick={handleRunNow}
              >
                Run Now
              </LedgerButton>
            </>
          )}
        </div>

        {notice && (
          <p role="status" className="font-mono-ledger text-xs text-[var(--ink)] pt-1">
            {notice}
          </p>
        )}
      </section>

      {/* Ruled Calendar Sheet */}
      <section
        aria-labelledby="calendar-sheet-heading"
        className="border bg-[var(--paper)] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
          <h2
            id="calendar-sheet-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            {viewMode === "simple"
              ? `02 // MONTHLY CHECK CALENDAR — ${monthHeading}`
              : `02 // RULED CALENDAR SHEET — ${monthHeading}`}
          </h2>
          <Link
            href="/alerts"
            className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
          >
            Open Alert Logbook →
          </Link>
        </div>

        <div className="grid grid-cols-7 border-t border-l text-center font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="border-r border-b py-1.5 bg-[var(--paper-elevated)]"
            >
              {day}
            </div>
          ))}

          {calendarCells.map((cell, idx) => (
            <div
              key={idx}
              className="border-r border-b min-h-[64px] p-1.5 flex flex-col items-start justify-between text-left"
            >
              <span className="text-[11px] text-[var(--ink-muted)]">
                {cell.day ? String(cell.day).padStart(2, "0") : ""}
              </span>
              {cell.mark === "completed" && (
                <span
                  role="img"
                  title="Completed scheduled audit"
                  className="inline-block w-3.5 h-3.5 bg-[var(--ink)]"
                  aria-label="Completed run"
                />
              )}
              {(cell.mark === "missed" ||
                cell.mark === "skipped" ||
                cell.mark === "overlap_skipped") && (
                <span
                  role="img"
                  title="Missed / skipped slot"
                  className="inline-block w-3.5 h-3.5 border border-[var(--ink)]"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(45deg, var(--ink) 0, var(--ink) 1px, transparent 1px, transparent 3px)",
                  }}
                  aria-label="Missed or skipped run"
                />
              )}
              {cell.mark === "failed" && (
                <span
                  role="img"
                  title="Failed run"
                  className="inline-block w-3.5 h-3.5 rounded-[1px] border border-[var(--signal)] bg-[var(--signal)]"
                  aria-label="Failed run"
                />
              )}
              {cell.mark === "queued" && (
                <span
                  role="img"
                  title="Queued / running"
                  className="inline-block w-3.5 h-3.5 border-2 border-[var(--ink)]"
                  aria-label="Queued run"
                />
              )}
              {cell.mark === "upcoming" && (
                <span
                  role="img"
                  title="Next scheduled slot"
                  className="inline-block w-3.5 h-3.5 border border-dashed border-[var(--ink)]"
                  aria-label="Upcoming scheduled run"
                />
              )}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-5 font-mono-ledger text-[11px] text-[var(--ink-muted)] pt-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 bg-[var(--ink)]" /> Completed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-3 h-3 border border-[var(--ink)]"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(45deg, var(--ink) 0, var(--ink) 1px, transparent 1px, transparent 3px)",
              }}
            />
            Missed / Skipped
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-[1px] border border-[var(--signal)] bg-[var(--signal)]" />{" "}
            Failed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 border border-dashed border-[var(--ink)]" />{" "}
            Next Run
          </span>
        </div>
      </section>
    </div>
  );
}
