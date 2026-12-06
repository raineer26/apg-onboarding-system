import fs from 'node:fs';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import {
  DEFAULT_WORK_DAYS,
  EMPTY_PROFILE,
  type InternProfile,
  type NameParts,
  OUTCOME_OPTIONS,
  type ParsedSheet,
  type RequirementKey,
  type SheetCell,
  type SheetImportReport,
  type SheetImportRow,
  type SheetRowData,
  type SheetTab,
  dayList,
  editDistance,
  formatDateShort,
  formatFullName,
  formatHours,
  formatWorkDays,
  joinRemarks,
  parseInternSheet,
  remarkParts,
  todayIso,
} from '@apg/shared';
import { readZip } from './attendanceImport.ts';
import { backupFileName, backupStatus, runFolderBackup, writeBackup } from './backup.ts';
import type { AppContext } from './context.ts';
import { type Db, all, nowIso, run, transaction } from './db/index.ts';
import { badRequest } from './http.ts';
import { ensureRequirementRow, insertIntern, logActivity, reviewsHold, updateIntern } from './records.ts';

// ---------------------------------------------------------------------------------------------------------------
// Reading the .xlsx: a ZIP of XML files (workbook.xml names the tabs, sharedStrings.xml holds the text, styles.xml
// the fill colours)
// ---------------------------------------------------------------------------------------------------------------

const NOT_XLSX = 'That is not an Excel file. In Google Sheets, choose File → Download → Microsoft Excel (.xlsx), then choose that file.';
const DAMAGED = 'The Excel file is damaged. Download it from Google Sheets again.';

/** Element names may carry a namespace prefix (<x:row>) in files from some programs. */
const P = '(?:[A-Za-z_][\\w.-]*:)?';

function decodeXml(text: string): string {
  return text
    .replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, code: string) => {
      const name = code.toLowerCase();
      if (name === 'lt') return '<';
      if (name === 'gt') return '>';
      if (name === 'amp') return '&';
      if (name === 'quot') return '"';
      if (name === 'apos') return "'";
      const point = name.startsWith('#x') ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isInteger(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_whole, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) result[match[1]] = decodeXml(match[2] ?? match[3] ?? '');
  return result;
}

/** The text of every <t> in a shared string or inline string (phonetic guides left out). */
function textOf(xml: string): string {
  const clean = xml.replace(new RegExp(`<${P}rPh\\b[\\s\\S]*?</${P}rPh>`, 'g'), '');
  let text = '';
  for (const match of clean.matchAll(new RegExp(`<${P}t\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}t>)`, 'g'))) text += decodeXml(match[1] ?? '');
  return text;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Za-z]+/.exec(ref)?.[0].toUpperCase() ?? '';
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

const ROW = new RegExp(`<${P}row\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${P}row>)`, 'g');
const CELL = new RegExp(`<${P}c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${P}c>)`, 'g');
const VALUE = new RegExp(`<${P}v\\b[^>]*>([\\s\\S]*?)</${P}v>`);
const SHEET_DATA = new RegExp(`<${P}sheetData\\b[^>]*>([\\s\\S]*?)</${P}sheetData>`);
/** Columns beyond this are never part of the intern table. */
const MAX_COLUMNS = 200;

/** Each cell style's fill colour (ARGB such as "FFF6B26B", "theme4", or null for no fill), from styles.xml. */
export function readStyleFills(xml: string | null): (string | null)[] {
  if (!xml) return [];
  const fillsXml = new RegExp(`<${P}fills\\b[^>]*>([\\s\\S]*?)</${P}fills>`).exec(xml)?.[1] ?? '';
  const fills = [...fillsXml.matchAll(new RegExp(`<${P}fill\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}fill>)`, 'g'))].map((match) => {
    const body = match[1] ?? '';
    const pattern = new RegExp(`<${P}patternFill\\b([^>]*)`).exec(body);
    const type = pattern ? attributes(pattern[1]).patternType : undefined;
    if (!type || type === 'none') return null;
    const foreground = new RegExp(`<${P}fgColor\\b([^>]*?)/?>`).exec(body);
    const colour = foreground ? attributes(foreground[1]) : {};
    if (colour.rgb) return colour.rgb.toUpperCase();
    if (colour.theme !== undefined) return `theme${colour.theme}`;
    if (colour.indexed !== undefined) return `indexed${colour.indexed}`;
    return null;
  });
  const xfsXml = new RegExp(`<${P}cellXfs\\b[^>]*>([\\s\\S]*?)</${P}cellXfs>`).exec(xml)?.[1] ?? '';
  return [...xfsXml.matchAll(new RegExp(`<${P}xf\\b([^>]*?)(?:/>|>[\\s\\S]*?</${P}xf>)`, 'g'))].map(
    (match) => fills[Number(attributes(match[1]).fillId ?? 0)] ?? null,
  );
}

