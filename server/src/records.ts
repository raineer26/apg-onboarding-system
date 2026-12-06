import { randomBytes } from 'node:crypto';
import {
  type ActivityEntry,
  type AppSettings,
  DEFAULT_SETTINGS,
  EMPLOYEE_ID_PATTERN,
  EMPTY_PROFILE,
  type InternLinkInfo,
  type InternOutcome,
  type InternProfile,
  type InternRecord,
  type InternReviews,
  type InternSummary,
  ISSUED_DOCUMENTS,
  type IssuedDocument,
  type IssuedDocumentKey,
  INTERN_INTERNSHIP_FIELDS,
  type InternInternshipField,
  type ProfileField,
  type ProfileProposal,
  REQUIREMENTS,
  type RequirementCell,
  type RequirementKey,
  type RequirementState,
  type ReviewPlace,
  type ReviewStatus,
  type Suspension,
  MAX_REVIEW_PLACES,
  dayList,
  endOfOfficeDay,
  formatFullName,
  formatSortName,
  earnsCertificate,
  hoursProgress,
  internshipStatus,
  isIsoDate,
  missingDetails,
  normalizeEmployeeId,
  WORK_DAYS,
  requirementDone,
  requirementStatus,
  scansNeededFor,
  summarizeReviews,
  tidyWorkDays,
  todayIso,
} from '@apg/shared';
import { ensureBatch } from './batches.ts';
import { type Db, all, nowIso, one, run } from './db/index.ts';
import { badRequest, notFound, str } from './http.ts';
import { type FileRow, toFileInfo } from './storage.ts';

// ---------------------------------------------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------------------------------------------

const COLUMNS: Record<ProfileField, string> = {
  firstName: 'first_name',
  middleName: 'middle_name',
  lastName: 'last_name',
  suffix: 'suffix',
  email: 'email',
  phone: 'phone',
  address: 'address',
  emergencyContactName: 'emergency_contact_name',
  emergencyContactPhone: 'emergency_contact_phone',
  school: 'school',
  course: 'course',
  employeeId: 'employee_id',
  department: 'department',
  supervisor: 'supervisor',
  requiredHours: 'required_hours',
  completedHours: 'completed_hours',
  startDate: 'start_date',
  endDate: 'end_date',
  gender: 'gender',
  batch: 'batch',
  workDays: 'work_days',
  outcome: 'outcome',
  remarks: 'remarks',
};

const OUTCOMES: readonly InternOutcome[] = ['completed', 'incomplete', 'terminated'];

/** How a profile value is stored: work days as "mon,tue,wed"; everything else as it is. */
function columnValue(value: InternProfile[ProfileField] | null | undefined): string | number | null {
  if (Array.isArray(value)) return value.join(',');
  return value ?? null;
}

const MAX_LENGTH: Partial<Record<ProfileField, number>> = {
  firstName: 80,
  middleName: 80,
  lastName: 80,
  suffix: 20,
  email: 120,
  phone: 40,
  address: 300,
  emergencyContactName: 120,
  emergencyContactPhone: 40,
  school: 160,
  course: 160,
  employeeId: 20,
  department: 100,
  supervisor: 120,
  remarks: 1000,
};

export interface InternRow {
  id: number;
  first_name: string;
  middle_name: string;
  last_name: string;
  suffix: string;
  email: string;
  phone: string;
  address: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  school: string;
  course: string;
  employee_id: string;
  department: string;
  supervisor: string;
  required_hours: number;
  completed_hours: number;
  start_date: string | null;
  end_date: string | null;
  gender: string;
  batch: number | null;
  work_days: string;
  outcome: string;
  remarks: string;
  coc_outside: number;
  coc_outside_on: string | null;
  archived_at: string | null;
  id_card_file_id: number | null;
  submitted_at: string | null;
  /** The day the hours rendered were counted up to. */
  hours_as_of: string | null;
  /** When HR opened the Google reviews step before the intern reached 90% of their hours (and who did). */
  reviews_opened_at: string | null;
  reviews_opened_by: string | null;
  created_at: string;
  updated_at: string;
}

