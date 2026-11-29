import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
import {
  type AttendanceImportReport,
  type AttendanceImportRow,
  EMPLOYEE_ID_PATTERN,
  EMPTY_PROFILE,
  type InternProfile,
  formatHoursMinutes,
  normalizeEmployeeId,
  todayIso,
} from '@apg/shared';
import type { AppContext } from './context.ts';
import { type Db, loadSqlite, one, run, transaction } from './db/index.ts';
import { badRequest } from './http.ts';
import { insertIntern, logActivity, updateIntern } from './records.ts';

// ---------------------------------------------------------------------------------------------------------------
// Reading the backup: an .apbackup is a ZIP with database/attendance.db and data/photos/<APG ID>.webp
// ---------------------------------------------------------------------------------------------------------------

/** The files in a ZIP, read only when asked for (stored or deflated entries; enough for the attendance backups). */
export function readZip(buffer: Buffer): Map<string, () => Buffer> {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw badRequest('That is not an attendance backup (.apbackup) file.');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const entries = new Map<string, () => Buffer>();
  for (let n = 0; n < count; n += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw badRequest('The backup file is damaged.');
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
    entries.set(name, () => {
      if (buffer.readUInt32LE(local) !== 0x04034b50) throw badRequest('The backup file is damaged.');
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(start, start + compressed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw badRequest('The backup uses a compression this system cannot read.');
    });
  }
  return entries;
}

/** One intern from the attendance system: who they are, their hours so far and the picture of their ID. */
export interface AttendancePerson {
  employeeId: string;
  fullName: string;
  name: Pick<InternProfile, 'firstName' | 'middleName' | 'lastName' | 'suffix'>;
  role: string;
  gender: InternProfile['gender'];
  hours: number;
  days: number;
  firstDay: string | null;
  idCard: (() => Buffer) | null;
}

const SUFFIXES = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
const PARTICLES = /^(de|dela|del|delos|de los|san|santa|sta\.?|sto\.?|van|von|da|di|la|le|mac|mc)$/i;

function titleCase(word: string): string {
  return word.replace(/[A-Za-zÀ-ÿ]+/g, (part) => (part.length <= 2 && /^[A-Z]+$/.test(part) ? part : part[0].toUpperCase() + part.slice(1).toLowerCase()));
}

/** "Ma. Beatriz B. Conos" → first "Ma. Beatriz", middle "B.", last "Conos"; particles stay with the last name. */
export function splitFullName(fullName: string): AttendancePerson['name'] {
  let text = fullName.trim().replace(/\s+/g, ' ');
  // Names typed in capitals read better in normal case ("JUAN DELA CRUZ" → "Juan Dela Cruz").
  if (text === text.toUpperCase()) text = text.split(' ').map(titleCase).join(' ');
  const tokens = text.split(' ').filter(Boolean);
  let suffix = '';
  if (tokens.length > 2 && SUFFIXES.test(tokens[tokens.length - 1])) {
    const raw = tokens.pop()!.replace(/\.$/, '').toLowerCase();
    suffix = raw === 'jr' ? 'Jr.' : raw === 'sr' ? 'Sr.' : raw.toUpperCase();
  }
  let lastName = tokens.pop() ?? '';
  while (tokens.length > 1 && PARTICLES.test(tokens[tokens.length - 1])) lastName = `${tokens.pop()} ${lastName}`;
  let middleName = '';
  if (tokens.length > 1 && /^[A-Za-z]\.?$/.test(tokens[tokens.length - 1])) middleName = tokens.pop()!;
  return { firstName: tokens.join(' ') || lastName, middleName, lastName, suffix };
}

/** "IT/ Marketing Associate" → "IT / Marketing Associate"; "HR ASSOCIATE" → "HR Associate". */
export function tidyRole(role: string): string {
  return role
    .trim()
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => (word.length > 3 && word === word.toUpperCase() ? titleCase(word) : word))
    .join(' ');
}

const clock = (iso: string): { day: string; minutes: number } | null => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return match ? { day: match[1], minutes: Number(match[2]) * 60 + Number(match[3]) } : null;
};

/**
 * Minutes counted for one day, the way the attendance system pays interns: from 8:00 (or the time in, if later) to
 * 17:00 (or the time out, if earlier), less the 12:00–13:00 lunch, and at most 8 hours.
 */