/** The rows of one worksheet: numbers stay numbers (dates are Excel date numbers), text is text, with each cell's fill. */
export function readSheetRows(xml: string, shared: readonly string[], styleFills: readonly (string | null)[] = []): SheetTab['rows'] {
  const data = SHEET_DATA.exec(xml)?.[1] ?? '';
  const rows: SheetTab['rows'] = [];
  let nextRow = 1;
  for (const rowMatch of data.matchAll(ROW)) {
    const number = Number(attributes(rowMatch[1]).r) || nextRow;
    nextRow = number + 1;
    const cells: SheetCell[] = [];
    const fills: (string | null)[] = [];
    let nextColumn = 0;
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(CELL)) {
      const cell = attributes(cellMatch[1]);
      const column = cell.r ? columnIndex(cell.r) : nextColumn;
      nextColumn = column + 1;
      if (column < 0 || column >= MAX_COLUMNS) continue;
      const body = cellMatch[2] ?? '';
      const raw = VALUE.exec(body)?.[1];
      let value: SheetCell = null;
      if (cell.t === 'inlineStr') value = textOf(body);
      else if (raw === undefined) value = null;
      else if (cell.t === 's') value = shared[Number(raw)] ?? null;
      else if (cell.t === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else if (cell.t === 'str' || cell.t === 'e' || cell.t === 'd') value = decodeXml(raw);
      else value = raw.trim() === '' ? null : Number.isFinite(Number(raw)) ? Number(raw) : decodeXml(raw);
      cells[column] = value;
      fills[column] = styleFills[Number(cell.s ?? 0)] ?? null;
    }
    for (let index = 0; index < Math.max(cells.length, fills.length); index += 1) {
      if (cells[index] === undefined) cells[index] = null;
      if (fills[index] === undefined) fills[index] = null;
    }
    rows.push(fills.some(Boolean) ? { row: number, cells, fills } : { row: number, cells });
  }
  return rows;
}

/** Every tab of an .xlsx file with its rows, and whether its dates count from 1904 (old Mac Excel). */
export function readWorkbook(buffer: Buffer): { tabs: SheetTab[]; date1904: boolean } {
  let zip: Map<string, () => Buffer>;
  try {
    zip = readZip(buffer);
  } catch {
    throw badRequest(NOT_XLSX);
  }
  const text = (name: string): string | null => {
    const entry = zip.get(name);
    if (!entry) return null;
    try {
      return entry().toString('utf8');
    } catch {
      throw badRequest(DAMAGED);
    }
  };
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw badRequest(NOT_XLSX);
  const date1904 = new RegExp(`<${P}workbookPr\\b[^>]*\\bdate1904\\s*=\\s*["'](1|true)["']`, 'i').test(workbook);
  const targets = new Map<string, string>();
  for (const match of (text('xl/_rels/workbook.xml.rels') ?? '').matchAll(new RegExp(`<${P}Relationship\\b([^>]*?)/?>`, 'g'))) {
    const rel = attributes(match[1]);
    if (rel.Id && rel.Target) targets.set(rel.Id, rel.Target);
  }
  const shared = [...(text('xl/sharedStrings.xml') ?? '').matchAll(new RegExp(`<${P}si\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}si>)`, 'g'))].map((match) =>
    textOf(match[1] ?? ''),
  );
  const styleFills = readStyleFills(text('xl/styles.xml'));
  const tabs: SheetTab[] = [];
  for (const match of workbook.matchAll(new RegExp(`<${P}sheet\\b([^>]*?)/?>`, 'g'))) {
    const sheet = attributes(match[1]);
    const relId = Object.entries(sheet).find(([key]) => key === 'r:id' || key.endsWith(':id'))?.[1];
    const target = relId ? targets.get(relId) : undefined;
    if (!sheet.name || !target) continue;
    const file = target.startsWith('/') ? target.slice(1) : path.posix.normalize(`xl/${target}`);
    const xml = text(file);
    if (xml !== null) tabs.push({ name: sheet.name, rows: readSheetRows(xml, shared, styleFills) });
  }
  if (!tabs.length) throw badRequest('That Excel file has no tabs to read.');
  return { tabs, date1904 };
}

