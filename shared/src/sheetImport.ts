import { type NameParts, formatDateShort, isIsoDate, tidyName } from './format.ts';
import type { RequirementKey } from './requirements.ts';
import { EMPLOYEE_ID_PATTERN, type InternOutcome, normalizeEmployeeId } from './types.ts';
import { type WorkDay, parseWorkDays } from './workdays.ts';

/**
 * Reading HR's intern spreadsheet (the Google Sheet downloaded as .xlsx): one tab per batch ("BATCH 7"), row 1 holds
 * the headers, which vary from tab to tab. These functions only read values; the server matches the rows against
 * the interns already in Onboard and saves them. Other tabs (such as the cleaners' roster) are not read. Nothing in a
 * batch tab is dropped: a value that cannot be read is kept word for word in the intern's remarks.
 */

// ---------------------------------------------------------------------------------------------------------------
// What the server sends back (preview and import)
// ---------------------------------------------------------------------------------------------------------------

/** new: will be added; match: already here (only empty fields are filled in); review: not imported; skipped: empty row. */
export type SheetRowStatus = 'new' | 'match' | 'review' | 'skipped';

export interface SheetImportRow {
  batch: number;
  /** The row number in the spreadsheet tab. */
  row: number;
  status: SheetRowStatus;
  /** The name as read and tidied ("Juan A. Dela Cruz"); for a skipped row, why it was skipped. */
  name: string;
  employeeId: string;
  outcome: InternOutcome;
  /** Where the outcome came from: the Notes/Remarks column, or the row's colour (the tab's legend). */
  outcomeFrom: 'remarks' | 'colour' | null;
  /** The intern it matches, or (after importing) the record made for it. */
  internId: number | null;
  /** For a match or an APG ID clash: the name on the record here. */
  existingName: string | null;
  matchedBy: 'id' | 'name' | null;
  /** For a match: what importing fills in, in plain words ("Batch 7", "Med Cert: physical copy in Sep 9, 2026"). */
  fills: string[];
  /** For a match: where the sheet and the record disagree. Listed only; the record is not changed. */
  differences: string[];
  /** In plain words. For "review" rows, why the row is not imported; otherwise what to check (kept in remarks). */
  problems: string[];
  /** The remarks the intern gets: all of them for a new intern; for a match, what is added after theirs. */
  remarks: string;
  /** A new intern whose internship has ended (an outcome is set) goes to the archive. */
  archive: boolean;
}

export interface SheetBatchTotals {
  batch: number;
  /** The tab's name, tidied ("BATCH 7"). */
  tab: string;
  new: number;
  match: number;
  review: number;
  skipped: number;
}

/** known: a school already here; alias: an abbreviation written out; similar: a typing slip fixed; new: kept as typed. */
export type SchoolMatchHow = 'known' | 'alias' | 'similar' | 'new' | 'course';

export interface SheetSchoolMatch {
  typed: string;
  /** The school saved; empty when the cell held a course instead. */
  used: string;
  how: SchoolMatchHow;
  count: number;
}

export interface SheetImportReport {
  rows: SheetImportRow[];
  batches: SheetBatchTotals[];
  schools: SheetSchoolMatch[];
  skippedTabs: { name: string; reason: string }[];
  /** Outcomes read from row colours (when Notes/Remarks is empty), and rows whose colour says something else. */
  colour: { completed: number; incomplete: number; terminated: number; disagree: number };
  totals: {
    new: number;
    match: number;
    /** Matches with something to fill in. */
    fill: number;
    review: number;
    skipped: number;
    /** New interns that go to the archive. */
    archive: number;
  };
  applied: boolean;
  /** Where the backup made before importing was saved. */
  backup: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Cells and dates
// ---------------------------------------------------------------------------------------------------------------

/** One cell as read from the .xlsx: text, a number (dates are Excel serial numbers), or null when empty. */
export type SheetCell = string | number | null;

export interface SheetTab {
  name: string;
  /** Rows that have cells, with their row number in the tab (row 1 is the headers), and each cell's fill colour (ARGB, "FFF6B26B"). */
  rows: { row: number; cells: SheetCell[]; fills?: (string | null)[] }[];
}

const cellText = (value: SheetCell | undefined): string => (value === null || value === undefined ? '' : String(value).replace(/\s+/g, ' ').trim());

const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const iso = (y: number, m: number, d: number): string | null => {
  const text = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(text) ? text : null;
};

/** Internship dates fall in these years; anything else is a slip (or not a date at all). */
const inRange = (date: string | null): string | null => (date && Number(date.slice(0, 4)) >= 2000 && Number(date.slice(0, 4)) <= 2100 ? date : null);

/** An Excel date number as YYYY-MM-DD: 46204 is 2026-07-01. `date1904` for workbooks made with the 1904 date system. */
export function excelSerialDate(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial)) return null;
  const days = Math.floor(serial) + (date1904 ? 1462 : 0);
  if (days < 61) return null; // before March 1900, where Excel's dates are off by one: never an internship date
  return new Date(Date.UTC(1899, 11, 30) + days * 86_400_000).toISOString().slice(0, 10);
}

