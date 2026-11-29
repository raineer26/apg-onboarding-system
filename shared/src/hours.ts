import { formatDateShort, isIsoDate, todayIso } from './format.ts';
import { DEFAULT_WORK_DAYS, WORK_DAYS, type WorkDay, workDayOf } from './workdays.ts';

const DAY_MS = 86_400_000;

function totalMinutes(hours: number): number {
  return Number.isFinite(hours) ? Math.max(0, Math.round(hours * 60)) : 0;
}

/** 384 → "384h 00m", 102.5 → "102h 30m". The style the attendance system uses. */
export function formatHoursMinutes(hours: number): string {
  const minutes = totalMinutes(hours);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** For tight spaces: 164 → "164h", 164.5 → "164h 30m". */
export function formatHoursCompact(hours: number): string {
  const minutes = totalMinutes(hours);
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)}h ${String(rest).padStart(2, '0')}m` : `${Math.floor(minutes / 60)}h`;
}

/** Hours and minutes typed separately, back to decimal hours (rounded to the minute). */
export function hoursFromParts(hours: number, minutes: number): number {
  return Math.round(((Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(minutes) ? minutes : 0))) / 60;
}

function utc(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** The intern's work days, Monday to Friday when none (or none that are real days) are given. */
function daysOf(days: readonly WorkDay[] | undefined): readonly WorkDay[] {
  const valid = (days ?? []).filter((day) => WORK_DAYS.includes(day));
  return valid.length ? [...new Set(valid)] : DEFAULT_WORK_DAYS;
}

/**
 * Work days (Monday to Friday unless given) from `from` to `to`, both included. 0 when `to` is before `from`. Whole
 * weeks are counted at once, so a mistyped year cannot make it walk through centuries day by day.
 */
export function weekdaysBetween(from: string, to: string, workDays?: readonly WorkDay[]): number {
  if (!isIsoDate(from) || !isIsoDate(to)) return 0;
  const days = daysOf(workDays);
  const span = Math.round((utc(to) - utc(from)) / DAY_MS) + 1;
  if (span <= 0) return 0;
  const weeks = Math.floor(span / 7);
  let count = weeks * days.length;
  for (let t = utc(from) + weeks * 7 * DAY_MS; t <= utc(to); t += DAY_MS) {
    if (days.includes(workDayOf(new Date(t).getUTCDay()))) count += 1;
  }
  return count;
}

export interface HoursProgress {
  rendered: number;
  required: number;
  remaining: number;
  /** 0–100 with one decimal, or null when required hours are not set. */
  percent: number | null;
  done: boolean;
  startDate: string | null;
  endDate: string | null;
  /** Weekdays from today to the end date, both included. Null without an end date or once it has passed. */
  weekdaysLeft: number | null;
  /** Hours a weekday needed to finish by the end date. Null when there is nothing to work out. */
  perWeekdayNeeded: number | null;
  /** How far through the internship dates today is, 0–100, or null without both dates. */
  calendarPercent: number | null;
  /** Hours the intern has averaged a weekday since they started (8 until there are a few days to go on). */
  pacePerWeekday: number | null;
  /**
   * When they will likely finish at that pace, counting weekdays from today. End dates are not fixed in advance: they
   * follow how the intern actually reports. Null once done, without required hours, or before a start date.
   */
  projectedEnd: string | null;
  /** The end date to show: the fixed one if HR set it, otherwise the estimate (see `endIsEstimate`). */
  shownEnd: string | null;
  endIsEstimate: boolean;
  /** The day the hours rendered were counted up to, when HR gave it (and it is not in the future); else null. */
  hoursAsOf: string | null;
}

const MAX_DAYS_AHEAD = 2600;

const addDays = (iso: string, days: number) => new Date(utc(iso) + days * DAY_MS).toISOString().slice(0, 10);

/** The date on which `count` more work days will have passed, counting `from` itself if it is a work day. */
function afterWeekdays(from: string, count: number, workDays: readonly WorkDay[]): string {
  // Every 7 days hold the same number of work days, so whole weeks are skipped at once; at most a week is walked.
  const weeks = Math.max(0, Math.floor((count - 1) / workDays.length));
  let date = addDays(from, weeks * 7);
  let left = count - weeks * workDays.length;
  for (;;) {
    if (workDays.includes(workDayOf(new Date(utc(date)).getUTCDay()))) {
      left -= 1;
      if (left <= 0) return date;
    }
    date = addDays(date, 1);
  }
}

export function hoursProgress(
  profile: {
    completedHours: number;
    requiredHours: number;
    startDate: string | null;
    endDate: string | null;
    workDays?: readonly WorkDay[];
    /** The day the hours rendered were counted up to (see InternRecord.hoursAsOf). */
    hoursAsOf?: string | null;
  },
  today: string = todayIso(),
): HoursProgress {
  const days = daysOf(profile.workDays);
  const rendered = Math.max(0, profile.completedHours || 0);
  const required = Math.max(0, profile.requiredHours || 0);
  const remaining = Math.max(0, required - rendered);
  const percent = required ? Math.min(100, Math.round((rendered / required) * 1000) / 10) : null;
  const done = required > 0 && remaining === 0;
  const endDate = profile.endDate && isIsoDate(profile.endDate) ? profile.endDate : null;
  const startDate = profile.startDate && isIsoDate(profile.startDate) ? profile.startDate : null;
  // When the hours were counted up to (that day included). Hours typed in a few days late then do not make the pace
  // look slow or the intern look behind: the work still to do starts the day after. Without it, today stands in.
  const asOf = profile.hoursAsOf && isIsoDate(profile.hoursAsOf) && profile.hoursAsOf <= today ? profile.hoursAsOf : null;
  const nextToWork = asOf ? addDays(asOf, 1) : today;
  const lastCounted = asOf ?? addDays(today, -1);
  const weekdaysLeft = endDate && today <= endDate ? weekdaysBetween(startDate && today < startDate ? startDate : today, endDate, days) : null;
  const daysToWork = endDate && nextToWork <= endDate ? weekdaysBetween(startDate && nextToWork < startDate ? startDate : nextToWork, endDate, days) : 0;
  const perWeekdayNeeded = !done && required && weekdaysLeft && daysToWork ? remaining / daysToWork : null;
  let calendarPercent: number | null = null;
  if (startDate && endDate && utc(endDate) > utc(startDate)) {
    const span = utc(endDate) - utc(startDate);
    const at = asOf ?? today;
    calendarPercent = Math.round(Math.min(1, Math.max(0, (utc(at) - utc(startDate)) / span)) * 1000) / 10;
  }
  // The pace: hours so far over the weekdays since the start, up to the day they were counted (or yesterday, as today
  // is not over yet). With fewer than three weekdays to go on, a full 8-hour day stands in.
  let pacePerWeekday: number | null = null;
  let projectedEnd: string | null = null;
  if (startDate && required && !done) {
    const elapsed = lastCounted >= startDate ? weekdaysBetween(startDate, lastCounted, days) : 0;
    pacePerWeekday = elapsed >= 3 && rendered > 0 ? Math.min(8, rendered / elapsed) : 8;
    // At most about ten years ahead: a slower pace than that says the hours are out of date, not when they will finish.
    const daysNeeded = Math.min(MAX_DAYS_AHEAD, Math.max(1, Math.ceil(remaining / pacePerWeekday)));
    projectedEnd = afterWeekdays(nextToWork < startDate ? startDate : nextToWork, daysNeeded, days);
  }
  const shownEnd = endDate ?? projectedEnd;
  return {
    rendered,
    required,
    remaining,
    percent,
    done,
    startDate,
    endDate,
    weekdaysLeft,
    perWeekdayNeeded,
    calendarPercent,
    pacePerWeekday,
    projectedEnd,
    shownEnd,
    endIsEstimate: !endDate && Boolean(projectedEnd),
    hoursAsOf: asOf,
  };
}

/** The end date as people should read it: "Dec 3, 2026", or "Dec 3, 2026 (est.)" for an estimate; null when there is none. */
export function shownEndText(
  profile: Parameters<typeof hoursProgress>[0],
  format: (iso: string) => string = formatDateShort,
  today: string = todayIso(),
): string | null {
  const progress = hoursProgress(profile, today);
  return progress.shownEnd ? `${format(progress.shownEnd)}${progress.endIsEstimate ? ' (est.)' : ''}` : null;
}
