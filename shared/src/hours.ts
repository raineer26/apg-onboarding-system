import { isIsoDate, todayIso } from './format.ts';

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

/** Monday-to-Friday days from `from` to `to`, both included. 0 when `to` is before `from`. */
export function weekdaysBetween(from: string, to: string): number {
  if (!isIsoDate(from) || !isIsoDate(to)) return 0;
  let count = 0;
  for (let t = utc(from); t <= utc(to); t += DAY_MS) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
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
}

export function hoursProgress(
  profile: { completedHours: number; requiredHours: number; startDate: string | null; endDate: string | null },
  today: string = todayIso(),
): HoursProgress {
  const rendered = Math.max(0, profile.completedHours || 0);
  const required = Math.max(0, profile.requiredHours || 0);
  const remaining = Math.max(0, required - rendered);
  const percent = required ? Math.min(100, Math.round((rendered / required) * 1000) / 10) : null;
  const done = required > 0 && remaining === 0;
  const endDate = profile.endDate && isIsoDate(profile.endDate) ? profile.endDate : null;
  const startDate = profile.startDate && isIsoDate(profile.startDate) ? profile.startDate : null;
  const weekdaysLeft = endDate && today <= endDate ? weekdaysBetween(startDate && today < startDate ? startDate : today, endDate) : null;
  const perWeekdayNeeded = !done && required && weekdaysLeft ? remaining / weekdaysLeft : null;
  let calendarPercent: number | null = null;
  if (startDate && endDate && utc(endDate) > utc(startDate)) {
    const span = utc(endDate) - utc(startDate);
    calendarPercent = Math.round(Math.min(1, Math.max(0, (utc(today) - utc(startDate)) / span)) * 1000) / 10;
  }
  return { rendered, required, remaining, percent, done, startDate, endDate, weekdaysLeft, perWeekdayNeeded, calendarPercent };
}