function monthOf(word: string): number | null {
  const lower = word.toLowerCase();
  if (lower.length < 3) return null;
  const index = FULL_MONTHS.findIndex((month) => month.startsWith(lower));
  return index >= 0 ? index + 1 : null;
}

/**
 * A date as written in the sheet, or null. Reads Excel date numbers, "11/12/2025" and "05-12-2026" (month first,
 * unless the first number is over 12), "Sept. 9 2026", "Sept 14, 2026", "9 Sept 2026" and "2026-09-09". `bad` is set
 * when the cell holds something that is not a real date ("70-03-2026", "111/12/2025").
 */
export function parseSheetDate(value: SheetCell, date1904 = false): { date: string | null; bad: boolean } {
  if (typeof value === 'number') {
    const date = inRange(excelSerialDate(value, date1904));
    return { date, bad: !date };
  }
  const text = cellText(value);
  if (!text) return { date: null, bad: false };
  let date: string | null = null;
  let match: RegExpExecArray | null;
  if (/^\d{5}(\.\d+)?$/.test(text)) date = excelSerialDate(Number(text), date1904);
  else if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text))) date = iso(Number(match[1]), Number(match[2]), Number(match[3]));
  else if ((match = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(text))) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    date = first > 12 ? iso(Number(match[3]), second, first) : iso(Number(match[3]), first, second);
  } else if ((match = /^([a-z]+)\.?\s*(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})$/i.exec(text))) {
    const month = monthOf(match[1]);
    date = month ? iso(Number(match[3]), month, Number(match[2])) : null;
  } else if ((match = /^(\d{1,2})(?:st|nd|rd|th)?\s*([a-z]+)\.?\s*,?\s*(\d{4})$/i.exec(text))) {
    const month = monthOf(match[2]);
    date = month ? iso(Number(match[3]), month, Number(match[1])) : null;
  }
  date = inRange(date);
  return { date, bad: !date };
}

/** A cell as it reads in the sheet, for keeping it word for word: text as typed; a date number as the date it shows. */
function shownText(value: SheetCell, date1904: boolean): string {
  if (typeof value === 'number') {
    const date = excelSerialDate(value, date1904);
    return date && Number(date.slice(0, 4)) >= 2000 ? formatDateShort(date) : String(value);
  }
  return cellText(value);
}

// ---------------------------------------------------------------------------------------------------------------
// Names and APG IDs
// ---------------------------------------------------------------------------------------------------------------

const SUFFIX_WORD = /^(jr|sr)\.?$|^(ii|iii|iv)$/i;
/** Words that belong to the last name after them: "Dela Cruz", "De Los Santos", "San Jose". */
const PARTICLES = new Set(['de', 'del', 'dela', 'della', 'delos', 'da', 'di', 'dos', 'du', 'la', 'las', 'los', 'san', 'santa', 'santo', 'sta', 'sto', 'van', 'von']);

function suffixOf(word: string): string {
  const raw = word.replace(/\.$/, '').toLowerCase();
  return raw === 'jr' ? 'Jr.' : raw === 'sr' ? 'Sr.' : raw.toUpperCase();
}

/**
 * Splits a name written in one cell: a suffix (Jr., Sr., II, III, IV) and a single-letter middle initial are taken
 * off, the last word is the last name (with "Dela", "De Los", "San" and the like in front of it kept with it), and the
 * rest is the first name ("John Paul"). "CRUZ, JUAN A." (last name first) works too. Capitals and spaces are tidied.
 * `oneWord` is set when there is only one word, which cannot be split into a first and a last name.
 */
