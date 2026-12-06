import type { RequirementKey, RequirementStatus } from './requirements.ts';
import { todayIso } from './format.ts';
import { DEFAULT_WORK_DAYS, type WorkDay } from './workdays.ts';
import type { Suspension } from './suspensions.ts';

// ---------------------------------------------------------------------------------------------------------------
// Intern profile
// ---------------------------------------------------------------------------------------------------------------

export interface InternProfile {
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  email: string;
  phone: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  school: string;
  course: string;
  /** APG's ID for the intern, e.g. APG-2026-108, the same as in the attendance system. Printed on certificates. */
  employeeId: string;
  department: string;
  /** Not shown anywhere: APG does not assign supervisors to interns yet. Kept so it can come back without a migration. */
  supervisor: string;
  requiredHours: number;
  completedHours: number;
  startDate: string | null;
  endDate: string | null;
  /** Only used for certificate wording ("He is a …" / "She is a …"). */
  gender: '' | 'male' | 'female';
  /** HR's intake group, e.g. 10 for "Batch 10"; null until the intern is put in one. */
  batch: number | null;
  /** The days the intern reports. The pace and the estimated end date count only these. */
  workDays: WorkDay[];
  /** How the internship ended, set by HR; shown as the status from then on. Empty while it is going on. */
  outcome: InternOutcome;
  /** HR's notes about the intern (the HR sheet's "Notes/Remarks"). */
  remarks: string;
}

/** How an internship ended, as HR records it. */
export type InternOutcome = '' | 'completed' | 'incomplete' | 'terminated';

export const OUTCOME_OPTIONS: readonly { value: InternOutcome; label: string }[] = [
  { value: '', label: 'Not ended yet' },
  { value: 'completed', label: 'Completed' },
  { value: 'incomplete', label: 'Incomplete' },
  { value: 'terminated', label: 'Terminated' },
];

export type ProfileField = keyof InternProfile;

/** Employee IDs look like APG-2026-108: the year the ID was made, then a number. */
export const EMPLOYEE_ID_PATTERN = /^APG-\d{4}-\d{3,5}$/;

/** Tidies an employee ID as typed, e.g. "apg 2026 108" becomes "APG-2026-108". */
export function normalizeEmployeeId(value: string): string {
  const compact = value.trim().toUpperCase().replace(/[\s_–—]+/g, '-').replace(/-+/g, '-');
  const match = /^APG-?(\d{4})-?(\d{1,5})$/.exec(compact);
  return match ? `APG-${match[1]}-${match[2].padStart(3, '0')}` : compact;
}

