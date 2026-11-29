/** Days of the week an intern reports. Most work Monday to Friday; some work, for example, Saturday to Wednesday. */
export const WORK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type WorkDay = (typeof WORK_DAYS)[number];

export const DEFAULT_WORK_DAYS: readonly WorkDay[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

export const WORK_DAY_LABELS: Record<WorkDay, { short: string; long: string }> = {
  mon: { short: 'Mon', long: 'Monday' },
  tue: { short: 'Tue', long: 'Tuesday' },
  wed: { short: 'Wed', long: 'Wednesday' },
  thu: { short: 'Thu', long: 'Thursday' },
  fri: { short: 'Fri', long: 'Friday' },
  sat: { short: 'Sat', long: 'Saturday' },
  sun: { short: 'Sun', long: 'Sunday' },
};

/** The work day for a JavaScript day number (0 is Sunday). */
export function workDayOf(jsDay: number): WorkDay {
  return WORK_DAYS[(jsDay + 6) % 7];
}

/** Work days in week order without repeats; Monday to Friday when none of them is a day. */
export function tidyWorkDays(days: readonly string[]): WorkDay[] {
  const wanted = new Set(days.map((day) => day.trim().toLowerCase().slice(0, 3)));
  const list = WORK_DAYS.filter((day) => wanted.has(day));
  return list.length ? list : [...DEFAULT_WORK_DAYS];
}

/** Days in week order without repeats; empty when none. */
export function dayList(days: readonly string[]): WorkDay[] {
  const wanted = new Set(days.map((day) => day.trim().toLowerCase().slice(0, 3)));
  return WORK_DAYS.filter((day) => wanted.has(day));
}

/**
 * "Mon–Fri", "Sat–Wed" (a run that goes past Sunday), "Every day", or "Mon, Wed, Fri" when the days are not one run.
 * Empty when no days are recorded (past interns whose HR sheet tab had no Schedule).
 */
export function formatWorkDays(days: readonly WorkDay[]): string {
  const list = dayList(days);
  if (!list.length) return '';
  if (list.length === 7) return 'Every day';
  const has = (index: number) => list.includes(WORK_DAYS[((index % 7) + 7) % 7]);
  const starts = WORK_DAYS.map((_, index) => index).filter((index) => has(index) && !has(index - 1));
  if (starts.length === 1) {
    const start = starts[0];
    let end = start;
    while (has(end + 1) && end + 1 < start + 7) end += 1;
    const first = WORK_DAY_LABELS[WORK_DAYS[start]].short;
    return end === start ? first : `${first}–${WORK_DAY_LABELS[WORK_DAYS[end % 7]].short}`;
  }
  return list.map((day) => WORK_DAY_LABELS[day].short).join(', ');
}

function dayFromWord(word: string): WorkDay | null {
  const starts: [string, WorkDay][] = [
    ['mo', 'mon'],
    ['tu', 'tue'],
    ['we', 'wed'],
    ['th', 'thu'],
    ['fr', 'fri'],
    ['sa', 'sat'],
    ['su', 'sun'],
  ];
  return starts.find(([start]) => word.startsWith(start))?.[1] ?? null;
}

/**
 * Work days as written in the HR sheet: "Mon-Fri", "Mon- Friday", "Tues-Saturday", "Sat-Wednesday" (a run goes past
 * Sunday when it has to), "Monday, Wednesday" or one day. Null when no day can be read.
 */
export function parseWorkDays(text: string): WorkDay[] | null {
  const days = (text.toLowerCase().match(/[a-z]+/g) ?? []).map(dayFromWord).filter((day): day is WorkDay => day !== null);
  if (!days.length) return null;
  if (days.length === 2 && /[-–—]|\bto\b/i.test(text)) {
    const from = WORK_DAYS.indexOf(days[0]);
    const to = WORK_DAYS.indexOf(days[1]);
    const run: WorkDay[] = [];
    for (let index = from; ; index = (index + 1) % 7) {
      run.push(WORK_DAYS[index]);
      if (index === to) break;
    }
    return tidyWorkDays(run);
  }
  return tidyWorkDays(days);
}