export function splitSheetName(value: SheetCell): NameParts & { oneWord: boolean } {
  let text = cellText(value).replace(/^[,\s]+|[,\s]+$/g, '');
  let lastFirst = '';
  const comma = text.indexOf(',');
  if (comma > 0) {
    const before = text.slice(0, comma).trim();
    const after = text.slice(comma + 1).replace(/,/g, ' ').trim();
    if (SUFFIX_WORD.test(after)) text = `${before} ${after}`;
    else if (after) {
      lastFirst = before;
      text = after;
    } else text = before;
  }
  // Tidied as one name, so "JUAN A. DELA CRUZ JR." reads "Juan A. Dela Cruz Jr." (capitals, initials, suffixes).
  const tokens = tidyName(lastFirst ? `${text} ${lastFirst}` : text, 'person').split(' ').filter(Boolean);
  let lastName = '';
  if (lastFirst) {
    const count = lastFirst.split(' ').filter(Boolean).length;
    lastName = tokens.splice(tokens.length - count, count).join(' ');
  }
  let suffix = '';
  if (!lastName && tokens.length > 2 && SUFFIX_WORD.test(tokens[tokens.length - 1])) suffix = suffixOf(tokens.pop()!);
  if (lastName && tokens.length > 1 && SUFFIX_WORD.test(tokens[tokens.length - 1])) suffix = suffixOf(tokens.pop()!);
  if (!lastName) {
    if (tokens.length <= 1) return { firstName: tokens[0] ?? '', middleName: '', lastName: '', suffix, oneWord: true };
    lastName = tokens.pop()!;
    while (tokens.length > 1 && PARTICLES.has(tokens[tokens.length - 1].toLowerCase().replace(/\.$/, ''))) lastName = `${tokens.pop()} ${lastName}`;
  }
  let middleName = '';
  if (tokens.length > 1 && /^\p{L}\.?$/u.test(tokens[tokens.length - 1])) middleName = `${tokens.pop()!.charAt(0).toUpperCase()}.`;
  if (!tokens.length) return { firstName: lastName, middleName, lastName: '', suffix, oneWord: true };
  return { firstName: tokens.join(' '), middleName, lastName, suffix, oneWord: false };
}

/** An APG ID written as "APG-2025-012", "APG - 2025 012" or "APG 2025 012"; `bad` holds the text when it is not one. */
export function parseSheetEmployeeId(value: SheetCell): { employeeId: string; bad: string | null } {
  const text = cellText(value);
  if (!text) return { employeeId: '', bad: null };
  const id = normalizeEmployeeId(text);
  return EMPLOYEE_ID_PATTERN.test(id) ? { employeeId: id, bad: null } : { employeeId: '', bad: text };
}

// ---------------------------------------------------------------------------------------------------------------
// Schools
// ---------------------------------------------------------------------------------------------------------------

/** Abbreviations HR uses in the sheet, written out. Keys are the letters and digits only, in small letters. */
export const SCHOOL_ALIASES: Readonly<Record<string, string>> = {
  icct: 'ICCT Colleges',
  pup: 'Polytechnic University of the Philippines',
  jru: 'Jose Rizal University',
  plv: 'Pamantasan ng Lungsod ng Valenzuela',
  bulsu: 'Bulacan State University',
  updiliman: 'University of the Philippines Diliman',
};

const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const spaced = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A course or department typed where the school goes ("Psychology/HR", "BS Information Technology"). */
export function looksLikeCourse(text: string): boolean {
  return /\//.test(text) || /^(bs|psychology|hr|it)\b/i.test(text) || /^bs(it|cs|ba|is|ed|hm|tm|ce|ee|ie|me|psych)\b/i.test(text);
}

/** Edit distance where swapping two letters next to each other counts once ("Univeristy" is one slip from "University"). */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Close enough to be a typing slip: one slip in a name of 8+ letters, two in one of 14+. Campus names stay apart. */
function slipOf(typed: string, name: string): boolean {
  const a = spaced(typed);
  const b = spaced(name);
  if (a === b) return true;
  const longest = Math.max(a.length, b.length);
  const distance = editDistance(a, b);
  return (distance <= 1 && longest >= 8) || (distance <= 2 && longest >= 14);
}

export interface SchoolChoice {
  school: string;
  course: string;
  how: SchoolMatchHow | null;
}

/**
 * Picks the school name to save for each school as typed in the sheet, against the names already here (the school
 * directory and interns' profiles): an abbreviation in SCHOOL_ALIASES is written out, a name that differs only in
 * capitals, spaces or dots uses the spelling here, and a typing slip of a known name (or of an alias's full name) is
 * fixed. Anything else, campus names included ("University of Rizal System - Morong Campus"), is kept as typed. A
 * course typed where the school goes is returned as the course.
 */
