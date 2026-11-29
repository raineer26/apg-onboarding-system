const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const OFFICE_TIME_ZONE = 'Asia/Manila';

/** Today's date in Manila as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: OFFICE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The date `days` days after the given one (before it when negative), as YYYY-MM-DD. */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The office's calendar day (Manila) of a stored timestamp. Timestamps are kept in UTC, eight hours behind, so cutting
 * the date off one shows the day before for anything made before 8 AM.
 */
export function officeDay(timestamp: string): string {
  return todayIso(new Date(timestamp));
}

/** The very end of the office day `days` from today, as a timestamp (Manila keeps +08:00 all year, with no DST). */
export function endOfOfficeDay(days: number, now: Date = new Date()): string {
  return new Date(`${addDaysIso(todayIso(now), days)}T23:59:59.999+08:00`).toISOString();
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function parts(iso: string): { y: number; m: number; d: number } | null {
  if (!isIsoDate(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

/** "2026-06-02" → "June 2, 2026" */
export function formatDateLong(iso: string | null | undefined): string {
  const p = iso ? parts(iso) : null;
  if (!p) return '';
  return `${MONTHS[p.m - 1]} ${p.d}, ${p.y}`;
}

/** "2026-06-02" → "Jun 2, 2026" */
export function formatDateShort(iso: string | null | undefined): string {
  const p = iso ? parts(iso) : null;
  if (!p) return '';
  return `${MONTHS[p.m - 1].slice(0, 3)} ${p.d}, ${p.y}`;
}

export function monthName(iso: string): string {
  const p = parts(iso);
  return p ? MONTHS[p.m - 1] : '';
}

export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** 486 → "486", 486.5 → "486.5" */
export function formatHours(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface NameParts {
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
}

/** "Juan", "Alonzo", "Dela Cruz", "Jr." → "Juan A. Dela Cruz Jr." */
export function formatFullName(name: NameParts): string {
  const middleInitial = name.middleName.trim() ? `${name.middleName.trim().charAt(0).toUpperCase()}.` : '';
  return [name.firstName.trim(), middleInitial, name.lastName.trim(), name.suffix.trim()].filter(Boolean).join(' ');
}

/** "Dela Cruz, Juan A." for sorted lists. */
export function formatSortName(name: NameParts): string {
  const middleInitial = name.middleName.trim() ? ` ${name.middleName.trim().charAt(0).toUpperCase()}.` : '';
  const suffix = name.suffix.trim() ? ` ${name.suffix.trim()}` : '';
  return `${name.lastName.trim()}${suffix}, ${name.firstName.trim()}${middleInitial}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Tidying names typed by hand (for certificates)
// ---------------------------------------------------------------------------------------------------------------

const ROMAN = /^(i{1,3}|iv|vi{0,3}|ix|x)$/i;
const SUFFIX = /^(jr|sr)\.?$/i;
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

/** "o'brien-smith" -> "O'Brien-Smith": a capital after the start, a hyphen or an apostrophe. */
function capitalize(word: string): string {
  return word.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_match, before: string, letter: string) => before + letter.toUpperCase());
}

/**
 * Tidies a name or title typed by hand:
 * - always: trims, and turns runs of spaces into one;
 * - `person` (someone's name): typed all in small letters or all in capitals, every word gets its capital. Otherwise
 *   only the slips are fixed: a word in capitals ("SANTOS") and a first or last name in small letters get their
 *   capital, while a small word in the middle ("dela") and mixed capitals ("McDonald") stay as typed. Suffixes and
 *   roman numerals come out right (Jr., Sr., III), and a middle initial gets its dot ("juan s dela cruz" ->
 *   "Juan S. Dela Cruz");
 * - `title` (a group, team, award or event): only when typed all in small letters, capitalizes each word except
 *   small ones ("best team of the year" -> "Best Team of the Year"), since capitals in a title are often meant (IT, APG).
 */
export function tidyName(text: string, kind: 'person' | 'title' = 'person'): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(clean)) return clean;
  const allLower = clean === clean.toLowerCase();
  const allUpper = clean === clean.toUpperCase();
  const words = clean.split(' ');
  if (kind === 'title') {
    if (!allLower) return clean;
    return words.map((word, index) => (index > 0 && SMALL_WORDS.has(word) ? word : capitalize(word))).join(' ');
  }
  return words
    .map((word, index) => {
      const first = index === 0;
      const last = index === words.length - 1;
      if (!first && last && SUFFIX.test(word)) return `${word.charAt(0).toUpperCase()}${word.charAt(1).toLowerCase()}.`;
      // Roman numerals only after a first and a last name ("Juan Cruz III", not "Nguyen Vi").
      if (words.length >= 3 && last && ROMAN.test(word) && word.length > 1) return word.toUpperCase();
      // A single letter between other names is a middle initial.
      if (/^\p{L}\.?$/u.test(word) && !first && !last) return `${word.charAt(0).toUpperCase()}.`;
      if (allLower || allUpper) return capitalize(word);
      const letters = word.replace(/\P{L}/gu, '');
      if (letters.length > 1 && letters === letters.toUpperCase()) return capitalize(word);
      if ((first || last) && letters === letters.toLowerCase()) return capitalize(word);
      return word;
    })
    .join(' ');
}

/** Names joined the way a sentence lists them: "A", "A and B", "A, B, and C". */
export function joinNames(names: string[], bold = false): string {
  const list = names.map((name) => (bold ? `**${name}**` : name));
  if (list.length <= 2) return list.join(' and ');
  return `${list.slice(0, -1).join(', ')}, and ${list[list.length - 1]}`;
}