// ---------------------------------------------------------------------------------------------------------------
// Matching the rows against the interns here
// ---------------------------------------------------------------------------------------------------------------

interface ExistingIntern {
  id: number;
  first_name: string;
  middle_name: string;
  last_name: string;
  suffix: string;
  employee_id: string;
  school: string;
  course: string;
  batch: number | null;
  work_days: string;
  required_hours: number;
  start_date: string | null;
  end_date: string | null;
  outcome: string;
  remarks: string;
  coc_outside: number;
  archived_at: string | null;
}

interface RequirementNow {
  intern_id: number;
  requirement_key: string;
  submitted: number;
  original_received: number;
  file_id: number | null;
  not_needed: number;
  received_on: string | null;
}

type SheetRequirement = SheetRowData['requirements'][number];

/** One sheet row and what importing does with it. */
export interface PlannedRow {
  data: SheetRowData;
  report: SheetImportRow;
  /** A new intern: the profile to add. */
  profile?: InternProfile;
  /** A match: the record here. */
  existing?: ExistingIntern;
  /** A match: the empty fields to fill in. */
  changes: Partial<InternProfile>;
  /** Checklist items to mark (physical copy in on a day, or not needed). */
  requirements: SheetRequirement[];
  /** A match: record the Certificate of Completion as given outside Onboard. */
  certificate: boolean;
}