export function schoolMatcher(known: readonly string[]): (typed: SheetCell) => SchoolChoice {
  const byKey = new Map<string, string>();
  for (const name of known) {
    const clean = cellText(name);
    if (clean && !byKey.has(compact(clean))) byKey.set(compact(clean), clean);
  }
  const aliasByKey = new Map<string, string>();
  for (const [key, name] of Object.entries(SCHOOL_ALIASES)) {
    aliasByKey.set(key, name);
    aliasByKey.set(compact(name), name);
  }
  const candidates = [...new Set([...byKey.values(), ...Object.values(SCHOOL_ALIASES)])];
  const seen = new Map<string, SchoolChoice>();
  const resolve = (name: string) => byKey.get(compact(name)) ?? name;

  return (typed) => {
    const clean = cellText(typed);
    if (!clean) return { school: '', course: '', how: null };
    if (looksLikeCourse(clean)) return { school: '', course: clean, how: 'course' };
    const key = compact(clean);
    if (!key) return { school: '', course: '', how: null };
    const knownName = byKey.get(key);
    if (knownName) return { school: knownName, course: '', how: 'known' };
    const alias = aliasByKey.get(key);
    if (alias) return { school: resolve(alias), course: '', how: 'alias' };
    const earlier = seen.get(key);
    if (earlier) return earlier;
    const close = candidates.filter((name) => slipOf(clean, name));
    const choice: SchoolChoice = close.length === 1 ? { school: resolve(close[0]), course: '', how: 'similar' } : { school: clean, course: '', how: 'new' };
    seen.set(key, choice);
    return choice;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Remarks, row colours, documents, requirement columns
// ---------------------------------------------------------------------------------------------------------------

/**
 * The outcome in "Notes/Remarks": "Completed", "complete/volunteer" (completed, with the remark "Volunteer"), "inc" or
 * "incomplete", "terminated". Any other text is kept as a remark with no outcome.
 */
export function parseSheetRemarks(value: SheetCell): { outcome: InternOutcome; remarks: string } {
  const text = cellText(value);
  if (!text) return { outcome: '', remarks: '' };
  const match = /^(completed?|incomplete|inc|terminated)\b\.?\s*(?:[/,;:–—-]\s*)?(.*)$/i.exec(text);
  if (!match) return { outcome: '', remarks: text };
  const word = match[1].toLowerCase();
  const outcome: InternOutcome = word.startsWith('complete') ? 'completed' : word === 'terminated' ? 'terminated' : 'incomplete';
  const rest = match[2].trim();
  return { outcome, remarks: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : '' };
}

/** Remarks put together from parts, one sentence each: "Volunteer. Marked Terminated by colour in the HR sheet." */
export function joinRemarks(parts: readonly string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((text, part) => (text ? `${text}${/[.!?]$/.test(text) ? '' : '.'} ${part}` : part), '');
}

const OUTCOME_WORD: Record<Exclude<InternOutcome, ''>, string> = { completed: 'Completed', incomplete: 'Incomplete', terminated: 'Terminated' };

/** The legend some tabs have under the interns: a coloured cell per outcome ("COMPLETED", "INCOMPLETE REQUIREMENTS"). */
const LEGEND_WORD = /^(completed?|incomplete(?: requirements?)?|inc|terminated|on-?going|legend|volunteers?)$/i;

function legendOutcome(word: string): InternOutcome {
  const lower = word.toLowerCase();
  if (lower.startsWith('complete')) return 'completed';
  if (lower.startsWith('inc')) return 'incomplete';
  if (lower === 'terminated') return 'terminated';
  return '';
}

/** Hue (0–360) and saturation (0–1) of an ARGB colour such as "FFF6B26B"; null for a theme colour or no colour. */
function hueOf(argb: string | null | undefined): { hue: number; saturation: number } | null {
  const hex = /^(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(argb ?? '')?.[1];
  if (!hex) return null;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;
  if (delta) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  return { hue: (hue + 360) % 360, saturation };
}

const colourKey = (argb: string | null | undefined) => (argb ? argb.toUpperCase().slice(-6) : '');

/** A requirement column's cell: the day the physical copy came in, "N/A" (not needed), empty, or something else. */
export type SheetRequirementCell =
  | { kind: 'empty' }
  | { kind: 'date'; date: string }
  | { kind: 'not_needed' }
  | { kind: 'bad'; text: string; future: string | null };

export function parseRequirementCell(value: SheetCell, today: string, date1904 = false): SheetRequirementCell {
  const text = cellText(value);
  if (!text) return { kind: 'empty' };
  if (/^n\.?\s*\/?\s*a\.?$/i.test(text)) return { kind: 'not_needed' };
  const { date } = parseSheetDate(value, date1904);
  if (!date) return { kind: 'bad', text, future: null };
  if (date > today) return { kind: 'bad', text, future: date };
  return { kind: 'date', date };
}

/** Looks like a date even if it cannot be read as one: "002/19/2026", "70-03-2026", "Sept. 14 2027". */
const DATE_LIKE = /\d{1,4}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}|[a-z]{3,}\.?\s*\d{1,2},?\s+\d{4}/i;

/** The requirement columns (from Batch 5) and the checklist item each one fills. */
export const SHEET_REQUIREMENT_COLUMNS: readonly { key: RequirementKey; label: string; variant: string | null; headers: readonly string[] }[] = [
  { key: 'endorsement_letter', label: 'Endorsement letter', variant: null, headers: ['endoresementletter', 'endorsementletter', 'endorsement', 'recommendationletter'] },
  { key: 'medical_certificate', label: 'Med Cert', variant: null, headers: ['medcert', 'medicalcertificate', 'medical'] },
  { key: 'clearance', label: 'Police Clearance', variant: 'police', headers: ['policeclearance'] },
  { key: 'clearance', label: 'NBI Clearance', variant: 'nbi', headers: ['nbiclearance', 'nbi'] },
  { key: 'mou', label: 'MOA', variant: null, headers: ['moa', 'mou'] },
];

type Column = 'name' | 'school' | 'startDate' | 'endDate' | 'hours' | 'documents' | 'remarks' | 'schedule' | 'employeeId';

const COLUMN_HEADERS: Record<Column, readonly string[]> = {
  name: ['name', 'fullname', 'nameofintern'],
  school: ['school', 'university', 'schooluniversity'],
  startDate: ['startdate', 'start'],
  endDate: ['enddate', 'end'],
  hours: ['totalhoursrendered', 'totalhours', 'hoursrendered', 'requiredhours'],
  documents: ['documentsissuedproofofcompletion', 'documentsissued'],
  remarks: ['notesremarks', 'remarks', 'notes'],
  schedule: ['schedule'],
  employeeId: ['serialnumber', 'idnumber', 'apgid', 'employeeid'],
};

/** The batch number in a tab's name ("BATCH  7", "Batch 5  "), or null for any other tab. */
export function batchOfTab(name: string): number | null {
  const match = /^\s*batch\s*(\d{1,4})\s*$/i.exec(name);
  return match ? Number(match[1]) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The whole workbook
// ---------------------------------------------------------------------------------------------------------------

export interface SheetRowData {
  tab: string;
  batch: number;
  row: number;
  kind: 'intern' | 'blank' | 'legend';
  /** The tidied full name ("Juan A. Dela Cruz Jr."); for a skipped row, why it was skipped. */
  name: string;
  person: NameParts;
  employeeId: string;
  school: string;
  course: string;
  startDate: string | null;
  endDate: string | null;
  requiredHours: number;
  /** Null when the tab has no Schedule or the cell is empty or unreadable. */
  workDays: WorkDay[] | null;
  outcome: InternOutcome;
  outcomeFrom: 'remarks' | 'colour' | null;
  /** The row's colour says another outcome than its remarks (noted in the remarks). */
  colourDisagrees: boolean;
  /** Remarks in parts, in order: the remark itself and notes such as "Marked Terminated by colour in the HR sheet". */
  notes: string[];
  /** Values that could not be used, word for word with their column ("Med Cert \"002/19/2026\""), kept in remarks. */
  leftOut: string[];
  /** "Documents Issued" says a certificate was given. */
  certificate: boolean;
  /**
   * Checklist items from the requirement columns: `received` when the paper came in (`receivedOn` its day, or null
   * when the cell's date cannot be read), or `notNeeded` for N/A.
   */
  requirements: { key: RequirementKey; label: string; variant: string | null; received: boolean; receivedOn: string | null; notNeeded: boolean }[];
  /** What to check, in plain words. */
  problems: string[];
  /** Why the row cannot be imported as it is. */
  blockers: string[];
}

/** The parts of an intern's remarks: their notes, then the values that could not be used. */
export function remarkParts(notes: readonly string[], leftOut: readonly string[]): string[] {
  return [...notes, leftOut.length ? `From the HR sheet: ${leftOut.join('; ')}` : ''].filter(Boolean);
}

export interface ParsedSheet {
  rows: SheetRowData[];
  skippedTabs: { name: string; reason: string }[];
  schools: SheetSchoolMatch[];
  /** Each batch tab, tidied ("BATCH 7"), by batch number. */
  tabs: { batch: number; tab: string }[];
}

const quote = (text: string) => `“${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`;

function emptyRow(tab: string, batch: number, row: number, kind: SheetRowData['kind'], name = ''): SheetRowData {
  return {
    tab,
    batch,
    row,
    kind,
    name,
    person: { firstName: '', middleName: '', lastName: '', suffix: '' },
    employeeId: '',
    school: '',
    course: '',
    startDate: null,
    endDate: null,
    requiredHours: 0,
    workDays: null,
    outcome: '',
    outcomeFrom: null,
    colourDisagrees: false,
    notes: [],
    leftOut: [],
    certificate: false,
    requirements: [],
    problems: [],
    blockers: [],
  };
}

/**
 * Reads every batch tab into rows. Other tabs (the cleaners' roster among them) are listed in `skippedTabs`. `today` is used
 * to catch requirement dates typed with the wrong year; `knownSchools` are the school names already here.
 *
 * From Batch 7 on, a legend under the interns gives each outcome a colour, and an intern's row (or NAME cell) is
 * filled with it. The colour is the outcome when Notes/Remarks is empty; when both are there and disagree, the
 * remarks win and the colour is noted in the remarks. A fill close to a legend colour (a lighter orange) counts only
 * when the rows filled with it mostly say the same in their remarks.
 */
export function parseInternSheet(
  tabs: readonly SheetTab[],
  options: { today: string; knownSchools: readonly string[]; date1904?: boolean },
): ParsedSheet {
  const date1904 = options.date1904 ?? false;
  const matchSchool = schoolMatcher(options.knownSchools);
  const schoolCounts = new Map<string, SheetSchoolMatch>();
  const skippedTabs: ParsedSheet['skippedTabs'] = [];
  const rows: SheetRowData[] = [];
  const tabList: ParsedSheet['tabs'] = [];

  for (const tab of tabs) {
    const tabName = tab.name.replace(/\s+/g, ' ').trim();
    const batch = batchOfTab(tab.name);
    if (batch === null) {
      skippedTabs.push({ name: tabName, reason: 'Not a batch tab' });
      continue;
    }
    const header = tab.rows.find((row) => row.row === 1);
    const columns = new Map<Column, number>();
    const requirementColumns: { index: number; def: (typeof SHEET_REQUIREMENT_COLUMNS)[number] }[] = [];
    (header?.cells ?? []).forEach((cell, index) => {
      const key = compact(cellText(cell));
      if (!key) return;
      const column = (Object.keys(COLUMN_HEADERS) as Column[]).find(
        (name) => COLUMN_HEADERS[name].includes(key) || (name === 'documents' && key.startsWith('documentsissued')),
      );
      if (column) {
        if (!columns.has(column)) columns.set(column, index);
        return;
      }
      const def = SHEET_REQUIREMENT_COLUMNS.find((item) => item.headers.includes(key));
      if (def && !requirementColumns.some((item) => item.def.key === def.key)) requirementColumns.push({ index, def });
    });
    if (!columns.has('name')) {
      skippedTabs.push({ name: tabName, reason: 'No NAME column in row 1' });
      continue;
    }
    tabList.push({ batch, tab: tabName });
    const nameColumn = columns.get('name')!;
    const width = header?.cells.length ?? 0;

    const filled = (cells: SheetCell[]) => cells.some((cell) => cellText(cell) !== '');
    const dataRows = tab.rows.filter((row) => row.row > 1 && filled(row.cells));
    const lastRow = dataRows.reduce((last, row) => Math.max(last, row.row), 1);
    const byNumber = new Map(dataRows.map((row) => [row.row, row]));
    const isLegend = (row: SheetTab['rows'][number]) =>
      LEGEND_WORD.test(cellText(row.cells[nameColumn])) && row.cells.every((cell, index) => index === nameColumn || cellText(cell) === '');

    // The legend: each outcome's colour, and whether "incomplete" means incomplete requirements.
    const legend = new Map<string, InternOutcome>();
    let incompleteRequirements = false;
    for (const row of dataRows.filter(isLegend)) {
      const word = cellText(row.cells[nameColumn]);
      const outcome = legendOutcome(word);
      if (outcome === 'incomplete' && /requirement/i.test(word)) incompleteRequirements = true;
      const fill = colourKey(row.fills?.[nameColumn]);
      if (outcome && fill) legend.set(fill, outcome);
    }
    // The fill a row carries: its NAME cell's, or the one most of its cells have.
    const rowFill = (row: SheetTab['rows'][number]): string => {
      const fills = (row.fills ?? []).slice(0, width).map(colourKey);
      const nameFill = fills[nameColumn] ?? '';
      if (legend.size && nameFill && nameFill !== 'FFFFFF') return nameFill;
      const counts = new Map<string, number>();
      for (const fill of fills) if (fill && fill !== 'FFFFFF') counts.set(fill, (counts.get(fill) ?? 0) + 1);
      const [best, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
      return count >= Math.max(3, Math.ceil(width / 2)) ? best : nameFill;
    };
    // Fills close to a legend colour (same hue, lighter or darker) count when the rows' own remarks mostly agree.
    const colourOf = new Map<string, InternOutcome>(legend);
    if (legend.size) {
      const evidence = new Map<string, { candidate: InternOutcome; agree: number; total: number }>();
      for (const row of dataRows.filter((item) => !isLegend(item))) {
        const fill = rowFill(row);
        if (!fill || legend.has(fill)) continue;
        const shade = hueOf(fill);
        if (!shade || shade.saturation < 0.3) continue;
        let candidate: InternOutcome = '';
        let nearest = 21;
        for (const [legendFill, outcome] of legend) {
          const legendShade = hueOf(legendFill);
          if (!legendShade) continue;
          const apart = Math.min(Math.abs(shade.hue - legendShade.hue), 360 - Math.abs(shade.hue - legendShade.hue));
          if (apart < nearest) {
            nearest = apart;
            candidate = outcome;
          }
        }
        if (!candidate) continue;
        const said = columns.has('remarks') ? parseSheetRemarks(row.cells[columns.get('remarks')!] ?? null).outcome : '';
        const entry = evidence.get(fill) ?? { candidate, agree: 0, total: 0 };
        if (said) {
          entry.total += 1;
          if (said === candidate) entry.agree += 1;
        }
        evidence.set(fill, entry);
      }
      for (const [fill, entry] of evidence) if (entry.agree >= 2 && entry.agree / entry.total >= 0.75) colourOf.set(fill, entry.candidate);
    }

    for (let number = 2; number <= lastRow; number += 1) {
      const source = byNumber.get(number);
      if (!source) {
        rows.push(emptyRow(tabName, batch, number, 'blank', 'Empty row'));
        continue;
      }
      const { cells } = source;
      const get = (column: Column): SheetCell => {
        const index = columns.get(column);
        return index === undefined ? null : (cells[index] ?? null);
      };
      const nameText = cellText(get('name'));
      if (isLegend(source)) {
        rows.push(emptyRow(tabName, batch, number, 'legend', `Legend: ${nameText}`));
        continue;
      }

      const data = emptyRow(tabName, batch, number, 'intern');
      const { problems, blockers, leftOut } = data;
      const keep = (label: string, value: SheetCell) => leftOut.push(`${label} "${shownText(value, date1904)}"`);

      // Name
      const person = splitSheetName(nameText);
      data.person = {
        firstName: person.firstName.slice(0, 80),
        middleName: person.middleName.slice(0, 80),
        lastName: person.lastName.slice(0, 80),
        suffix: person.suffix,
      };
      data.name = [person.firstName, person.middleName, person.lastName, person.suffix].filter(Boolean).join(' ');
      if (!nameText) blockers.push('The name is empty.');
      else if (person.oneWord) blockers.push(`The name ${quote(nameText)} has one word only. Write the first and last name in the sheet.`);

      // APG ID
      const id = parseSheetEmployeeId(get('employeeId'));
      data.employeeId = id.employeeId;
      if (id.bad) {
        problems.push(`The APG ID ${quote(id.bad)} is not written like APG-2026-108, so it is kept in the remarks.`);
        keep('APG ID', get('employeeId'));
      }

      // School (or a course typed where the school goes)
      const schoolText = cellText(get('school'));
      const school = matchSchool(schoolText);
      data.school = school.school.slice(0, 160);
      data.course = school.course.slice(0, 160);
      if (school.how === 'course') problems.push(`School ${quote(schoolText)} looks like a course, so it was saved as the course.`);
      if (school.how) {
        const key = `${schoolText}\u0000${school.school}\u0000${school.how}`;
        const entry = schoolCounts.get(key) ?? { typed: schoolText, used: school.school, how: school.how, count: 0 };
        entry.count += 1;
        schoolCounts.set(key, entry);
      }

      // Dates
      const start = parseSheetDate(get('startDate'), date1904);
      const end = parseSheetDate(get('endDate'), date1904);
      if (start.bad) {
        problems.push(`Start date ${quote(shownText(get('startDate'), date1904))} is not a real date, so it is kept in the remarks.`);
        keep('Start date', get('startDate'));
      }
      if (end.bad) {
        problems.push(`End date ${quote(shownText(get('endDate'), date1904))} is not a real date, so it is kept in the remarks.`);
        keep('End date', get('endDate'));
      }
      data.startDate = start.date;
      data.endDate = end.date;
      if (start.date && end.date && end.date < start.date) {
        problems.push(`End date ${formatDateShort(end.date)} is before the start date, so it is kept in the remarks.`);
        keep('End date', get('endDate'));
        data.endDate = null;
      }

      // Required hours ("Total Hours Rendered" is what the school requires)
      const hours = get('hours');
      const hoursText = cellText(hours);
      if (hoursText) {
        const number = typeof hours === 'number' ? hours : Number(/^\d+(\.\d+)?/.exec(hoursText)?.[0] ?? NaN);
        if (Number.isFinite(number) && number > 0 && number <= 5000) data.requiredHours = Math.round(number * 100) / 100;
        else {
          problems.push(`Total Hours Rendered ${quote(hoursText)} is not a number of hours, so it is kept in the remarks.`);
          keep('Total Hours Rendered', hours);
        }
      }

      // Work days
      const scheduleText = cellText(get('schedule'));
      if (scheduleText) {
        data.workDays = parseWorkDays(scheduleText);
        if (!data.workDays) {
          problems.push(`Schedule ${quote(scheduleText)} could not be read, so it is kept in the remarks.`);
          keep('Schedule', get('schedule'));
        }
      }

      // Outcome: the remarks, or else the row's colour.
      const remarks = parseSheetRemarks(get('remarks'));
      const colour = colourOf.get(rowFill(source)) ?? '';
      data.outcome = remarks.outcome || colour;
      data.outcomeFrom = remarks.outcome ? 'remarks' : colour ? 'colour' : null;
      if (data.outcome === 'incomplete' && incompleteRequirements && !/requirement/i.test(remarks.remarks)) data.notes.push('Incomplete requirements');
      if (remarks.remarks) data.notes.push(remarks.remarks.slice(0, 500));
      if (remarks.outcome && colour && colour !== remarks.outcome) {
        data.colourDisagrees = true;
        data.notes.push(`Marked ${OUTCOME_WORD[colour]} by colour in the HR sheet`);
      }

      // A Certificate of Completion given before Onboard
      const documents = cellText(get('documents'));
      if (/certificate/i.test(documents)) data.certificate = true;
      else if (documents) {
        problems.push(`Documents Issued ${quote(documents)} is not a certificate, so it is kept in the remarks.`);
        keep('Documents Issued', get('documents'));
      }

      // Requirement columns: a date means the physical copy came in that day; N/A means not needed.
      for (const { index, def } of requirementColumns) {
        const cell = parseRequirementCell(cells[index] ?? null, options.today, date1904);
        const item = { key: def.key, label: def.label, variant: def.variant };
        if (cell.kind === 'date') data.requirements.push({ ...item, received: true, receivedOn: cell.date, notNeeded: false });
        else if (cell.kind === 'not_needed') data.requirements.push({ ...item, received: false, receivedOn: null, notNeeded: true });
        else if (cell.kind === 'bad') {
          // A date with a typo ("002/19/2026") or in the future ("Sept. 14 2027") still says the paper came in: it is
          // marked as in, without a day. Other text ("pending") is only kept in the remarks.
          const cameIn = Boolean(cell.future) || DATE_LIKE.test(cell.text);
          if (cameIn) data.requirements.push({ ...item, received: true, receivedOn: null, notNeeded: false });
          problems.push(
            cell.future
              ? `${def.label}: ${formatDateShort(cell.future)} is after today, so it is marked as in without a day and the date is kept in the remarks.`
              : cameIn
                ? `${def.label}: ${quote(cell.text)} is not a readable date, so it is marked as in without a day and the text is kept in the remarks.`
                : `${def.label}: ${quote(cell.text)} is not a date or N/A, so it is kept in the remarks.`,
          );
          keep(def.label, cells[index] ?? null);
        }
      }
      rows.push(data);
    }
  }

  return {
    rows: rows.sort((a, b) => a.batch - b.batch || a.row - b.row),
    skippedTabs,
    schools: [...schoolCounts.values()].sort((a, b) => b.count - a.count || a.typed.localeCompare(b.typed)),
    tabs: tabList.sort((a, b) => a.batch - b.batch),
  };
}
