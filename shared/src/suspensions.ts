import { isIsoDate, todayIso } from './format.ts';
import { WORK_DAY_LABELS, type WorkDay } from './workdays.ts';

// Suspensions: an intern is not allowed in on certain weekdays for a while (HR's rule: after two or three lates), for
// example every Tuesday from Dec 1 to Dec 18. They are rare, so they live on the intern's record and show on the list.

/** The days an intern can be suspended on. */
export const WEEKDAYS: readonly WorkDay[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

export interface Suspension {
  id: number;
  /** The weekdays the intern may not come in, in week order. */
  days: WorkDay[];
  startsOn: string;
  /** The last day of the suspension; null until HR lifts it. */
  endsOn: string | null;
  /** Why, in HR's words (e.g. "3 lates"); may be empty. */
  reason: string;
}

export type SuspensionState = 'upcoming' | 'active' | 'over';

export function suspensionState(suspension: Pick<Suspension, 'startsOn' | 'endsOn'>, today: string = todayIso()): SuspensionState {
  if (today < suspension.startsOn) return 'upcoming';
  return suspension.endsOn !== null && suspension.endsOn < today ? 'over' : 'active';
}

/** Suspensions that are running or still to come, soonest first. */
export function currentSuspensions<S extends Pick<Suspension, 'startsOn' | 'endsOn'>>(list: readonly S[], today: string = todayIso()): S[] {
  return list.filter((item) => suspensionState(item, today) !== 'over').sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

/** "Tuesday", "Tuesday and Friday", "Monday, Wednesday and Friday". */
function listDays(days: readonly WorkDay[]): string {
  const names = days.map((day) => WORK_DAY_LABELS[day].long);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Every Tuesday", "Every Tuesday and Friday". */
export function suspensionDaysText(days: readonly WorkDay[]): string {
  return `Every ${listDays(days)}`;
}

/** "Tue", "Tue, Fri": short, for the Interns list. */
export function suspensionDaysShort(days: readonly WorkDay[]): string {
  return days.map((day) => WORK_DAY_LABELS[day].short).join(', ');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthDay = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

/** "Dec 1 – Dec 18, 2026", "Dec 28, 2026 – Jan 8, 2027", or "from Dec 1, 2026 until lifted". */
export function suspensionDatesText(suspension: Pick<Suspension, 'startsOn' | 'endsOn'>): string {
  const { startsOn, endsOn } = suspension;
  if (!isIsoDate(startsOn)) return '';
  if (!endsOn) return `from ${monthDay(startsOn)}, ${startsOn.slice(0, 4)} until lifted`;
  if (startsOn.slice(0, 4) === endsOn.slice(0, 4)) return `${monthDay(startsOn)} – ${monthDay(endsOn)}, ${endsOn.slice(0, 4)}`;
  return `${monthDay(startsOn)}, ${startsOn.slice(0, 4)} – ${monthDay(endsOn)}, ${endsOn.slice(0, 4)}`;
}

/** "Every Tuesday, Dec 1 – Dec 18, 2026" or "Every Tuesday, from Dec 1, 2026 until lifted". */
export function suspensionText(suspension: Pick<Suspension, 'days' | 'startsOn' | 'endsOn'>): string {
  return `${suspensionDaysText(suspension.days)}, ${suspensionDatesText(suspension)}`;
}