export function minutesForDay(timeIn: string, timeOut: string): number {
  const start = clock(timeIn);
  const end = clock(timeOut);
  if (!start || !end) return 0;
  const from = Math.max(start.minutes, 8 * 60);
  const to = end.day === start.day ? Math.min(end.minutes, 17 * 60) : 17 * 60;
  const lunch = Math.max(0, Math.min(to, 13 * 60) - Math.max(from, 12 * 60));
  return Math.max(0, Math.min(to - from - lunch, 8 * 60));
}

/** Reads the people, their hours and their ID pictures out of an .apbackup file (payroll and bank details are never read). */
export function readAttendanceBackup(buffer: Buffer): { people: AttendancePerson[]; skipped: number } {
  const zip = readZip(buffer);
  const database = zip.get('database/attendance.db');
  if (!database) throw badRequest('That backup has no attendance database in it.');
  const temp = path.join(os.tmpdir(), `apg-attendance-${randomUUID()}.db`);
  fs.writeFileSync(temp, database(), { mode: 0o600 });
  try {
    const { DatabaseSync } = loadSqlite();
    const source = new DatabaseSync(temp, { readOnly: true });
    try {
      const users = source.prepare('SELECT user_id, full_name, department, gender FROM users').all() as {
        user_id: string;
        full_name: string | null;
        department: string | null;
        gender: string | null;
      }[];
      const days = source
        .prepare("SELECT user_id, attendance_date, time_in, time_out, wfh_hours FROM attendance WHERE time_in IS NOT NULL AND status != 'WORKING'")
        .all() as { user_id: string; attendance_date: string; time_in: string; time_out: string | null; wfh_hours: number | null }[];
      const people: AttendancePerson[] = [];
      let skipped = 0;
      for (const user of users) {
        const employeeId = normalizeEmployeeId(user.user_id ?? '');
        if (!EMPLOYEE_ID_PATTERN.test(employeeId) || !user.full_name?.trim()) {
          skipped += 1;
          continue;
        }
        const own = days.filter((day) => normalizeEmployeeId(day.user_id) === employeeId);
        let minutes = 0;
        for (const day of own) {
          if (day.time_out) minutes += minutesForDay(day.time_in, day.time_out);
          minutes += Math.max(0, Number(day.wfh_hours) || 0) * 60;
        }
        const firstDay = own.map((day) => day.attendance_date).sort()[0] ?? null;
        const picture = zip.get(`data/photos/${employeeId}.webp`) ?? zip.get(`data/photos/${employeeId}.png`) ?? zip.get(`data/photos/${employeeId}.jpg`) ?? null;
        people.push({
          employeeId,
          fullName: user.full_name.trim().replace(/\s+/g, ' '),
          name: splitFullName(user.full_name),
          role: tidyRole(user.department ?? ''),
          gender: user.gender === 'MALE' ? 'male' : user.gender === 'FEMALE' ? 'female' : '',
          hours: Math.round((minutes / 60) * 100) / 100,
          days: new Set(own.filter((day) => day.time_out).map((day) => day.attendance_date)).size,
          firstDay,
          idCard: picture,
        });
      }
      return { people: people.sort((a, b) => a.employeeId.localeCompare(b.employeeId)), skipped };
    } finally {
      source.close();
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Matching and importing
// ---------------------------------------------------------------------------------------------------------------

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

/** The same person if the last names match and one first name starts the other ("Ma. Beatriz" and "Maria Beatriz" do not, on purpose). */
function samePerson(a: Pick<InternProfile, 'firstName' | 'lastName'>, b: Pick<InternProfile, 'firstName' | 'lastName'>): boolean {
  const firstA = plain(a.firstName.split(' ')[0] ?? '');
  const firstB = plain(b.firstName.split(' ')[0] ?? '');
  return plain(a.lastName) === plain(b.lastName) && Boolean(firstA) && (firstA.startsWith(firstB) || firstB.startsWith(firstA));
}

/** What importing would do for each person: add them, update their record, or stop at an ID that belongs to someone else. */
export function planImport(db: Db, people: AttendancePerson[]): AttendanceImportRow[] {
  return people.map((person) => {
    const existing = one<{ id: number; first_name: string; middle_name: string; last_name: string; suffix: string }>(
      db,
      'SELECT id, first_name, middle_name, last_name, suffix FROM interns WHERE employee_id = :id',
      { id: person.employeeId },
    );
    const row: AttendanceImportRow = {
      employeeId: person.employeeId,
      name: person.fullName,
      role: person.role,
      hours: person.hours,
      days: person.days,
      firstDay: person.firstDay,
      hasIdCard: Boolean(person.idCard),
      action: 'create',
      internId: null,
      existingName: null,
    };
    if (!existing) return row;
    const existingName = [existing.first_name, existing.middle_name, existing.last_name, existing.suffix].filter(Boolean).join(' ');
    if (samePerson({ firstName: existing.first_name, lastName: existing.last_name }, person.name)) {
      return { ...row, action: 'update', internId: existing.id, existingName };
    }
    return { ...row, action: 'clash', internId: existing.id, existingName };
  });
}

/** Saves a picture of the intern's ID and points their record at it, replacing an older one. */
export function storeIdCard(ctx: AppContext, internId: number, buffer: Buffer, fileName: string, actor: string): void {
  const prepared = ctx.files.prepare(buffer, fileName, 'photo');
  const fileId = ctx.files.insert(ctx.db, internId, { ...prepared, size: buffer.length }, actor);
  const old = one<{ id_card_file_id: number | null }>(ctx.db, 'SELECT id_card_file_id FROM interns WHERE id = :id', { id: internId });
  run(ctx.db, 'UPDATE interns SET id_card_file_id = :file WHERE id = :id', { file: fileId, id: internId });
  if (old?.id_card_file_id) ctx.files.remove(ctx.db, old.id_card_file_id);
}

/**
 * Adds the interns who are new here (with the kiosk's hours as a start) and updates the ones already here (role,
 * He/She, first day, ID picture). Hours of interns already here are left alone: the INTERN DTR sheet is the record of
 * hours (it also has the days before the kiosk started). Names are never changed, and IDs that belong to someone else
 * here are left alone.
 */
export function applyImport(ctx: AppContext, people: AttendancePerson[], actor: string): AttendanceImportReport['rows'] {
  const plan = planImport(ctx.db, people);
  transaction(ctx.db, () => {
    plan.forEach((row, index) => {
      const person = people[index];
      if (row.action === 'clash') return;
      if (row.action === 'create') {
        const profile: InternProfile = {
          ...EMPTY_PROFILE,
          ...person.name,
          employeeId: person.employeeId,
          department: person.role,
          gender: person.gender,
          completedHours: person.hours,
          startDate: person.firstDay,
        };
        const id = insertIntern(ctx.db, profile);
        row.internId = id;
        run(ctx.db, 'UPDATE interns SET hours_as_of = :day WHERE id = :id', { day: todayIso(), id });
        if (person.idCard) storeIdCard(ctx, id, person.idCard(), `${person.employeeId} ID.webp`, actor);
        logActivity(ctx.db, id, actor, `Added from the attendance system with ${formatHoursMinutes(person.hours)} rendered`);
        return;
      }
      const id = row.internId!;
      const current = one<{ department: string; gender: string; start_date: string | null }>(
        ctx.db,
        'SELECT department, gender, start_date FROM interns WHERE id = :id',
        { id },
      )!;
      const changes: Partial<InternProfile> = {};
      if (person.role && person.role !== current.department) changes.department = person.role;
      if (person.gender && person.gender !== current.gender) changes.gender = person.gender;
      if (!current.start_date && person.firstDay) changes.startDate = person.firstDay;
      updateIntern(ctx.db, id, changes);
      if (person.idCard) storeIdCard(ctx, id, person.idCard(), `${person.employeeId} ID.webp`, actor);
      logActivity(ctx.db, id, actor, 'Updated from the attendance system (role, He/She, ID picture)');
    });
  });
  const added = plan.filter((row) => row.action === 'create').length;
  const updated = plan.filter((row) => row.action === 'update').length;
  logActivity(ctx.db, null, actor, `Imported from the attendance system: ${added} added, ${updated} updated`);
  return plan;
}
