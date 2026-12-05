export type ScheduleCadence = "daily" | "weekly" | "monthly";
export type MissedRunPolicy = "coalesce_latest" | "skip";

export const DEFAULT_SCHEDULE_TIMEZONE = "Asia/Kolkata";
export const MAX_ACTIVE_SCHEDULES_PER_USER = 10;
export const AUTO_PAUSE_FAILURE_THRESHOLD = 3;
export const MISSED_GRACE_WINDOW_MS = 2 * 60 * 60 * 1000;

export interface ScheduleTimingConfig {
  id: string;
  projectId: string;
  cadence: ScheduleCadence;
  timezone: string;
  runHour: number;
  runMinute: number;
  dayOfWeek: number | null; // 0 = Sun .. 6 = Sat
  dayOfMonth: number | null; // 1 .. 31
  missedRunPolicy: MissedRunPolicy;
  nextRunAt: string | null;
}

export interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sun .. 6 = Sat
}

export interface ComputedSlot {
  slotKey: string;
  scheduledAt: Date;
}

export interface DueEvaluationResult {
  dispatchSlot: ComputedSlot | null;
  skippedSlots: Array<ComputedSlot & { reason: string; status: "missed" | "skipped" }>;
  nextRunAt: Date;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidIanaTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function getLocalDateTimeParts(
  utcDate: Date,
  timeZone: string
): LocalDateTimeParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(utcDate);
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      lookup[part.type] = part.value;
    }
  }

  return {
    year: Number(lookup.year),
    month: Number(lookup.month),
    day: Number(lookup.day),
    hour: Number(lookup.hour) % 24,
    minute: Number(lookup.minute),
    second: Number(lookup.second),
    weekday: WEEKDAY_MAP[lookup.weekday ?? "Sun"] ?? 0,
  };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Converts a wall-clock local date/time in an IANA timezone into its exact UTC Date.
 * Uses iterative fixed-point refinement so +05:30 half-hour offsets and DST transitions resolve accurately.
 */
export function zonedWallClockToUtc(
  local: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
  },
  timeZone: string
): Date {
  let guessMs = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    0,
    0
  );

  for (let i = 0; i < 4; i += 1) {
    const actual = getLocalDateTimeParts(new Date(guessMs), timeZone);
    const desiredAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      0,
      0
    );
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0
    );
    const diffMs = desiredAsUtc - actualAsUtc;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }

  return new Date(guessMs);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatSlotKey(
  projectId: string,
  cadence: ScheduleCadence | "manual",
  utcDate: Date,
  timeZone: string
): string {
  const local = getLocalDateTimeParts(utcDate, timeZone);
  const datePart = `${local.year}-${pad2(local.month)}-${pad2(local.day)}`;
  const timePart = `${pad2(local.hour)}${pad2(local.minute)}`;
  return `${projectId}:${cadence}:${datePart}:${timePart}`;
}

