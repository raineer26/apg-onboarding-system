import { formatDateLong } from './format.ts';
import { REQUIREMENTS, physicalDone, scanDone } from './requirements.ts';
import type { InternProfile, RequirementState } from './types.ts';

/** Profile details the intern can fill in themselves, worth asking for when they are still empty. */
type DetailField = 'phone' | 'school' | 'course' | 'emergencyContactName' | 'requiredHours' | 'startDate';
const DETAIL_FIELDS: { key: DetailField; label: string }[] = [
  { key: 'phone', label: 'mobile number' },
  { key: 'school', label: 'school' },
  { key: 'course', label: 'course' },
  { key: 'emergencyContactName', label: 'emergency contact' },
  // Also asked on the intern link (work days are not: they start as Mon–Fri).
  { key: 'requiredHours', label: 'required OJT hours' },
  { key: 'startDate', label: 'start date' },
];

export interface ReminderInput {
  profile: Pick<InternProfile, 'firstName' | DetailField>;
  requirements: readonly RequirementState[];
  /** The intern's submission link, if one is open. */
  url?: string | null;
  /** YYYY-MM-DD the link stops working. */
  linkExpiresOn?: string | null;
  /** Places whose Google review the intern can send now and has not (the step is open on their link page). */
  reviewsToSend?: readonly string[];
}

/** Profile details still empty that the intern can fill in on their page. */
export function missingDetails(profile: ReminderInput['profile']): string[] {
  return DETAIL_FIELDS.filter((field) => (field.key === 'requiredHours' ? !profile.requiredHours : !String(profile[field.key] ?? '').trim())).map(
    (field) => field.label,
  );
}

/** What the intern still owes HR, one line each. Empty when everything is in. */
export function missingItems(requirements: readonly RequirementState[]): string[] {
  const lines: string[] = [];
  for (const def of REQUIREMENTS) {
    const state = requirements.find((item) => item.key === def.key);
    if (!state) continue;
    const scan = scanDone({ submitted: state.submitted, hasFile: Boolean(state.file), originalReceived: state.originalReceived });
    const paper = physicalDone(def, { submitted: state.submitted, hasFile: Boolean(state.file), originalReceived: state.originalReceived });
    // The CV is a file of its own (PDF or Word), not a scan of a paper.
    const copy = def.accepts === 'document' ? 'soft copy' : 'scanned copy';
    if (!scan && !paper) lines.push(`${def.label}: ${copy} and physical copy`);
    else if (!scan) lines.push(`${def.label}: ${copy}`);
    else if (!paper) lines.push(`${def.label}: physical copy`);
  }
  return lines;
}

/** A ready-to-send chat or text message listing what is still missing. HR can edit it before sending. */
export function reminderMessage({ profile, requirements, url, linkExpiresOn, reviewsToSend = [] }: ReminderInput): string {
  const items = missingItems(requirements);
  const details = missingDetails(profile);
  const name = profile.firstName.trim() || 'there';
  const lines: string[] = [];
  if (items.length === 0 && details.length === 0 && reviewsToSend.length === 0) {
    lines.push(`Hi ${name}! This is APG HR. Thank you, we have all your internship requirements.`);
    return lines.join('\n');
  }
  lines.push(`Hi ${name}! This is APG HR. To complete your internship requirements, we still need:`);
  for (const item of items) lines.push(`• ${item}`);
  if (details.length) lines.push(`• Your details: ${details.join(', ')}`);
  // Asked before the Certificate of Completion: a review of each place, with its link and a screenshot.
  if (reviewsToSend.length) lines.push(`• Google ${reviewsToSend.length === 1 ? 'review' : 'reviews'} (the link and a screenshot): ${reviewsToSend.join(', ')}`);
  lines.push('');
  const filesOrDetails = items.some((item) => /scanned copy|soft copy/.test(item)) || details.length > 0;
  const needsUpload = filesOrDetails || reviewsToSend.length > 0;
  if (url && needsUpload) {
    lines.push(
      filesOrDetails
        ? `Please upload the files and fill in your details here: ${url}`
        : `Please send ${reviewsToSend.length === 1 ? 'it' : 'them'} on the Google reviews step here: ${url}`,
    );
    if (linkExpiresOn) lines.push(`(This private link works until ${formatDateLong(linkExpiresOn)}. Please don't share it.)`);
  }
  if (items.some((item) => item.includes('physical copy'))) lines.push('Please also hand the physical copies to the HR office.');
  lines.push('Thank you!');
  return lines.join('\n');
}