export function rowToProfile(row: InternRow): InternProfile {
  const profile = { ...EMPTY_PROFILE };
  for (const [field, column] of Object.entries(COLUMNS) as [ProfileField, string][]) {
    (profile as Record<string, unknown>)[field] = (row as unknown as Record<string, unknown>)[column];
  }
  profile.requiredHours = Number(row.required_hours) || 0;
  profile.completedHours = Number(row.completed_hours) || 0;
  profile.gender = row.gender === 'male' || row.gender === 'female' ? row.gender : '';
  profile.batch = row.batch === null || row.batch === undefined ? null : Number(row.batch);
  // Empty when not recorded (a past intern's sheet tab had no Schedule); the pace counts Mon–Fri then.
  profile.workDays = dayList(String(row.work_days ?? '').split(','));
  profile.outcome = OUTCOMES.find((value) => value === row.outcome) ?? '';
  profile.remarks = row.remarks ?? '';
  return profile;
}

function parseHours(value: unknown, field: ProfileField): number {
  if (value === '' || value === null || value === undefined) return 0;
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(number) || number < 0) throw badRequest('Enter hours as a number, 0 or more.', field);
  if (number > 5000) throw badRequest('That is more hours than an internship can have.', field);
  return Math.round(number * 100) / 100;
}

function parseDate(value: unknown, field: ProfileField): string | null {
  if (value === '' || value === null || value === undefined) return null;
  if (!isIsoDate(value)) throw badRequest('Enter a valid date.', field);
  return value;
}

/**
 * Validates the given profile fields. `allowed` limits which fields may be set (the intern link can only set its
 * own personal and school details). Missing fields are left out of the result, so this also works for updates.
 */
export function parseProfile(body: unknown, allowed: readonly ProfileField[]): Partial<InternProfile> {
  if (!body || typeof body !== 'object') throw badRequest('Send the profile fields.');
  const input = body as Record<string, unknown>;
  const result: Partial<InternProfile> = {};
  for (const field of allowed) {
    if (!(field in input)) continue;
    const value = input[field];
    if (field === 'requiredHours' || field === 'completedHours') result[field] = parseHours(value, field);
    else if (field === 'startDate' || field === 'endDate') result[field] = parseDate(value, field);
    else if (field === 'employeeId') {
      const id = normalizeEmployeeId(str(value, 40));
      if (id && !EMPLOYEE_ID_PATTERN.test(id)) throw badRequest('Type the employee ID like APG-2026-108.', field);
      result.employeeId = id;
    } else if (field === 'gender') {
      if (value !== '' && value !== 'male' && value !== 'female' && value !== null) throw badRequest('Choose He or She.', field);
      result.gender = (value || '') as InternProfile['gender'];
    } else if (field === 'batch') {
      if (value === '' || value === null || value === undefined) result.batch = null;
      else {
        const number = typeof value === 'number' ? value : Number(String(value).trim());
        if (!Number.isInteger(number) || number < 1 || number > 9999) throw badRequest('Enter the batch as a number, like 10.', field);
        result.batch = number;
      }
    } else if (field === 'workDays') {
      const days = Array.isArray(value) ? value.map(String) : String(value ?? '').split(',');
      const known = days.map((day) => day.trim().toLowerCase()).filter(Boolean);
      if (!known.length || known.some((day) => !(WORK_DAYS as readonly string[]).includes(day))) throw badRequest('Choose the days the intern reports.', field);
      result.workDays = tidyWorkDays(known);
    } else if (field === 'outcome') {
      if (value !== '' && value !== null && value !== undefined && !OUTCOMES.includes(value as InternOutcome)) {
        throw badRequest('Choose Completed, Incomplete or Terminated.', field);
      }
      result.outcome = (value || '') as InternOutcome;
    } else if (field === 'remarks') {
      result.remarks = str(value, MAX_LENGTH.remarks ?? 1000);
    }
    else {
      const text = str(value, MAX_LENGTH[field] ?? 200);
      (result as Record<string, unknown>)[field] = field === 'address' ? text : text.replace(/\s+/g, ' ');
    }
  }
  if ('firstName' in result && !result.firstName) throw badRequest('Enter the first name.', 'firstName');
  if ('lastName' in result && !result.lastName) throw badRequest('Enter the last name.', 'lastName');
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) {
    throw badRequest('Enter a valid email address.', 'email');
  }
  return result;
}

