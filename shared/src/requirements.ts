/**
 * APG's onboarding requirements. Every intern gets one checklist row per item.
 *
 * - `needsOriginal`: the signed paper original is kept in the HR cabinet, so the row also has an
 *   "Original received" checkbox, and the stored file must be a scan of it.
 * - `accepts`: which file types can be uploaded for the item.
 */
export type FileKind = 'scan' | 'document';

export interface RequirementVariant {
  value: string;
  label: string;
}

export interface RequirementDefinition {
  key: RequirementKey;
  label: string;
  shortLabel: string;
  needsOriginal: boolean;
  accepts: FileKind;
  /** One line shown to HR and on the intern's submission page. */
  hint: string;
  variants?: readonly RequirementVariant[];
}

export const REQUIREMENT_KEYS = [
  'medical_certificate',
  'clearance',
  'mou',
  'endorsement_letter',
  'resume',
] as const;

export type RequirementKey = (typeof REQUIREMENT_KEYS)[number];

export const REQUIREMENTS: readonly RequirementDefinition[] = [
  {
    key: 'medical_certificate',
    label: 'Medical Certificate',
    shortLabel: 'Medical',
    needsOriginal: true,
    accepts: 'scan',
    hint: 'Scanned copy of the signed medical certificate.',
  },
  {
    key: 'clearance',
    label: 'NBI or Police Clearance',
    shortLabel: 'Clearance',
    needsOriginal: true,
    accepts: 'scan',
    hint: 'Scanned copy of the NBI or police clearance.',
    variants: [
      { value: 'nbi', label: 'NBI Clearance' },
      { value: 'police', label: 'Police Clearance' },
    ],
  },
  {
    key: 'mou',
    label: 'Memorandum of Understanding (MOU)',
    shortLabel: 'MOU',
    needsOriginal: true,
    accepts: 'scan',
    hint: 'Scanned copy of the signed MOU.',
  },
  {
    key: 'endorsement_letter',
    label: 'Recommendation or Endorsement Letter',
    shortLabel: 'Endorsement',
    needsOriginal: true,
    accepts: 'scan',
    hint: 'Scanned copy of the signed letter from your school.',
  },
  {
    key: 'resume',
    label: 'CV or Résumé',
    shortLabel: 'CV',
    needsOriginal: false,
    accepts: 'document',
    hint: 'Your CV or résumé as a PDF or Word file.',
  },
];

/**
 * Guesses which requirement a file is from its name, e.g. "NBI Clearance - Ana.pdf" → clearance (NBI),
 * "CV_Ana.docx" → resume. Null when the name gives no clue.
 */
export function guessRequirement(fileName: string): { key: RequirementKey; variant?: string } | null {
  const name = ` ${fileName.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9é]+/g, ' ')} `;
  // Short words must stand alone, so "Mount Carmel" is not an MOU and "CvSU" is not a CV.
  if (/ (medical|med ?cert|health|fit to work)/.test(name)) return { key: 'medical_certificate' };
  if (/ nbi(?![a-z])/.test(name)) return { key: 'clearance', variant: 'nbi' };
  if (/ (police|clearance)/.test(name)) return { key: 'clearance', variant: /police/.test(name) ? 'police' : undefined };
  if (/ (mou|moa)(?![a-z])| (memorandum|agreement)/.test(name)) return { key: 'mou' };
  if (/ (endorse|recommend|referral)/.test(name)) return { key: 'endorsement_letter' };
  if (/ (cv|resume|résumé)(?![a-z])| curriculum vitae/.test(name)) return { key: 'resume' };
  return null;
}

export function getRequirement(key: string): RequirementDefinition | undefined {
  return REQUIREMENTS.find((item) => item.key === key);
}

export function isRequirementKey(key: string): key is RequirementKey {
  return (REQUIREMENT_KEYS as readonly string[]).includes(key);
}

/** File types per kind. Scans of legal documents are PDFs or photos; a CV may also be a Word file. */
export const ACCEPTED_MIME_TYPES: Record<FileKind, readonly string[]> = {
  scan: ['application/pdf', 'image/jpeg', 'image/png'],
  document: [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
};

export const ACCEPT_ATTRIBUTE: Record<FileKind, string> = {
  scan: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png',
  document: '.pdf,.jpg,.jpeg,.png,.doc,.docx',
};

export const ACCEPT_DESCRIPTION: Record<FileKind, string> = {
  scan: 'PDF, JPG or PNG',
  document: 'PDF, Word, JPG or PNG',
};

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export type RequirementStatus = 'complete' | 'needs_original' | 'needs_scan' | 'missing';

/**
 * Each item has two parts:
 * - the scanned copy: `submitted` (HR's "received" box) and the stored file;
 * - the physical copy: `originalReceived`, the signed paper filed in the HR cabinet (not needed for the CV).
 */
export interface RequirementProgress {
  submitted: boolean;
  originalReceived: boolean;
  hasFile: boolean;
}

export function scanDone(state: RequirementProgress): boolean {
  return state.submitted && state.hasFile;
}

export function physicalDone(def: RequirementDefinition, state: RequirementProgress): boolean {
  return !def.needsOriginal || state.originalReceived;
}

/**
 * - missing: nothing received yet
 * - needs_scan: some of it is in, but the scanned copy is not stored yet
 * - needs_original: the scan is stored, but the physical copy is not in the cabinet yet
 * - complete: everything the item needs is in
 */
export function requirementStatus(def: RequirementDefinition, state: RequirementProgress): RequirementStatus {
  const scan = scanDone(state);
  const physical = physicalDone(def, state);
  if (scan && physical) return 'complete';
  if (scan) return 'needs_original';
  if (!state.submitted && !state.hasFile && !(def.needsOriginal && state.originalReceived)) return 'missing';
  return 'needs_scan';
}

export const REQUIREMENT_STATUS_LABEL: Record<RequirementStatus, string> = {
  complete: 'Complete',
  needs_original: 'Physical copy pending',
  needs_scan: 'Scanned copy pending',
  missing: 'Not submitted',
};

export const REQUIREMENT_GROUPS: readonly { key: string; title: string; hint: string; needsOriginal: boolean }[] = [
  {
    key: 'signed',
    title: 'Signed documents',
    hint: 'Needs a scanned copy here and the physical copy in the HR cabinet.',
    needsOriginal: true,
  },
  { key: 'soft', title: 'Soft copy only', hint: 'A PDF or Word file is enough.', needsOriginal: false },
];