/** Everything importing would do, row by row. */
export interface PlannedImport {
  rows: PlannedRow[];
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

const nameOf = (row: ExistingIntern): NameParts => ({ firstName: row.first_name, middleName: row.middle_name, lastName: row.last_name, suffix: row.suffix });

/** First and last name with case, spaces and dots ignored; also with the middle name, for records that split a name differently. */
function nameKeys(name: NameParts): string[] {
  return [...new Set([plain(name.firstName + name.lastName), plain(name.firstName + name.middleName + name.lastName)])].filter((key) => key.length > 1);
}

/** Two middle names fit unless both are there and start with different letters. */
function middleFits(a: string, b: string): boolean {
  const first = plain(a).charAt(0);
  const second = plain(b).charAt(0);
  return !first || !second || first === second;
}

const nameWords = (name: NameParts) =>
  [name.firstName, name.middleName, name.lastName]
    .join(' ')
    .split(/\s+/)
    .map(plain)
    .filter((word) => word.length > 1);

/**
 * The same person, for an APG ID that is already here: the same last name with one first name short for the other, the same words in another order or split (one name may have more words), or a slip of
 * one or two letters in the whole name.
 */
export function samePerson(a: NameParts, b: NameParts): boolean {
  const firstA = plain(a.firstName.split(' ')[0] ?? '');
  const firstB = plain(b.firstName.split(' ')[0] ?? '');
  if (plain(a.lastName) === plain(b.lastName) && firstA && firstB && (firstA.startsWith(firstB) || firstB.startsWith(firstA))) return true;
  const keys = nameKeys(b);
  if (nameKeys(a).some((key) => keys.includes(key))) return true;
  const wordsA = nameWords(a);
  const wordsB = nameWords(b);
  const shared = wordsA.filter((word) => wordsB.includes(word)).length;
  if (shared >= 2 && (shared === wordsA.length || shared === wordsB.length)) return true;
  const fullA = plain(a.firstName + a.middleName + a.lastName);
  const fullB = plain(b.firstName + b.middleName + b.lastName);
  return Math.min(fullA.length, fullB.length) >= 6 && editDistance(fullA, fullB) <= 2;
}

const sameDays = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((day, index) => day === b[index]);
const outcomeLabel = (value: string) => OUTCOME_OPTIONS.find((option) => option.value === value)?.label ?? value;

/** School names already here: the school directory and the schools on interns' profiles. */
export function knownSchools(db: Db): string[] {
  return [
    ...all<{ name: string }>(db, 'SELECT name FROM schools ORDER BY id'),
    ...all<{ name: string }>(db, "SELECT school AS name FROM interns WHERE TRIM(school) != '' GROUP BY school ORDER BY MIN(id)"),
  ].map((row) => row.name);
}

/**
 * What importing would do with each row: add a new intern, fill in the empty fields of the intern it matches (by APG
 * ID first, then by first and last name), or leave it for HR to look at (an APG ID that belongs to someone else here
 * or to another row, a name shared by several interns here, a name that cannot be split).
 */
export function planSheetImport(db: Db, sheet: ParsedSheet): PlannedImport {
  const interns = all<ExistingIntern>(
    db,
    `SELECT id, first_name, middle_name, last_name, suffix, employee_id, school, course, batch, work_days,
            required_hours, start_date, end_date, outcome, remarks, coc_outside, archived_at
       FROM interns`,
  );
  const byId = new Map(interns.filter((intern) => intern.employee_id).map((intern) => [intern.employee_id, intern]));
  const byName = new Map<string, ExistingIntern[]>();
  for (const intern of interns) {
    for (const key of nameKeys(nameOf(intern))) byName.set(key, [...(byName.get(key) ?? []), intern]);
  }
  const requirementsNow = new Map(
    all<RequirementNow>(db, 'SELECT intern_id, requirement_key, submitted, original_received, file_id, not_needed, received_on FROM intern_requirements').map((row) => [
      `${row.intern_id}:${row.requirement_key}`,
      row,
    ]),
  );
  const withCertificate = new Set(all<{ intern_id: number }>(db, "SELECT intern_id FROM issued_documents WHERE doc_key = 'coc'").map((row) => row.intern_id));

  const claimedInterns = new Map<number, string>();
  const claimedIds = new Map<string, string>();
  const claimedNames = new Map<string, number>();

  const rows = sheet.rows.map((data): PlannedRow => {
    const report: SheetImportRow = {
      batch: data.batch,
      row: data.row,
      status: 'skipped',
      name: data.name,
      employeeId: data.employeeId,
      outcome: data.outcome,
      outcomeFrom: data.outcomeFrom,
      internId: null,
      existingName: null,
      matchedBy: null,
      fills: [],
      differences: [],
      problems: [...data.blockers, ...data.problems],
      remarks: '',
      archive: false,
    };
    const planned: PlannedRow = { data, report, changes: {}, requirements: [], certificate: false };
    if (data.kind !== 'intern') return planned;
    const where = `Batch ${data.batch}, row ${data.row}`;
    const review = (reason?: string) => {
      if (reason) report.problems.unshift(reason);
      report.status = 'review';
      return planned;
    };
    if (data.blockers.length) return review();

    let match: ExistingIntern | null = null;
    const owner = data.employeeId ? byId.get(data.employeeId) : undefined;
    if (owner) {
      report.internId = owner.id;
      report.existingName = formatFullName(nameOf(owner));
      if (!samePerson(nameOf(owner), data.person)) return review(`${data.employeeId} belongs to ${report.existingName} here.`);
      match = owner;
      report.matchedBy = 'id';
    } else {
      let found = [...new Set(nameKeys(data.person).flatMap((key) => byName.get(key) ?? []))].filter((intern) =>
        middleFits(intern.middle_name, data.person.middleName),
      );
      // Two interns with the same name in different batches: the one in this row's batch.
      if (found.length > 1) {
        const sameBatch = found.filter((intern) => Number(intern.batch) === data.batch);
        if (sameBatch.length === 1) found = sameBatch;
      }
      if (found.length > 1) return review(`${found.length} interns here have this name. Add the APG ID in the sheet, or update them by hand.`);
      if (found.length === 1) {
        match = found[0];
        report.matchedBy = 'name';
        report.internId = match.id;
        report.existingName = formatFullName(nameOf(match));
      }
    }

    if (match) {
      const earlier = claimedInterns.get(match.id);
      if (earlier) return review(`The same intern as ${earlier}.`);
      claimedInterns.set(match.id, where);
      report.status = 'match';
      planned.existing = match;
      fillMatch(planned, match, {
        where,
        claimedIds,
        requirementNow: (key) => requirementsNow.get(`${match.id}:${key}`),
        hasCertificate: match.coc_outside === 1 || withCertificate.has(match.id),
        reviewsHeld: Boolean(reviewsHold(db, match.id)),
      });
      return planned;
    }

    const earlierId = data.employeeId ? claimedIds.get(data.employeeId) : undefined;
    if (earlierId) return review(`The same APG ID as ${earlierId}.`);
    if (data.employeeId) claimedIds.set(data.employeeId, where);
    const notes = [...data.notes];
    const nameKey = plain(data.person.firstName + data.person.lastName);
    const earlierBatch = claimedNames.get(nameKey);
    if (earlierBatch !== undefined) {
      notes.push(`Same name as ${earlierBatch === data.batch ? 'another intern' : 'an intern'} in Batch ${earlierBatch}; check whether this is the same person.`);
    } else claimedNames.set(nameKey, data.batch);

    report.status = 'new';
    report.archive = Boolean(data.outcome);
    report.remarks = joinRemarks(remarkParts(notes, data.leftOut));
    planned.profile = {
      ...EMPTY_PROFILE,
      ...data.person,
      employeeId: data.employeeId,
      school: data.school,
      course: data.course,
      requiredHours: data.requiredHours,
      // A finished intern from before Onboard: their hours are done.
      completedHours: data.outcome === 'completed' ? data.requiredHours : 0,
      startDate: data.startDate,
      endDate: data.endDate,
      batch: data.batch,
      // No Schedule in the tab: not recorded, rather than a guessed Mon–Fri.
      workDays: data.workDays ?? [],
      outcome: data.outcome,
      remarks: report.remarks,
    };
    planned.requirements = data.requirements;
    return planned;
  });

  return { rows };
}

/**
 * Fills only what is empty on an intern already here. Names, files, hours rendered and issued certificates are never
 * changed; a physical copy already ticked gets the sheet's day only when it has none. Where the sheet says something else, the record keeps
 * its value and the sheet's goes into the remarks (the sheet is retired), on one "From the HR sheet:" line with the
 * values that could not be used. A certificate the sheet says was given is recorded as given outside Onboard.
 */
function fillMatch(
  planned: PlannedRow,
  match: ExistingIntern,
  context: {
    where: string;
    claimedIds: Map<string, string>;
    requirementNow: (key: RequirementKey) => RequirementNow | undefined;
    hasCertificate: boolean;
    /** Their Google reviews hold the Certificate of Completion (and Completed) back. */
    reviewsHeld: boolean;
  },
): void {
  const { data, report, changes } = planned;
  const leftOut = [...data.leftOut];
  /** Where the sheet says something else: kept in the remarks (the sheet is retired), the record's value unchanged. */
  const noted: string[] = [];
  const fill = <K extends keyof InternProfile>(key: K, value: InternProfile[K], label: string) => {
    changes[key] = value;
    report.fills.push(label);
  };
  const differ = (label: string, sheet: string, here: string, note: string) => {
    report.differences.push(`${label}: ${sheet} in the sheet, ${here} here.`);
    noted.push(note);
  };

  // Names are never changed, and a different spelling is not worth a remark: the record's name (from the attendance
  // system) is the official one. The preview still shows it.
  const nameHere = formatFullName(nameOf(match));
  const nameThere = formatFullName(data.person);
  if (plain(nameHere) !== plain(nameThere)) report.differences.push(`Name: ${nameThere} in the sheet, ${nameHere} here.`);

  if (match.batch === null || match.batch === undefined) fill('batch', data.batch, `Batch ${data.batch}`);
  else if (Number(match.batch) !== data.batch) differ('Batch', String(data.batch), String(match.batch), `batch ${data.batch}`);

  if (data.employeeId) {
    const earlier = context.claimedIds.get(data.employeeId);
    if (!match.employee_id) {
      if (earlier) {
        report.problems.push(`The APG ID ${data.employeeId} is also on ${earlier}, so it is kept in the remarks.`);
        leftOut.push(`APG ID "${data.employeeId}"`);
      } else {
        context.claimedIds.set(data.employeeId, context.where);
        fill('employeeId', data.employeeId, `APG ID ${data.employeeId}`);
      }
    } else if (match.employee_id !== data.employeeId) differ('APG ID', data.employeeId, match.employee_id, `APG ID ${data.employeeId}`);
    else if (!earlier) context.claimedIds.set(data.employeeId, context.where);
  }

  if (data.school) {
    if (!match.school.trim()) fill('school', data.school, `School: ${data.school}`);
    else if (compact(match.school) !== compact(data.school)) differ('School', data.school, match.school, `school "${data.school}"`);
  }
  if (data.course) {
    if (!match.course.trim()) fill('course', data.course, `Course: ${data.course}`);
    else if (compact(match.course) !== compact(data.course)) differ('Course', data.course, match.course, `course "${data.course}"`);
  }

  const daysHere = dayList(String(match.work_days ?? '').split(','));
  if (data.workDays && !sameDays(data.workDays, daysHere)) {
    if (!daysHere.length || sameDays(daysHere, DEFAULT_WORK_DAYS)) fill('workDays', data.workDays, `Work days: ${formatWorkDays(data.workDays)}`);
    else differ('Work days', formatWorkDays(data.workDays), formatWorkDays(daysHere), `work days ${formatWorkDays(data.workDays)}`);
  }

  const hoursHere = Number(match.required_hours) || 0;
  if (data.requiredHours) {
    if (!hoursHere) fill('requiredHours', data.requiredHours, `Required hours: ${formatHours(data.requiredHours)}`);
    else if (hoursHere !== data.requiredHours) {
      differ('Required hours', formatHours(data.requiredHours), formatHours(hoursHere), `required hours ${formatHours(data.requiredHours)}`);
    }
  }

  if (data.startDate) {
    if (!match.start_date) {
      if (match.end_date && data.startDate > match.end_date) {
        report.problems.push(`Start date ${formatDateShort(data.startDate)} is after the end date here, so it is kept in the remarks.`);
        noted.push(`start date ${formatDateShort(data.startDate)}`);
      } else fill('startDate', data.startDate, `Start date: ${formatDateShort(data.startDate)}`);
    } else if (match.start_date !== data.startDate) {
      differ('Start date', formatDateShort(data.startDate), formatDateShort(match.start_date), `start date ${formatDateShort(data.startDate)}`);
    }
  }
  if (data.endDate) {
    const start = changes.startDate ?? match.start_date;
    if (!match.end_date) {
      if (start && data.endDate < start) {
        report.problems.push(`End date ${formatDateShort(data.endDate)} is before the start date here, so it is kept in the remarks.`);
        noted.push(`end date ${formatDateShort(data.endDate)}`);
      } else fill('endDate', data.endDate, `End date: ${formatDateShort(data.endDate)}`);
    } else if (match.end_date !== data.endDate) {
      differ('End date', formatDateShort(data.endDate), formatDateShort(match.end_date), `end date ${formatDateShort(data.endDate)}`);
    }
  }

  if (data.outcome) {
    if (!match.outcome && data.outcome === 'completed' && context.reviewsHeld && !data.certificate) {
      // Completed waits for the Google reviews here too: the import is no way around HR's check.
      report.problems.push('The sheet says Completed, but their Google reviews are not checked yet, so the outcome is left empty and kept in the remarks.');
      noted.push('outcome Completed');
    } else if (!match.outcome) fill('outcome', data.outcome, `Outcome: ${outcomeLabel(data.outcome)}${data.outcomeFrom === 'colour' ? ' (from the row colour)' : ''}`);
    else if (match.outcome !== data.outcome) {
      differ('Outcome', outcomeLabel(data.outcome), outcomeLabel(match.outcome), `outcome ${outcomeLabel(data.outcome)}`);
    }
  }

  if (data.certificate && !context.hasCertificate) {
    planned.certificate = true;
    report.fills.push('Certificate of Completion: given outside Onboard');
  }

  for (const item of data.requirements) {
    const now = context.requirementNow(item.key);
    if (item.receivedOn) {
      if (now?.original_received !== 1) {
        planned.requirements.push(item);
        report.fills.push(`${item.label}: physical copy in ${formatDateShort(item.receivedOn)}`);
      } else if (!now.received_on) {
        // Ticked before Onboard kept the day: the sheet's day fills it in.
        planned.requirements.push(item);
        report.fills.push(`${item.label}: received ${formatDateShort(item.receivedOn)}`);
      } else if (now.received_on !== item.receivedOn) {
        differ(
          item.label,
          `received ${formatDateShort(item.receivedOn)}`,
          now.received_on ? `received ${formatDateShort(now.received_on)}` : 'received with no date',
          `${item.label} received ${formatDateShort(item.receivedOn)}`,
        );
      }
    } else if (item.received && now?.original_received !== 1) {
      // The sheet's date could not be read, but the paper came in: in, with no day.
      planned.requirements.push(item);
      report.fills.push(`${item.label}: physical copy in (the sheet's date cannot be read)`);
    } else if (item.notNeeded && now?.not_needed !== 1) {
      const nothingIn = !now || (now.submitted !== 1 && now.original_received !== 1 && !now.file_id);
      if (nothingIn) {
        planned.requirements.push(item);
        report.fills.push(`${item.label}: not needed`);
      } else differ(item.label, 'N/A', 'a copy', `${item.label} N/A`);
    }
  }

  // Remarks: only the parts not already in the intern's own remarks, added after them. The differences and the values
  // that could not be used go on one "From the HR sheet:" line.
  const missing = remarkParts(data.notes, [...noted, ...leftOut]).filter((part) => !match.remarks.includes(part));
  if (missing.length) {
    report.remarks = joinRemarks(missing);
    fill('remarks', joinRemarks([match.remarks, ...missing]), `Remarks: ${report.remarks}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Importing
// ---------------------------------------------------------------------------------------------------------------

function markRequirements(db: Db, internId: number, items: readonly SheetRequirement[]): void {
  for (const item of items) {
    ensureRequirementRow(db, internId, item.key);
    if (item.receivedOn) {
      run(
        db,
        `UPDATE intern_requirements SET original_received = 1, received_on = :on, variant = COALESCE(variant, :variant), updated_at = :now
          WHERE intern_id = :intern AND requirement_key = :key`,
        { on: item.receivedOn, variant: item.variant, now: nowIso(), intern: internId, key: item.key },
      );
    } else if (item.received) {
      run(
        db,
        `UPDATE intern_requirements SET original_received = 1, variant = COALESCE(variant, :variant), updated_at = :now
          WHERE intern_id = :intern AND requirement_key = :key`,
        { variant: item.variant, now: nowIso(), intern: internId, key: item.key },
      );
    } else if (item.notNeeded) {
      run(db, 'UPDATE intern_requirements SET not_needed = 1, updated_at = :now WHERE intern_id = :intern AND requirement_key = :key', {
        now: nowIso(),
        intern: internId,
        key: item.key,
      });
    }
  }
}

/**
 * Adds the new interns (finished ones straight to the archive) and fills in the matches, all in one transaction. Running it again with the same sheet adds nothing and changes nothing.
 */
export function applySheetImport(ctx: AppContext, plan: PlannedImport, actor: string): void {
  const { db } = ctx;
  transaction(db, () => {
    for (const item of plan.rows) {
      const { data, report } = item;
      if (report.status === 'new' && item.profile) {
        const id = insertIntern(db, item.profile);
        report.internId = id;
        if (data.certificate) run(db, 'UPDATE interns SET coc_outside = 1 WHERE id = :id', { id });
        markRequirements(db, id, item.requirements);
        if (report.archive) run(db, 'UPDATE interns SET archived_at = :now WHERE id = :id', { id, now: nowIso() });
        logActivity(
          db,
          id,
          actor,
          `Imported from the HR sheet (Batch ${data.batch})${report.archive ? `, archived as ${outcomeLabel(data.outcome)}` : ''}`,
        );
      } else if (report.status === 'match' && report.internId && report.fills.length) {
        updateIntern(db, report.internId, item.changes);
        markRequirements(db, report.internId, item.requirements);
        if (item.certificate) run(db, 'UPDATE interns SET coc_outside = 1 WHERE id = :id AND coc_outside = 0', { id: report.internId });
        logActivity(db, report.internId, actor, `Filled in from the HR sheet (Batch ${data.batch}): ${report.fills.join('; ')}`);
      }
    }
    const count = (test: (row: SheetImportRow) => boolean) => plan.rows.filter((item) => test(item.report)).length;
    const added = count((row) => row.status === 'new');
    const archived = count((row) => row.status === 'new' && row.archive);
    const filled = count((row) => row.status === 'match' && row.fills.length > 0);
    const review = count((row) => row.status === 'review');
    logActivity(db, null, actor, `Imported the HR sheet: ${added} added (${archived} archived), ${filled} filled in, ${review} left for a look`);
  });
}

/** A copy of everything before importing: into the daily backup folder when one is set, otherwise into data/backups. */
export async function backupBeforeImport(ctx: AppContext, actor: string): Promise<string> {
  try {
    const status = backupStatus(ctx.db);
    if (status.folder) {
      const saved = await runFolderBackup(ctx, actor);
      return path.join(saved.folder, saved.lastFile ?? '');
    }
    const folder = path.join(ctx.config.dataDir, 'backups');
    fs.mkdirSync(folder, { recursive: true });
    const name = backupFileName();
    const target = path.join(folder, name);
    const partial = `${target}.part`;
    try {
      const out = fs.createWriteStream(partial);
      await writeBackup(ctx, out, actor);
      out.end();
      await finished(out);
      fs.renameSync(partial, target);
    } finally {
      fs.rmSync(partial, { force: true });
    }
    logActivity(ctx.db, null, actor, `Saved a backup copy before importing the HR sheet (${name})`);
    return target;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw badRequest(`The backup before importing did not work, so nothing was imported. ${message}`);
  }
}

/** Reads the workbook's batch tabs against the school names here. */
export function readInternSheet(db: Db, buffer: Buffer): ParsedSheet {
  const { tabs, date1904 } = readWorkbook(buffer);
  const sheet = parseInternSheet(tabs, { today: todayIso(), knownSchools: knownSchools(db), date1904 });
  if (!sheet.tabs.length) throw badRequest('No batch tabs in that file. The tabs should be named like BATCH 7.');
  return sheet;
}

export function sheetReport(sheet: ParsedSheet, plan: PlannedImport, applied: boolean, backup: string | null): SheetImportReport {
  const rows = plan.rows.map((item) => item.report);
  const batches = new Map<number, SheetImportReport['batches'][number]>();
  for (const { batch, tab } of sheet.tabs) {
    const entry = batches.get(batch);
    if (entry) entry.tab = `${entry.tab}, ${tab}`;
    else batches.set(batch, { batch, tab, new: 0, match: 0, review: 0, skipped: 0 });
  }
  for (const row of rows) {
    const entry = batches.get(row.batch);
    if (entry) entry[row.status] += 1;
  }
  const count = (test: (row: SheetImportRow) => boolean) => rows.filter(test).length;
  const imported = plan.rows.filter((item) => item.report.status === 'new' || item.report.status === 'match');
  const fromColour = (outcome: string) => imported.filter((item) => item.data.outcomeFrom === 'colour' && item.data.outcome === outcome).length;
  return {
    rows,
    batches: [...batches.values()].sort((a, b) => a.batch - b.batch),
    schools: sheet.schools,
    skippedTabs: sheet.skippedTabs,
    colour: {
      completed: fromColour('completed'),
      incomplete: fromColour('incomplete'),
      terminated: fromColour('terminated'),
      disagree: imported.filter((item) => item.data.colourDisagrees).length,
    },
    totals: {
      new: count((row) => row.status === 'new'),
      match: count((row) => row.status === 'match'),
      fill: count((row) => row.status === 'match' && row.fills.length > 0),
      review: count((row) => row.status === 'review'),
      skipped: count((row) => row.status === 'skipped'),
      archive: count((row) => row.status === 'new' && row.archive),
    },
    applied,
    backup,
  };
}