function addLocalDays(
  local: { year: number; month: number; day: number },
  days: number
): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(local.year, local.month - 1, local.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/**
 * Computes the next occurrence strictly after `afterUtc` in `config.timezone`.
 */
export function computeNextScheduledRun(
  config: Pick<
    ScheduleTimingConfig,
    | "projectId"
    | "cadence"
    | "timezone"
    | "runHour"
    | "runMinute"
    | "dayOfWeek"
    | "dayOfMonth"
  >,
  afterUtc: Date
): ComputedSlot {
  const tz = isValidIanaTimeZone(config.timezone)
    ? config.timezone
    : DEFAULT_SCHEDULE_TIMEZONE;
  const localNow = getLocalDateTimeParts(afterUtc, tz);

  if (config.cadence === "daily") {
    for (let offset = 0; offset <= 2; offset += 1) {
      const targetDay = addLocalDays(localNow, offset);
      const candidate = zonedWallClockToUtc(
        {
          ...targetDay,
          hour: config.runHour,
          minute: config.runMinute,
        },
        tz
      );
      if (candidate.getTime() > afterUtc.getTime()) {
        return {
          slotKey: formatSlotKey(config.projectId, "daily", candidate, tz),
          scheduledAt: candidate,
        };
      }
    }
  }

  if (config.cadence === "weekly") {
    const targetDow = config.dayOfWeek ?? 1;
    for (let offset = 0; offset <= 14; offset += 1) {
      const candidateDay = addLocalDays(localNow, offset);
      const candidateUtc = zonedWallClockToUtc(
        {
          ...candidateDay,
          hour: config.runHour,
          minute: config.runMinute,
        },
        tz
      );
      const actualDow = getLocalDateTimeParts(candidateUtc, tz).weekday;
      if (actualDow === targetDow && candidateUtc.getTime() > afterUtc.getTime()) {
        return {
          slotKey: formatSlotKey(config.projectId, "weekly", candidateUtc, tz),
          scheduledAt: candidateUtc,
        };
      }
    }
  }

  // Monthly (with short-month clamping so day 31 runs on Feb 28/29 instead of skipping February)
  const wantedDom = Math.min(31, Math.max(1, config.dayOfMonth ?? 1));
  for (let mOffset = 0; mOffset <= 2; mOffset += 1) {
    const baseMonth = localNow.month - 1 + mOffset;
    const year = localNow.year + Math.floor(baseMonth / 12);
    const month = (baseMonth % 12) + 1;
    const clampedDay = Math.min(wantedDom, daysInMonth(year, month));
    const candidateUtc = zonedWallClockToUtc(
      {
        year,
        month,
        day: clampedDay,
        hour: config.runHour,
        minute: config.runMinute,
      },
      tz
    );
    if (candidateUtc.getTime() > afterUtc.getTime()) {
      return {
        slotKey: formatSlotKey(config.projectId, "monthly", candidateUtc, tz),
        scheduledAt: candidateUtc,
      };
    }
  }

  // Defensive fallback
  const fallback = new Date(afterUtc.getTime() + 24 * 60 * 60 * 1000);
  return {
    slotKey: formatSlotKey(config.projectId, config.cadence, fallback, tz),
    scheduledAt: fallback,
  };
}

/**
 * Evaluates all overdue slots up to `nowUtc` deterministically, preventing duplicate or backfill bursts.
 */
export function evaluateDueSlots(
  config: ScheduleTimingConfig,
  nowUtc: Date
): DueEvaluationResult {
  const tz = isValidIanaTimeZone(config.timezone)
    ? config.timezone
    : DEFAULT_SCHEDULE_TIMEZONE;

  if (!config.nextRunAt) {
    const initialNext = computeNextScheduledRun(config, nowUtc);
    return {
      dispatchSlot: null,
      skippedSlots: [],
      nextRunAt: initialNext.scheduledAt,
    };
  }

  let cursor = new Date(config.nextRunAt);
  if (Number.isNaN(cursor.getTime()) || cursor.getTime() > nowUtc.getTime()) {
    return {
      dispatchSlot: null,
      skippedSlots: [],
      nextRunAt: Number.isNaN(cursor.getTime())
        ? computeNextScheduledRun(config, nowUtc).scheduledAt
        : cursor,
    };
  }

  // Enumerate due nominal occurrences up to nowUtc (bounded to 60 to guard ancient paused rows)
  const dueSlots: ComputedSlot[] = [
    {
      slotKey: formatSlotKey(config.projectId, config.cadence, cursor, tz),
      scheduledAt: cursor,
    },
  ];

  for (let i = 0; i < 60; i += 1) {
    const following = computeNextScheduledRun(config, cursor);
    if (following.scheduledAt.getTime() > nowUtc.getTime()) {
      break;
    }
    dueSlots.push(following);
    cursor = following.scheduledAt;
  }

  const nextRunAfterNow = computeNextScheduledRun(config, nowUtc).scheduledAt;
  const latestDue = dueSlots[dueSlots.length - 1]!;
  const earlierDue = dueSlots.slice(0, -1);

  if (config.missedRunPolicy === "skip") {
    const ageMs = nowUtc.getTime() - latestDue.scheduledAt.getTime();
    if (ageMs > MISSED_GRACE_WINDOW_MS) {
      return {
        dispatchSlot: null,
        skippedSlots: dueSlots.map((slot) => ({
          ...slot,
          status: "skipped" as const,
          reason: "Overdue past 2-hour grace window under missed_run_policy=skip.",
        })),
        nextRunAt: nextRunAfterNow,
      };
    }
  }

  return {
    dispatchSlot: latestDue,
    skippedSlots: earlierDue.map((slot) => ({
      ...slot,
      status: "missed" as const,
      reason:
        "Superseded by newer due occurrence under missed_run_policy=coalesce_latest.",
    })),
    nextRunAt: nextRunAfterNow,
  };
}