export const GENDER_OPTIONS: readonly { value: InternProfile['gender']; label: string }[] = [
  { value: '', label: 'Not set' },
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

/** Fields an intern may fill in through their submission link. Hours, dates and assignment stay with HR. */
export const INTERN_EDITABLE_FIELDS = [
  'firstName',
  'middleName',
  'lastName',
  'suffix',
  'email',
  'phone',
  'address',
  'emergencyContactName',
  'emergencyContactPhone',
  'school',
  'course',
  'gender',
] as const satisfies readonly ProfileField[];

export type InternEditableField = (typeof INTERN_EDITABLE_FIELDS)[number];

/**
 * The internship details an intern also answers through their link (the school sets the hours; they know their first
 * day and their schedule). An answer fills the record only where the field is still empty (work days: still the default
 * Mon–Fri). Where HR, the HR sheet or the attendance system already set something different, the answer waits as a
 * proposal until HR uses it or keeps theirs, so nothing HR set is overwritten without HR choosing it.
 */
export const INTERN_INTERNSHIP_FIELDS = ['requiredHours', 'startDate', 'workDays'] as const satisfies readonly ProfileField[];

export type InternInternshipField = (typeof INTERN_INTERNSHIP_FIELDS)[number];

/** What an intern sent through their link for an internship detail HR had already filled differently. */
export interface ProfileProposal {
  id: number;
  field: InternInternshipField;
  /** As sent: "600", "2026-06-29", "mon,tue,wed,thu,fri,sat". */
  value: string;
  /** What the record had when it was sent, in the same form. */
  current: string;
  createdAt: string;
  /** null while it waits for HR; "used" or "kept" once HR chose. */
  resolution: 'used' | 'kept' | null;
}

export const PROFILE_FIELD_LABELS: Record<ProfileField, string> = {
  firstName: 'First name',
  middleName: 'Middle name',
  lastName: 'Last name',
  suffix: 'Suffix',
  email: 'Email',
  phone: 'Mobile number',
  address: 'Home address',
  emergencyContactName: 'Emergency contact',
  emergencyContactPhone: 'Emergency contact number',
  school: 'School',
  course: 'Course or program',
  employeeId: 'Employee ID',
  department: 'Role',
  supervisor: 'Supervisor',
  requiredHours: 'Required OJT hours',
  completedHours: 'Completed OJT hours',
  startDate: 'Start date',
  endDate: 'End date',
  gender: 'Gender',
  batch: 'Batch',
  workDays: 'Work days',
  outcome: 'Outcome',
  remarks: 'Remarks',
};

/**
 * A profile field as the Edit profile form shows it: '' for nothing, days joined with commas, and no hours as ''.
 * The form and the server compare these to save only what HR changed and to notice a change made meanwhile.
 */
export function profileFieldText(profile: InternProfile, key: ProfileField): string {
  const value = profile[key];
  if (value === null || value === undefined) return '';
  if (key.endsWith('Hours') && value === 0) return '';
  return Array.isArray(value) ? value.join(',') : String(value);
}

export const EMPTY_PROFILE: InternProfile = {
  firstName: '',
  middleName: '',
  lastName: '',
  suffix: '',
  email: '',
  phone: '',
  address: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  school: '',
  course: '',
  employeeId: '',
  department: '',
  supervisor: '',
  requiredHours: 0,
  completedHours: 0,
  startDate: null,
  endDate: null,
  gender: '',
  batch: null,
  workDays: [...DEFAULT_WORK_DAYS],
  outcome: '',
  remarks: '',
};

// ---------------------------------------------------------------------------------------------------------------
// Internship status (worked out from the dates and hours, or the outcome HR set)
// ---------------------------------------------------------------------------------------------------------------

/** `finished` is worked out from the hours and dates; `completed`, `incomplete` and `terminated` are HR's outcome. */
export type InternshipStatus = 'not_scheduled' | 'upcoming' | 'ongoing' | 'finished' | 'completed' | 'incomplete' | 'terminated';

export function internshipStatus(
  profile: Pick<InternProfile, 'startDate' | 'endDate' | 'requiredHours' | 'completedHours'> & { outcome?: InternOutcome },
  today: string = todayIso(),
): InternshipStatus {
  if (profile.outcome) return profile.outcome;
  if (profile.requiredHours > 0 && profile.completedHours >= profile.requiredHours) return 'finished';
  if (!profile.startDate) return 'not_scheduled';
  if (today < profile.startDate) return 'upcoming';
  // Past the end date counts as finished only when no hours are tracked; with hours still short the internship goes
  // on (the record says the end date has passed), so it is not yet due a certificate.
  if (profile.endDate && today > profile.endDate && !(profile.requiredHours > 0)) return 'finished';
  return 'ongoing';
}

export const INTERNSHIP_STATUS_LABEL: Record<InternshipStatus, string> = {
  not_scheduled: 'No dates yet',
  upcoming: 'Upcoming',
  ongoing: 'Ongoing',
  // Not "Finished", which read like Completed: the hours are done, and HR has yet to mark the internship Completed.
  finished: 'Hours done',
  completed: 'Completed',
  incomplete: 'Incomplete',
  terminated: 'Terminated',
};

/** Hours done (or past the end date with no hours to count), or Completed by HR: due a Certificate of Completion. */
export function earnsCertificate(status: InternshipStatus): boolean {
  return status === 'finished' || status === 'completed';
}

// ---------------------------------------------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------------------------------------------

export interface FileInfo {
  id: number;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  /** "Intern link" or the HR account's name. */
  uploadedBy: string;
  /** Where to open it, when that is not this app's /api/files/:id (Certify showing a file kept in Onboard). */
  url?: string;
}

export interface RequirementState {
  key: RequirementKey;
  submitted: boolean;
  originalReceived: boolean;
  variant: string | null;
  file: FileInfo | null;
  status: RequirementStatus;
  /** The intern said on their link page that they will send this later (cleared once a file comes in). */
  later: boolean;
  /** The day the physical copy came in: set when it is ticked, and HR can change it. */
  receivedOn: string | null;
  /** HR marked this requirement as not needed for this intern (the HR sheet's "N/A"). */
  notNeeded: boolean;
}

export type IssuedDocumentKey = 'work_plan' | 'coc';

export const ISSUED_DOCUMENTS: readonly { key: IssuedDocumentKey; label: string; hint: string }[] = [
  { key: 'work_plan', label: 'Internship Work Plan', hint: 'Upload the work plan once APG issues it.' },
  {
    key: 'coc',
    label: 'Certificate of Completion',
    hint: 'Made in APG Certify, or upload the signed copy.',
  },
];

export function isIssuedDocumentKey(key: string): key is IssuedDocumentKey {
  return key === 'work_plan' || key === 'coc';
}

export interface IssuedDocument {
  key: IssuedDocumentKey;
  file: FileInfo | null;
  /** `outside`: a Certificate of Completion given before APG Onboard, recorded without its PDF. */
  source: 'uploaded' | 'generated' | 'outside' | null;
  /** For `outside`: the day it was given, when known. */
  issuedOn?: string | null;
}

export interface InternLinkInfo {
  token: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
  expired: boolean;
}

/** One requirement in the list view: enough to draw the checklist overview without loading every record. */
export interface RequirementCell {
  key: RequirementKey;
  status: RequirementStatus;
  /** Scanned copy received and stored; null when none is asked for (a batch before scanned copies started). */
  scan: boolean | null;
  /** Physical copy received; null when the item does not need one. */
  physical: boolean | null;
}

export interface InternSummary {
  id: number;
  fullName: string;
  sortName: string;
  /** For telling whether someone being added is already on the list. */
  firstName: string;
  lastName: string;
  /** The day the hours rendered were counted up to (set with the hours); null when not known. */
  hoursAsOf: string | null;
  employeeId: string;
  school: string;
  course: string;
  department: string;
  supervisor: string;
  startDate: string | null;
  endDate: string | null;
  requiredHours: number;
  completedHours: number;
  requirementsComplete: number;
  requirementsTotal: number;
  pendingRequirements: RequirementKey[];
  requirements: RequirementCell[];
  internshipStatus: InternshipStatus;
  archived: boolean;
  updatedAt: string;
  batch: number | null;
  workDays: WorkDay[];
  outcome: InternOutcome;
  /** Suspensions running now or still to come (rare), soonest first. */
  suspensions: Suspension[];
  /** When the intern's link stops working, while it is open (made, not turned off, not past its last day); else null. */
  linkOpenUntil: string | null;
  /** How many details an intern link asks for are still blank (mobile number, school, course, emergency contact). */
  detailsMissing: number;
  /** Where the intern stands on the Google reviews asked for before their Certificate of Completion. */
  reviews: ReviewsSummary;
}

/** A batch with how many interns are in it (all, and those not archived). */
export interface BatchInfo {
  number: number;
  startsOn: string | null;
  notes: string;
  interns: number;
  current: number;
}

export interface InternRecord {
  id: number;
  fullName: string;
  profile: InternProfile;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  internshipStatus: InternshipStatus;
  requirements: RequirementState[];
  documents: IssuedDocument[];
  /** The day the hours rendered were counted up to (set with the hours); null when not known. */
  hoursAsOf: string | null;
  link: InternLinkInfo | null;
  /** The intern's school from the school directory (matched by name), or null when it is not in the directory. */
  school: (SchoolContact & { id: number; name: string }) | null;
  /** The picture of the front of the intern's printed company ID (from the attendance system), if there is one. */
  idCard: FileInfo | null;
  /** When the intern pressed "Submit to HR" on their link page, or null. */
  submittedAt: string | null;
  /** False for an intern in a batch before scanned copies started (Settings): only physical copies are asked for. */
  scansNeeded: boolean;
  /** Every suspension the intern has had, newest first (past ones too). */
  suspensions: Suspension[];
  /** Internship details the intern sent through their link that differ from the record and wait for HR. */
  proposals: ProfileProposal[];
  /** The Google reviews asked for before the Certificate of Completion, one per place in Settings. */
  reviews: InternReviews;
}

// ---------------------------------------------------------------------------------------------------------------
// Google reviews before the Certificate of Completion (see reviews.ts)
// ---------------------------------------------------------------------------------------------------------------

/** A place interns review on Google Maps (Settings). */
export interface ReviewPlace {
  id: string;
  name: string;
  /** Its Google Maps link, opened from the intern's link page. */
  url: string;
}

/**
 * - none: nothing sent yet
 * - sent: the intern sent the review's link and a screenshot; HR has yet to check
 * - verified: HR saw the review on Google Maps
 * - not_found: HR could not find it; the intern can send again
 * - waived: an admin let it go, with a reason
 */
export type ReviewStatus = 'none' | 'sent' | 'verified' | 'not_found' | 'waived';

export interface ReviewsSummary {
  /** The rule is on and applies to this intern (a current intern with no Certificate of Completion yet). */
  asked: boolean;
  /** Asked, and the step can be used on their link page. */
  open: boolean;
  /** Nothing holds the certificate back: not asked, or every place verified or waived. */
  cleared: boolean;
  /** Places verified or waived, of `total`. */
  done: number;
  total: number;
  /** Sent by the intern and waiting for HR. */
  toCheck: number;
  /** Still to send (nothing yet, or HR could not find it). */
  toSend: number;
}

export interface InternReview {
  place: ReviewPlace;
  status: ReviewStatus;
  /** The review's own link on Google Maps, as the intern sent it. */
  link: string;
  screenshot: FileInfo | null;
  sentAt: string | null;
  checkedAt: string | null;
  checkedBy: string | null;
  /** Why it was waived, or what HR told the intern when it was not found. */
  note: string;
  /** Other interns who sent this very link (a review can only be one person's). */
  sameLinkAs: string[];
}

export interface InternReviews extends ReviewsSummary {
  /** HR opened the step before the intern reached 90% of their hours. */
  openedEarly: boolean;
  items: InternReview[];
}

/** One person from an attendance system backup, and what importing them would do here. */
export interface AttendanceImportRow {
  employeeId: string;
  name: string;
  role: string;
  /** Hours rendered, worked out from the attendance log (8:00 to 17:00, less the 12:00–13:00 lunch, at most 8 a day). */
  hours: number;
  days: number;
  firstDay: string | null;
  hasIdCard: boolean;
  /** create: new record; update: the record with this employee ID; clash: that ID belongs to someone else here. */
  action: 'create' | 'update' | 'clash';
  internId: number | null;
  /** For a clash, the name on the record that already has the ID. */
  existingName: string | null;
}

export interface AttendanceImportReport {
  rows: AttendanceImportRow[];
  /** People in the backup without an APG employee ID (e.g. an admin card), left out. */
  skipped: number;
  applied: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------------------------------------------

export type CertificateKind = 'completion' | 'best_listing' | 'best_inquiries' | 'custom';

export interface CertificateKindInfo {
  key: CertificateKind;
  label: string;
  /** Awards can be given more than once (one per period); each intern has one Certificate of Completion. */
  award: boolean;
  /** Free-hand certificates can go to anyone (an intern, a group or someone outside the system). */
  freeHand: boolean;
  description: string;
}

export const CERTIFICATE_KINDS: readonly CertificateKindInfo[] = [
  {
    key: 'completion',
    label: 'Certificate of Completion',
    award: false,
    freeHand: false,
    description: 'For an intern who has finished their OJT hours. One per intern.',
  },
  {
    key: 'best_listing',
    label: 'Best in Listing',
    award: true,
    freeHand: false,
    description: 'Award for outstanding property listings.',
  },
  {
    key: 'best_inquiries',
    label: 'Best in Inquiries',
    award: true,
    freeHand: false,
    description: 'Award for outstanding handling of client inquiries.',
  },
  {
    key: 'custom',
    label: 'Custom certificate',
    award: true,
    freeHand: true,
    description: 'Free-hand: for events like "Mr. and Ms. APG". Every line can be changed.',
  },
];

export function isCertificateKind(value: unknown): value is CertificateKind {
  return CERTIFICATE_KINDS.some((kind) => kind.key === value);
}

export function certificateKindInfo(kind: CertificateKind): CertificateKindInfo {
  return CERTIFICATE_KINDS.find((item) => item.key === kind)!;
}

/**
 * - draft: being prepared in the editor, no PDF saved yet
 * - saved: the PDF from the editor is saved (to the intern's record when there is one)
 * - uploaded: (Completion only) a signed scan was uploaded to the record instead
 */
export type CertificateStatus = 'draft' | 'saved' | 'uploaded';

export const CERTIFICATE_STATUS_LABEL: Record<CertificateStatus, string> = {
  draft: 'Draft',
  saved: 'Issued',
  uploaded: 'Issued (signed copy)',
};

export interface CertificateSummary {
  id: number;
  /** Free-hand certificates may have no intern. */
  internId: number | null;
  /** The intern's name, or the name typed for a free-hand certificate. */
  internName: string;
  kind: CertificateKind;
  templateKey: string;
  awardPeriod: string;
  /** Free-hand certificates: the award or event, e.g. "Mr. Valentine 2026". */
  awardTitle: string;
  issueDate: string;
  status: CertificateStatus;
  file: FileInfo | null;
  /** Group certificates: the members' names (interns' current names from Onboard). */
  members: string[];
  /** Issued, then edited: the issued PDF has the earlier text until it is issued again. */
  changedSinceIssued: boolean;
  editedFields: number;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEntry {
  id: number;
  actor: string;
  action: string;
  createdAt: string;
}

/** Admins can do everything. Staff can do the daily work but not delete records, change Settings or manage accounts. */
export type HrRole = 'admin' | 'staff';

export const HR_ROLES: readonly { value: HrRole; label: string; hint: string }[] = [
  { value: 'admin', label: 'Admin', hint: 'Everything, including Settings, accounts, backups and deleting records.' },
  { value: 'staff', label: 'Staff', hint: 'Daily work: records, checklists, hours, links and certificates.' },
];

/** One thing an intern did through their link, for the bell in Onboard's header. */
export interface NotificationItem {
  /** The activity log entry. */
  id: number;
  internId: number | null;
  internName: string;
  /** As the activity log words it: "Uploaded Medical Certificate: scan.pdf", "Submitted their onboarding details (…)". */
  action: string;
  createdAt: string;
  /** New since this HR account last opened the bell. */
  unseen: boolean;
  /** When the intern sent an internship detail that differs from the record: HR can use it or keep theirs from the bell. */
  proposal?: ProfileProposal | null;
  /** The record tab this line is about, when it is not the first one (a Google review opens OJT details). */
  opens?: 'hours';
}

export interface NotificationsView {
  /** How many are new since this HR account last opened the bell (may be more than the list shows). */
  unseen: number;
  items: NotificationItem[];
}

export interface HrUser {
  id: number;
  name: string;
  email: string;
  role: HrRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

/** A response from something that can be undone for a short while ("Undo" in the message that follows). */
export type WithUndo<T> = T & { undoId: number | null };

/** One line in the system-wide activity log. */
export interface ActivityLogEntry {
  id: number;
  actor: string;
  action: string;
  createdAt: string;
  internId: number | null;
  internName: string | null;
}

/** One page of the activity log, newest first (`?page=` from 1, `?size=` up to 50). */
export interface ActivityLogPage {
  entries: ActivityLogEntry[];
  /** How many entries match the search, on all pages. */
  total: number;
  page: number;
  size: number;
  actors: string[];
}

export interface BackupStatus {
  /** Folder on the server PC that gets a copy every day; empty when off. */
  folder: string;
  keep: number;
  lastAt: string | null;
  lastFile: string | null;
  lastSize: number | null;
  lastError: string | null;
}

/** A school in the directory, with its OJT coordinator's contact details. */
export interface SchoolContact {
  coordinator: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
}

export interface SchoolEntry extends SchoolContact {
  /** Null for a school that interns list but that has no directory entry yet. */
  id: number | null;
  name: string;
  interns: { id: number; name: string; archived: boolean }[];
  updatedAt: string | null;
}

/** One line of the "Needs attention" panel on the Interns page. */
export type AttentionKey = 'certificate' | 'reviews' | 'physical' | 'scan' | 'links' | 'behind' | 'ending';

export interface AttentionItem {
  key: AttentionKey;
  tone: 'danger' | 'warning' | 'info';
  count: number;
  /** The interns it is about, each with a short note (e.g. which papers). */
  interns: { id: number; name: string; note: string }[];
}

/** Counts shown next to APG Certify's section menu. */
export interface Overview {
  /** Certificates started in the editor but not saved as a PDF yet. */
  certificateDrafts: number;
}

// ---------------------------------------------------------------------------------------------------------------
// The bridge: what APG Onboard tells APG Certify (server to server, with the app key)
// ---------------------------------------------------------------------------------------------------------------

/** The Certificate of Completion on an intern's Documents tab in Onboard. */
export interface CompletionSlot {
  /** generated: issued from Certify; uploaded: a signed copy HR uploaded in Onboard. */
  source: 'uploaded' | 'generated';
  file: FileInfo;
  issuedAt: string;
}

/**
 * An intern as Certify lists them: enough to pick the right person. The details a certificate prints come with one
 * intern at a time (CertifyInternDetail); papers, hours, contact details and links stay in Onboard.
 */
export interface CertifyIntern extends Pick<InternSummary, 'id' | 'fullName' | 'sortName' | 'employeeId' | 'department' | 'archived'> {
  coc: CompletionSlot | null;
  /** Set while the intern's Google reviews hold their Certificate of Completion back: how many are verified, of how many. */
  reviewsHold: { done: number; total: number } | null;
}

/** A certificate an intern received, as Onboard lists it on their Documents tab (from Certify). */
export interface InternCertificate {
  id: number;
  kind: CertificateKind;
  /** "Best in Listing · October 2026", "Mr. and Ms. APG". */
  title: string;
  status: CertificateStatus;
  /** Set when the intern is one of a group's members: the group's name. */
  group: string | null;
  updatedAt: string;
}

/** One intern with the profile facts certificates print (contact details left out). */
export interface CertifyInternDetail {
  intern: CertifyIntern;
  profile: InternProfile;
}

export interface AuthState {
  setupRequired: boolean;
  user: HrUser | null;
  /** When the current sign-in ends (ISO time), so the screens can warn a few minutes before. */
  sessionExpiresAt?: string | null;
  /** The seeded demo account, while it is turned on and still has its demo password. Shown on the sign-in page. */
  demoAccount: { email: string; password: string } | null;
}

/** Someone who signs certificates. Each certificate ticks which of them appear at the bottom. */
export interface SignatoryPreset {
  key: string;
  name: string;
  role: string;
  /** Their uploaded signature picture (a stored file), if any. */
  signatureId?: number | null;
}

/** At most this many people in the signatory list (a certificate prints up to four of them). */
export const MAX_SIGNATORIES = 10;

/** Signatories added in Settings, beyond APG's four standard roles, have keys like "custom_lq3x9k2a". */
export function isCustomSignatoryKey(key: string): boolean {
  return /^custom_[a-z0-9]{4,24}$/.test(key);
}

/** Someone added in the editor for one certificate only (not saved to Settings), e.g. "once_lq3x9k2a". */
export function isOneOffSignatoryKey(key: string): boolean {
  return /^once_[a-z0-9]{4,24}$/.test(key);
}

/** A fresh key for a signatory added in Settings ("custom") or for one certificate only ("once"). */
export function newSignatoryKey(kind: 'custom' | 'once'): string {
  return `${kind}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** APG's signatories, pre-filled. Names and roles can be changed in Settings, or for one certificate in the editor. */
export const DEFAULT_SIGNATORIES: SignatoryPreset[] = [
  { key: 'hr_marketing_officer', name: 'MS. JEAN ASHLEY S. CHICO', role: 'HR-Marketing Officer' },
  { key: 'president', name: 'MR. MARK ANTHONY SANTOS', role: 'PRESIDENT/CEO' },
  { key: 'hr_marketing_associate', name: 'MS. MA. BEATRIZ B. CONOS', role: 'HR-Marketing Associate' },
  { key: 'it_admin', name: 'DEIGN GREY O. LAZARO', role: 'IT Administrator' },
];

/** APG Onboard's settings. */
export interface AppSettings {
  companyName: string;
  companyAddress: string;
  /** Base address put in front of intern submission links, e.g. http://192.168.1.20:4310 */
  linkBaseUrl: string;
  /** The first batch asked for scanned copies; earlier batches handed in physical copies only. Null: every batch. */
  scansFromBatch: number | null;
  /** How interns reach HR (a mobile number, an email): shown when an intern link no longer works. Empty: not shown. */
  hrContact: string;
  /** The places interns review on Google Maps before their Certificate of Completion. */
  reviewPlaces: ReviewPlace[];
  /** While on, a Certificate of Completion (and marking an internship Completed) waits for the reviews. */
  reviewsRequired: boolean;
}

/** APG's two Google Maps listings, pre-filled; Settings can change them. */
export const DEFAULT_REVIEW_PLACES: ReviewPlace[] = [
  { id: 'apg', name: 'Alpha Premier Group of Companies', url: 'https://maps.app.goo.gl/qcqDj1kpntvsDbKV9' },
  { id: 'virtual-office', name: 'Virtual Office Alpha Premier Group', url: 'https://maps.app.goo.gl/5StH5ytsiw39Jetf6' },
];

const APG_NAME = 'Alpha Premier Group of Companies OPC';
const APG_ADDRESS =
  'Unit 3104 Philippine Stock Exchange Centre, Tektite East Tower, Exchange Road, Ortigas Center, San Antonio, Pasig City';

export const DEFAULT_SETTINGS: AppSettings = {
  companyName: APG_NAME,
  companyAddress: APG_ADDRESS,
  linkBaseUrl: '',
  scansFromBatch: null,
  hrContact: '',
  reviewPlaces: DEFAULT_REVIEW_PLACES,
  reviewsRequired: true,
};

export const SETTINGS_LABELS: Record<keyof AppSettings, string> = {
  companyName: 'Company name',
  companyAddress: 'Office address',
  linkBaseUrl: 'Link address',
  scansFromBatch: 'Scanned copies start with Batch',
  hrContact: 'HR contact for interns',
  reviewPlaces: 'Places to review on Google Maps',
  reviewsRequired: 'Google reviews before the Certificate of Completion',
};

/** APG Certify's settings: what certificates print besides the person's own details. */
export interface CertifySettings {
  companyName: string;
  companyAddress: string;
  signatories: SignatoryPreset[];
}

export const DEFAULT_CERTIFY_SETTINGS: CertifySettings = {
  companyName: APG_NAME,
  companyAddress: APG_ADDRESS,
  signatories: DEFAULT_SIGNATORIES,
};

/** What an intern sees on their submission page. No files are sent back, only names and dates. */
export interface SubmissionView {
  firstName: string;
  companyName: string;
  expiresAt: string;
  /** When the intern last pressed "Submit to HR", or null. */
  submittedAt: string | null;
  /** They changed details or files through the link after submitting. */
  changedSinceSubmit: boolean;
  profile: Pick<InternProfile, InternEditableField>;
  /**
   * Required OJT hours, start date and work days: what the record has, or what the intern sent where HR has yet to
   * confirm it (those fields are listed in `pending`).
   */
  internship: { requiredHours: number; startDate: string | null; workDays: WorkDay[]; pending: InternInternshipField[] };
  requirements: {
    key: RequirementKey;
    submitted: boolean;
    variant: string | null;
    fileName: string | null;
    uploadedAt: string | null;
    /** "I'll send this later" is ticked. */
    later: boolean;
  }[];
  /**
   * The Google reviews step, or null when this intern is not asked for them. While `open` is false the step shows
   * greyed out: it opens at `opensAtPercent` of the required hours (or when HR opens it).
   */
  reviews: {
    open: boolean;
    opensAtPercent: number;
    /** Hours rendered of required, 0–100, or null when required hours are not set. */
    percent: number | null;
    places: {
      id: string;
      name: string;
      url: string;
      status: ReviewStatus;
      link: string;
      /** The screenshot's file name (the picture itself is never sent back). */
      screenshotName: string | null;
      sentAt: string | null;
      /** What HR said when the review was not found. */
      note: string;
    }[];
  } | null;
}

export interface ApiErrorBody {
  error: string;
  field?: string;
}