/** Two interns cannot share an employee ID: it is how hours from the attendance system find the right person. */
export function checkEmployeeId(db: Db, employeeId: string | undefined, exceptInternId?: number): void {
  if (!employeeId) return;
  const other = one<{ id: number; first_name: string; last_name: string }>(
    db,
    'SELECT id, first_name, last_name FROM interns WHERE employee_id = :id AND id != :except',
    { id: employeeId, except: exceptInternId ?? 0 },
  );
  if (other) throw badRequest(`${other.first_name} ${other.last_name} already has the employee ID ${employeeId}.`, 'employeeId');
}

export function checkDates(profile: Pick<InternProfile, 'startDate' | 'endDate'>): void {
  if (profile.startDate && profile.endDate && profile.endDate < profile.startDate) {
    throw badRequest('The end date is before the start date.', 'endDate');
  }
}

/** The settings key holding the highest intern record number ever given out. */
const LAST_INTERN_ID = 'lastInternId';

/**
 * Never give out a number at or below `highest` (the highest intern number APG Certify knows). After Onboard's data is
 * restored from an older backup, interns added since then are gone here but their certificates are still in Certify:
 * reusing their numbers would show those certificates on someone new. Returns true when the floor went up.
 */
export function raiseInternIdFloor(db: Db, highest: number): boolean {
  if (!Number.isInteger(highest) || highest <= 0) return false;
  const given = Number(one<{ value: string }>(db, 'SELECT value FROM settings WHERE key = :key', { key: LAST_INTERN_ID })?.value) || 0;
  const used = one<{ top: number | null }>(db, 'SELECT MAX(id) AS top FROM interns')?.top ?? 0;
  if (highest <= Math.max(given, used)) return false;
  run(db, 'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value', {
    key: LAST_INTERN_ID,
    value: String(highest),
  });
  return true;
}

/**
 * Adds an intern under a record number never used before. SQLite on its own would give the number of a deleted newest
 * intern to the next one added, and APG Certify (which knows interns by this number) would then show the deleted
 * intern's certificates on the new one.
 */
export function insertIntern(db: Db, profile: InternProfile): number {
  const now = nowIso();
  const fields = Object.keys(COLUMNS) as ProfileField[];
  const columns = fields.map((field) => COLUMNS[field]);
  const used = one<{ top: number | null }>(db, 'SELECT MAX(id) AS top FROM interns')?.top ?? 0;
  const given = Number(one<{ value: string }>(db, 'SELECT value FROM settings WHERE key = :key', { key: LAST_INTERN_ID })?.value) || 0;
  const id = Math.max(used, given) + 1;
  const params: Record<string, string | number | null> = { now, id };
  for (const field of fields) params[field] = columnValue(profile[field]);
  ensureBatch(db, profile.batch);
  run(
    db,
    `INSERT INTO interns (id, ${columns.join(', ')}, created_at, updated_at)
     VALUES (:id, ${fields.map((field) => `:${field}`).join(', ')}, :now, :now)`,
    params,
  );
  run(db, 'INSERT INTO settings (key, value) VALUES (:key, :id) ON CONFLICT (key) DO UPDATE SET value = excluded.value', {
    key: LAST_INTERN_ID,
    id: String(id),
  });
  return id;
}

export function updateIntern(db: Db, id: number, changes: Partial<InternProfile>): void {
  const fields = Object.keys(changes) as ProfileField[];
  if (fields.length === 0) return;
  const params: Record<string, string | number | null> = { id, now: nowIso() };
  for (const field of fields) params[field] = columnValue(changes[field]);
  ensureBatch(db, changes.batch);
  run(
    db,
    `UPDATE interns SET ${fields.map((field) => `${COLUMNS[field]} = :${field}`).join(', ')}, updated_at = :now
      WHERE id = :id`,
    params,
  );
}

export function touchIntern(db: Db, id: number): void {
  run(db, 'UPDATE interns SET updated_at = :now WHERE id = :id', { id, now: nowIso() });
}

export function getInternRow(db: Db, id: number): InternRow {
  const row = one<InternRow>(db, 'SELECT * FROM interns WHERE id = :id', { id });
  if (!row) throw notFound('That intern record no longer exists.');
  return row;
}

// ---------------------------------------------------------------------------------------------------------------
// Requirements and issued documents
// ---------------------------------------------------------------------------------------------------------------

