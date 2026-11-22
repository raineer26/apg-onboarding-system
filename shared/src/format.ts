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
