import type { RequirementKey, RequirementStatus } from './requirements.ts';
import { todayIso } from './format.ts';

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
  department: string;
  supervisor: string;
  requiredHours: number;
  completedHours: number;
  startDate: string | null;
  endDate: string | null;
  /** Only used for certificate wording ("He is a …" / "She is a …"). */
  gender: '' | 'male' | 'female';
}

export type ProfileField = keyof InternProfile;

export const GENDER_OPTIONS: readonly { value: InternProfile['gender']; label: string }[] = [
  { value: '', label: 'Not set' },
  { value: 'male', label: 'He / his' },
  { value: 'female', label: 'She / her' },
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
  department: 'Department',
  supervisor: 'Supervisor',
  requiredHours: 'Required OJT hours',
  completedHours: 'Completed OJT hours',
  startDate: 'Start date',
  endDate: 'End date',
  gender: 'Pronouns on certificates',
};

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
  department: '',
  supervisor: '',
  requiredHours: 0,
  completedHours: 0,
  startDate: null,
  endDate: null,
  gender: '',
};

// ---------------------------------------------------------------------------------------------------------------
// Internship status (worked out from the dates and hours; never stored)
// ---------------------------------------------------------------------------------------------------------------

export type InternshipStatus = 'not_scheduled' | 'upcoming' | 'ongoing' | 'finished';

export function internshipStatus(
  profile: Pick<InternProfile, 'startDate' | 'endDate' | 'requiredHours' | 'completedHours'>,
  today: string = todayIso(),
): InternshipStatus {
  if (profile.requiredHours > 0 && profile.completedHours >= profile.requiredHours) return 'finished';
  if (!profile.startDate) return 'not_scheduled';
  if (today < profile.startDate) return 'upcoming';
  if (profile.endDate && today > profile.endDate) return 'finished';
  return 'ongoing';
}

export const INTERNSHIP_STATUS_LABEL: Record<InternshipStatus, string> = {
  not_scheduled: 'No dates yet',
  upcoming: 'Upcoming',
  ongoing: 'Ongoing',
  finished: 'Finished',
};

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
}

export interface RequirementState {
  key: RequirementKey;
  submitted: boolean;
  originalReceived: boolean;
  variant: string | null;
  file: FileInfo | null;
  status: RequirementStatus;
}

export type IssuedDocumentKey = 'work_plan' | 'coc';

export const ISSUED_DOCUMENTS: readonly { key: IssuedDocumentKey; label: string; hint: string }[] = [
  { key: 'work_plan', label: 'Internship Work Plan', hint: 'Upload the work plan once APG issues it.' },
  {
    key: 'coc',
    label: 'Certificate of Completion',
    hint: 'Prepare it in the certificate editor, or upload the signed copy.',
  },
];

export function isIssuedDocumentKey(key: string): key is IssuedDocumentKey {
  return key === 'work_plan' || key === 'coc';
}

export interface IssuedDocument {
  key: IssuedDocumentKey;
  file: FileInfo | null;
  source: 'uploaded' | 'generated' | null;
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
  /** Scanned copy received and stored. */
  scan: boolean;
  /** Physical copy received; null when the item does not need one. */
  physical: boolean | null;
}

export interface InternSummary {
  id: number;
  fullName: string;
  sortName: string;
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
  link: InternLinkInfo | null;
  /** Certificates made in the editor for this intern (Completion and awards). */
  certificates: CertificateSummary[];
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
  saved: 'Saved to record',
  uploaded: 'Signed copy uploaded',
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
  certificateNo: string;
  issueDate: string;
  status: CertificateStatus;
  file: FileInfo | null;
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

export interface HrUser {
  id: number;
  name: string;
  email: string;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthState {
  setupRequired: boolean;
  user: HrUser | null;
  /** The seeded demo account, while it is turned on and still has its demo password. Shown on the sign-in page. */
  demoAccount: { email: string; password: string } | null;
}

/** Someone who signs certificates. Each certificate ticks which of them appear at the bottom. */
export interface SignatoryPreset {
  key: string;
  name: string;
  role: string;
}

export const DEFAULT_SIGNATORIES: SignatoryPreset[] = [
  { key: 'hr_marketing_officer', name: '', role: 'HR-Marketing Officer' },
  { key: 'president', name: '', role: 'PRESIDENT/CEO' },
  { key: 'hr_marketing_associate', name: '', role: 'HR-Marketing Associate' },
  { key: 'it_admin', name: '', role: 'IT Admin' },
];

export interface AppSettings {
  companyName: string;
  companyAddress: string;
  /** Base address put in front of intern submission links, e.g. http://192.168.1.20:4310 */
  linkBaseUrl: string;
  /** Certificate numbers look like "APG - 2026 - 113". */
  certificatePrefix: string;
  /** The number the next new certificate gets. */
  nextCertificateNumber: number;
  signatories: SignatoryPreset[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  companyName: 'Alpha Premier Group of Companies OPC',
  companyAddress:
    'Unit 3104 Philippine Stock Exchange Centre, Tektite East Tower, Exchange Road, Ortigas Center, San Antonio, Pasig City',
  linkBaseUrl: '',
  certificatePrefix: 'APG',
  nextCertificateNumber: 1,
  signatories: DEFAULT_SIGNATORIES,
};

export const SETTINGS_LABELS: Record<Exclude<keyof AppSettings, 'signatories'>, string> = {
  companyName: 'Company name',
  companyAddress: 'Office address',
  linkBaseUrl: 'Link address',
  certificatePrefix: 'Certificate number prefix',
  nextCertificateNumber: 'Next certificate number',
};

/** "APG - 2026 - 007" */
export function formatCertificateNumber(prefix: string, year: string, number: number): string {
  return `${prefix.trim() || 'APG'} - ${year} - ${String(number).padStart(3, '0')}`;
}

/** What an intern sees on their submission page. No files are sent back, only names and dates. */
export interface SubmissionView {
  firstName: string;
  companyName: string;
  expiresAt: string;
  profile: Pick<InternProfile, InternEditableField>;
  requirements: {
    key: RequirementKey;
    submitted: boolean;
    variant: string | null;
    fileName: string | null;
    uploadedAt: string | null;
  }[];
}

export interface ApiErrorBody {
  error: string;
  field?: string;
}