interface RequirementRow {
  intern_id: number;
  requirement_key: string;
  submitted: number;
  original_received: number;
  variant: string | null;
  file_id: number | null;
  later: number;
  received_on: string | null;
  not_needed: number;
}

interface IssuedRow {
  intern_id: number;
  doc_key: string;
  file_id: number;
  source: 'uploaded' | 'generated';
  issued_at: string;
}

/** `scanNeeded` false: an intern in a batch before scanned copies started, asked for the physical copy alone. */
function buildRequirements(rows: RequirementRow[], files: Map<number, FileRow>, scanNeeded = true): RequirementState[] {
  return REQUIREMENTS.map((def) => {
    const row = rows.find((item) => item.requirement_key === def.key);
    const fileRow = row?.file_id ? files.get(row.file_id) : undefined;
    const progress = {
      submitted: row?.submitted === 1,
      originalReceived: def.needsOriginal ? row?.original_received === 1 : false,
      hasFile: Boolean(fileRow),
      notNeeded: row?.not_needed === 1,
      scanNeeded,
    };
    return {
      key: def.key,
      submitted: progress.submitted,
      originalReceived: progress.originalReceived,
      variant: row?.variant ?? null,
      file: fileRow ? toFileInfo(fileRow) : null,
      status: requirementStatus(def, progress),
      later: !fileRow && row?.later === 1,
      receivedOn: def.needsOriginal && progress.originalReceived ? (row?.received_on ?? null) : null,
      notNeeded: progress.notNeeded,
    };
  });
}

export function ensureRequirementRow(db: Db, internId: number, key: RequirementKey): RequirementRow {
  run(
    db,
    `INSERT INTO intern_requirements (intern_id, requirement_key, updated_at) VALUES (:intern, :key, :now)
     ON CONFLICT (intern_id, requirement_key) DO NOTHING`,
    { intern: internId, key, now: nowIso() },
  );
  return one<RequirementRow>(
    db,
    'SELECT * FROM intern_requirements WHERE intern_id = :intern AND requirement_key = :key',
    { intern: internId, key },
  )!;
}

export function getIssuedRow(db: Db, internId: number, key: IssuedDocumentKey): IssuedRow | undefined {
  return one<IssuedRow>(db, 'SELECT * FROM issued_documents WHERE intern_id = :intern AND doc_key = :key', {
    intern: internId,
    key,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Records and lists
// ---------------------------------------------------------------------------------------------------------------

export function loadRecord(db: Db, id: number): InternRecord {
  const row = getInternRow(db, id);
  const profile = rowToProfile(row);
  const files = new Map(
    all<FileRow>(db, 'SELECT * FROM files WHERE intern_id = :id', { id }).map((file) => [file.id, file]),
  );
  const settings = getSettings(db);
  const scansNeeded = scansNeededFor(profile.batch, settings.scansFromBatch);
  const requirements = buildRequirements(
    all<RequirementRow>(db, 'SELECT * FROM intern_requirements WHERE intern_id = :id', { id }),
    files,
    scansNeeded,
  );
  const issued = all<IssuedRow>(db, 'SELECT * FROM issued_documents WHERE intern_id = :id', { id });
  const documents: IssuedDocument[] = ISSUED_DOCUMENTS.map(({ key }) => {
    const doc = issued.find((item) => item.doc_key === key);
    const file = doc ? files.get(doc.file_id) : undefined;
    if (!file && key === 'coc' && row.coc_outside === 1) return { key, file: null, source: 'outside', issuedOn: row.coc_outside_on ?? null };
    return { key, file: file ? toFileInfo(file) : null, source: file ? doc!.source : null };
  });
  return {
    id,
    fullName: formatFullName(profile),
    profile,
    archived: Boolean(row.archived_at),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    internshipStatus: internshipStatus(profile),
    requirements,
    documents,
    hoursAsOf: row.hours_as_of ?? null,
    link: getLink(db, id),
    school: schoolOf(db, profile.school),
    idCard: row.id_card_file_id && files.get(row.id_card_file_id) ? toFileInfo(files.get(row.id_card_file_id)!) : null,
    submittedAt: row.submitted_at ?? null,
    scansNeeded,
    suspensions: all<SuspensionRow>(db, 'SELECT * FROM suspensions WHERE intern_id = :id ORDER BY starts_on DESC, id DESC', { id }).map(toSuspension),
    proposals: openProposals(db, id),
    reviews: loadReviews(db, row, profile, files, settings),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Google reviews before the Certificate of Completion (shared/reviews.ts has the rule)
// ---------------------------------------------------------------------------------------------------------------

export interface ReviewRow {
  intern_id: number;
  place_id: string;
  link: string;
  file_id: number | null;
  status: string;
  sent_at: string | null;
  checked_at: string | null;
  checked_by: string | null;
  note: string;
  updated_at: string;
}

const REVIEW_STATUSES: readonly ReviewStatus[] = ['sent', 'verified', 'not_found', 'waived'];

export function reviewStatusOf(row: ReviewRow | undefined): ReviewStatus {
  return row && REVIEW_STATUSES.includes(row.status as ReviewStatus) ? (row.status as ReviewStatus) : 'none';
}

/** Interns with a Certificate of Completion on record: issued, uploaded as a signed copy, or given outside the system. */
export function internsWithCertificate(db: Db): Set<number> {
  return new Set(
    all<{ intern_id: number }>(
      db,
      "SELECT intern_id FROM issued_documents WHERE doc_key = 'coc' UNION SELECT id AS intern_id FROM interns WHERE coc_outside = 1",
    ).map((item) => item.intern_id),
  );
}

/** When the Google reviews rule began here (migration 021): interns archived before it are past interns, not asked. */
export function reviewsSince(db: Db): string {
  return one<{ value: string }>(db, "SELECT value FROM settings WHERE key = 'reviewsSince'")?.value ?? '';
}

/** A past intern for the Google reviews rule: archived before it began. */
export function archivedBeforeReviews(row: { archived_at: string | null }, since: string): boolean {
  return Boolean(row.archived_at) && (!since || row.archived_at! < since);
}

/** The intern's Google reviews, one per place in Settings, and where they stand. */
export function loadReviews(db: Db, row: InternRow, profile: InternProfile, files: Map<number, FileRow>, settings: AppSettings): InternReviews {
  const rows = all<ReviewRow>(db, 'SELECT * FROM intern_reviews WHERE intern_id = :id', { id: row.id });
  const byPlace = new Map(rows.map((item) => [item.place_id, item]));
  const summary = summarizeReviews({
    required: settings.reviewsRequired,
    places: settings.reviewPlaces,
    hasCertificate: row.coc_outside === 1 || Boolean(getIssuedRow(db, row.id, 'coc')),
    archived: archivedBeforeReviews(row, reviewsSince(db)),
    finished: earnsCertificate(internshipStatus(profile)),
    percent: hoursProgress(profile).percent,
    openedEarly: Boolean(row.reviews_opened_at),
    statusOf: (placeId) => reviewStatusOf(byPlace.get(placeId)),
  });
  // The same link from someone else: a review is one person's, so HR is told who else sent it.
  const links = [...new Set(rows.map((item) => item.link).filter(Boolean))];
  const twins = links.length
    ? all<{ link: string; first_name: string; last_name: string }>(
        db,
        `SELECT r.link, i.first_name, i.last_name FROM intern_reviews r JOIN interns i ON i.id = r.intern_id
          WHERE r.intern_id != :id AND r.link IN (${links.map((_, index) => `:l${index}`).join(', ')})`,
        { id: row.id, ...Object.fromEntries(links.map((link, index) => [`l${index}`, link])) },
      )
    : [];
  return {
    ...summary,
    openedEarly: Boolean(row.reviews_opened_at),
    items: settings.reviewPlaces.map((place) => {
      const item = byPlace.get(place.id);
      const file = item?.file_id ? files.get(item.file_id) : undefined;
      return {
        place,
        status: reviewStatusOf(item),
        link: item?.link ?? '',
        screenshot: file ? toFileInfo(file) : null,
        sentAt: item?.sent_at ?? null,
        checkedAt: item?.checked_at ?? null,
        checkedBy: item?.checked_by ?? null,
        note: item?.note ?? '',
        sameLinkAs: item?.link ? twins.filter((twin) => twin.link === item.link).map((twin) => `${twin.first_name} ${twin.last_name}`.trim()) : [],
      };
    }),
  };
}

/**
 * Set while the intern's Google reviews hold their Certificate of Completion back (and being marked Completed): how
 * many places are verified or waived, of how many. Null when nothing holds it (see summarizeReviews).
 */
export function reviewsHold(db: Db, internId: number): { done: number; total: number; firstName: string } | null {
  const row = getInternRow(db, internId);
  const profile = rowToProfile(row);
  const reviews = loadReviews(db, row, profile, new Map(), getSettings(db));
  return reviews.asked && !reviews.cleared ? { done: reviews.done, total: reviews.total, firstName: profile.firstName } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Internship details sent through the intern's link that differ from the record (they wait for HR)
// ---------------------------------------------------------------------------------------------------------------

export interface ProposalRow {
  id: number;
  intern_id: number;
  field: string;
  value: string;
  current: string;
  activity_id: number | null;
  created_at: string;
  resolved_at: string | null;
  resolution: string | null;
}

export function toProposal(row: ProposalRow): ProfileProposal {
  return {
    id: row.id,
    field: row.field as InternInternshipField,
    value: row.value,
    current: row.current,
    createdAt: row.created_at,
    resolution: row.resolution === 'used' || row.resolution === 'kept' ? row.resolution : null,
  };
}

/** The proposals still waiting for HR, one per field at most, in the order the fields are shown. */
export function openProposals(db: Db, internId: number): ProfileProposal[] {
  const rows = all<ProposalRow>(db, 'SELECT * FROM profile_proposals WHERE intern_id = :id AND resolved_at IS NULL', { id: internId });
  return INTERN_INTERNSHIP_FIELDS.flatMap((field) => rows.filter((row) => row.field === field).map(toProposal));
}

/** Closes a waiting proposal: "used" (HR took it), "kept" (HR kept the record's value) or "withdrawn" (the intern sent the record's value after all). */
export function closeProposal(db: Db, id: number, resolution: 'used' | 'kept' | 'withdrawn', by: string): void {
  run(db, 'UPDATE profile_proposals SET resolved_at = :now, resolution = :resolution, resolved_by = :by WHERE id = :id AND resolved_at IS NULL', {
    now: nowIso(),
    resolution,
    by,
    id,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Suspensions (rare: certain weekdays for a while, after lates)
// ---------------------------------------------------------------------------------------------------------------

export interface SuspensionRow {
  id: number;
  intern_id: number;
  days: string;
  starts_on: string;
  ends_on: string | null;
  reason: string;
  created_at: string;
}

export function toSuspension(row: SuspensionRow): Suspension {
  return { id: row.id, days: dayList(row.days.split(',')), startsOn: row.starts_on, endsOn: row.ends_on, reason: row.reason };
}

/** The school directory entry for a school name (capital letters and extra spaces ignored). */
export function schoolOf(db: Db, schoolName: string): InternRecord['school'] {
  const name = schoolName.trim().replace(/\s+/g, ' ');
  if (!name) return null;
  const row = one<{ id: number; name: string; coordinator: string; email: string; phone: string; address: string; notes: string }>(
    db,
    'SELECT id, name, coordinator, email, phone, address, notes FROM schools WHERE name = :name',
    { name },
  );
  return row ? { ...row } : null;
}

function requirementCells(requirements: RequirementState[], scansNeeded: boolean): RequirementCell[] {
  return requirements.map((item) => {
    const def = REQUIREMENTS.find((entry) => entry.key === item.key)!;
    // Not needed for this intern: nothing to collect, so neither copy is asked for.
    if (item.notNeeded) return { key: item.key, status: item.status, scan: scansNeeded ? true : null, physical: null };
    return {
      key: item.key,
      status: item.status,
      // An earlier batch handed in physical copies only: no scanned copy is asked for.
      scan: scansNeeded ? item.submitted && Boolean(item.file) : null,
      physical: def.needsOriginal ? item.originalReceived : null,
    };
  });
}

export function listSummaries(db: Db): InternSummary[] {
  const interns = all<InternRow>(db, 'SELECT * FROM interns');
  const requirementRows = all<RequirementRow>(db, 'SELECT * FROM intern_requirements');
  const files = new Map(
    all<FileRow>(
      db,
      'SELECT f.* FROM files f JOIN intern_requirements r ON r.file_id = f.id',
    ).map((file) => [file.id, file]),
  );
  const settings = getSettings(db);
  const scansFromBatch = settings.scansFromBatch;
  // Google reviews: each intern's rows, and who already has a Certificate of Completion (they are not asked).
  const reviewRows = new Map<number, Map<string, ReviewRow>>();
  for (const item of all<ReviewRow>(db, 'SELECT * FROM intern_reviews')) {
    if (!reviewRows.has(item.intern_id)) reviewRows.set(item.intern_id, new Map());
    reviewRows.get(item.intern_id)!.set(item.place_id, item);
  }
  const certified = internsWithCertificate(db);
  const since = reviewsSince(db);
  // Suspensions running now or still to come, soonest first.
  const suspensionsOf = new Map<number, Suspension[]>();
  for (const row of all<SuspensionRow>(db, 'SELECT * FROM suspensions WHERE ends_on IS NULL OR ends_on >= :today ORDER BY starts_on, id', { today: todayIso() })) {
    suspensionsOf.set(row.intern_id, [...(suspensionsOf.get(row.intern_id) ?? []), toSuspension(row)]);
  }
  // Each open intern link's last moment (made, not turned off, not past it).
  const openLinks = new Map(
    all<{ intern_id: number; expires_at: string }>(db, 'SELECT intern_id, expires_at FROM intern_links WHERE revoked_at IS NULL AND expires_at > :now', {
      now: nowIso(),
    }).map((row) => [row.intern_id, row.expires_at]),
  );
  const byIntern = new Map<number, RequirementRow[]>();
  for (const row of requirementRows) {
    const list = byIntern.get(row.intern_id) ?? [];
    list.push(row);
    byIntern.set(row.intern_id, list);
  }
  return interns
    .map((row) => {
      const profile = rowToProfile(row);
      const scansNeeded = scansNeededFor(profile.batch, scansFromBatch);
      const requirements = buildRequirements(byIntern.get(row.id) ?? [], files, scansNeeded);
      return {
        id: row.id,
        fullName: formatFullName(profile),
        sortName: formatSortName(profile),
        firstName: profile.firstName,
        lastName: profile.lastName,
        hoursAsOf: row.hours_as_of ?? null,
        employeeId: profile.employeeId,
        school: profile.school,
        course: profile.course,
        department: profile.department,
        supervisor: profile.supervisor,
        startDate: profile.startDate,
        endDate: profile.endDate,
        requiredHours: profile.requiredHours,
        completedHours: profile.completedHours,
        requirementsComplete: requirements.filter((item) => requirementDone(item.status)).length,
        requirementsTotal: requirements.length,
        pendingRequirements: requirements.filter((item) => !requirementDone(item.status)).map((item) => item.key),
        requirements: requirementCells(requirements, scansNeeded),
        internshipStatus: internshipStatus(profile),
        archived: Boolean(row.archived_at),
        updatedAt: row.updated_at,
        batch: profile.batch,
        workDays: profile.workDays,
        outcome: profile.outcome,
        suspensions: suspensionsOf.get(row.id) ?? [],
        linkOpenUntil: openLinks.get(row.id) ?? null,
        detailsMissing: missingDetails(profile).length,
        reviews: summarizeReviews({
          required: settings.reviewsRequired,
          places: settings.reviewPlaces,
          hasCertificate: certified.has(row.id),
          archived: archivedBeforeReviews(row, since),
          finished: earnsCertificate(internshipStatus(profile)),
          percent: hoursProgress(profile).percent,
          openedEarly: Boolean(row.reviews_opened_at),
          statusOf: (placeId) => reviewStatusOf(reviewRows.get(row.id)?.get(placeId)),
        }),
      };
    })
    .sort((a, b) => a.sortName.localeCompare(b.sortName));
}

// ---------------------------------------------------------------------------------------------------------------
// Submission links
// ---------------------------------------------------------------------------------------------------------------

interface LinkRow {
  intern_id: number;
  token: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}

export function getLink(db: Db, internId: number): InternLinkInfo | null {
  const row = one<LinkRow>(db, 'SELECT * FROM intern_links WHERE intern_id = :id', { id: internId });
  if (!row) return null;
  return {
    token: row.token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    revoked: Boolean(row.revoked_at),
    expired: row.expires_at <= nowIso(),
  };
}

export function createLink(db: Db, internId: number, days: number): InternLinkInfo {
  const token = randomBytes(24).toString('base64url');
  const now = new Date();
  run(
    db,
    `INSERT INTO intern_links (intern_id, token, created_at, expires_at) VALUES (:id, :token, :now, :expires)
     ON CONFLICT (intern_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at,
       expires_at = excluded.expires_at, revoked_at = NULL, last_used_at = NULL`,
    {
      id: internId,
      token,
      now: now.toISOString(),
      // Open to the end of the last day, so "open until Dec 13" means all of Dec 13 in the office.
      expires: endOfOfficeDay(days, now),
    },
  );
  return getLink(db, internId)!;
}

export function revokeLink(db: Db, internId: number): void {
  run(db, 'UPDATE intern_links SET revoked_at = :now WHERE intern_id = :id AND revoked_at IS NULL', {
    id: internId,
    now: nowIso(),
  });
}

/** The intern a live link belongs to, or null when the link is unknown, revoked or expired. */
export function internForToken(db: Db, token: string): { internId: number; expiresAt: string } | null {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const row = one<LinkRow>(db, 'SELECT * FROM intern_links WHERE token = :token', { token });
  if (!row || row.revoked_at || row.expires_at <= nowIso()) return null;
  const intern = one<{ archived_at: string | null }>(db, 'SELECT archived_at FROM interns WHERE id = :id', {
    id: row.intern_id,
  });
  if (!intern || intern.archived_at) return null;
  run(db, 'UPDATE intern_links SET last_used_at = :now WHERE intern_id = :id', { id: row.intern_id, now: nowIso() });
  return { internId: row.intern_id, expiresAt: row.expires_at };
}

// ---------------------------------------------------------------------------------------------------------------
// Settings and activity
// ---------------------------------------------------------------------------------------------------------------

export function getSettings(db: Db): AppSettings {
  const settings: AppSettings = { ...DEFAULT_SETTINGS };
  for (const row of all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings')) {
    if (row.key === 'companyName' || row.key === 'companyAddress' || row.key === 'linkBaseUrl' || row.key === 'hrContact') settings[row.key] = row.value;
    else if (row.key === 'scansFromBatch') settings.scansFromBatch = /^\d{1,4}$/.test(row.value) && Number(row.value) > 0 ? Number(row.value) : null;
    else if (row.key === 'reviewsRequired') settings.reviewsRequired = row.value !== 'false' && row.value !== '0';
    else if (row.key === 'reviewPlaces') settings.reviewPlaces = parseReviewPlaces(row.value);
  }
  return settings;
}

/** The places to review as saved in Settings (anything malformed is left out). */
function parseReviewPlaces(text: string): ReviewPlace[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is ReviewPlace => Boolean(item) && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.url === 'string' && Boolean(item.id && item.name && item.url))
    .slice(0, MAX_REVIEW_PLACES)
    .map((item) => ({ id: item.id, name: item.name, url: item.url }));
}

export function saveSettings(db: Db, changes: Partial<AppSettings>): void {
  for (const [key, value] of Object.entries(changes)) {
    run(
      db,
      'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      { key, value: typeof value === 'object' ? JSON.stringify(value) : String(value ?? '') },
    );
  }
}

export function safeJsonArray(text: string): unknown[] {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Adds an entry to the activity log and returns its id. */
export function logActivity(db: Db, internId: number | null, actor: string, action: string): number {
  return run(db, 'INSERT INTO activity (intern_id, actor, action, created_at) VALUES (:intern, :actor, :action, :now)', {
    intern: internId,
    actor,
    action,
    now: nowIso(),
  }).lastInsertRowid;
}

export function listActivity(db: Db, internId: number, limit = 100): ActivityEntry[] {
  return all<{ id: number; actor: string; action: string; created_at: string }>(
    db,
    'SELECT id, actor, action, created_at FROM activity WHERE intern_id = :id ORDER BY id DESC LIMIT :limit',
    { id: internId, limit },
  ).map((row) => ({ id: row.id, actor: row.actor, action: row.action, createdAt: row.created_at }));
}

export function safeJson(text: string): Record<string, string> {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
