import { addDaysIso, formatDateLong, formatHours, isIsoDate, todayIso } from './format.ts';
import type { InternEditableField, InternInternshipField, InternProfile } from './types.ts';
import { DEFAULT_WORK_DAYS, WORK_DAYS, type WorkDay, dayList, formatWorkDays } from './workdays.ts';

/** Rules for what an intern types on their link page. The page checks as they type; the server checks again. */

/** Everything on the intern's page is needed except the middle name and suffix. */
export const OPTIONAL_INTERN_FIELDS: readonly InternEditableField[] = ['middleName', 'suffix'];

export const SUFFIX_OPTIONS = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'V'] as const;

/** Letters (any language), spaces, dots, hyphens and apostrophes: "Ma. Teresa", "Ar-Jee", "O'Brien". */
const NAME_PATTERN = /^\p{L}[\p{L}\p{M} .'’-]*$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A Philippine mobile number typed any common way (0917…, +63 917…, 63917…, 917…), as "0917 123 4567"; else null. */
export function normalizeMobile(text: string): string | null {
  let digits = text.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(digits)) return null;
  digits = digits.replace(/^\+/, '');
  if (digits.startsWith('63') && digits.length === 12) digits = `0${digits.slice(2)}`;
  else if (digits.startsWith('9') && digits.length === 10) digits = `0${digits}`;
  if (!/^09\d{9}$/.test(digits)) return null;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
}

/** A mobile number, or a landline with its area code, e.g. (02) 8123 4567 (7 to 11 digits). */
export function isPhoneNumber(text: string): boolean {
  if (normalizeMobile(text)) return true;
  if (!/^[\d\s()+-]+$/.test(text)) return false;
  const digits = text.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 11;
}

const digitsOf = (text: string) => {
  const mobile = normalizeMobile(text);
  return (mobile ?? text).replace(/\D/g, '');
};

/**
 * What is wrong with an intern's details, field by field (empty when all is well). `values` holds every field the
 * intern can fill in.
 */
export function checkInternDetails(values: Pick<InternProfile, InternEditableField>): Partial<Record<InternEditableField, string>> {
  const errors: Partial<Record<InternEditableField, string>> = {};
  const text = (field: InternEditableField) => String(values[field] ?? '').trim();
  const name = (field: InternEditableField, label: string, required: boolean) => {
    const value = text(field);
    if (!value) {
      if (required) errors[field] = `Type ${label}.`;
      return;
    }
    if (value.length > 60) errors[field] = 'That is too long. Use up to 60 letters.';
    else if (!NAME_PATTERN.test(value)) errors[field] = 'Use letters only (spaces, dots, hyphens and apostrophes are fine).';
  };

  name('firstName', 'your first name', true);
  name('middleName', 'your middle name', false);
  name('lastName', 'your last name', true);
  if (text('suffix') && !(SUFFIX_OPTIONS as readonly string[]).includes(text('suffix'))) errors.suffix = 'Choose a suffix from the list, or none.';
  if (values.gender !== 'male' && values.gender !== 'female') errors.gender = 'Choose your gender.';

  if (!text('phone')) errors.phone = 'Type your mobile number.';
  else if (!normalizeMobile(text('phone'))) errors.phone = 'Type an 11-digit mobile number, like 0917 123 4567.';
  if (!text('email')) errors.email = 'Type your email address.';
  else if (!EMAIL_PATTERN.test(text('email')) || text('email').length > 120) errors.email = 'Type a valid email address, like juan.delacruz@gmail.com.';
  if (!text('address')) errors.address = 'Type your home address.';
  else if (text('address').length < 10 || !/\p{L}/u.test(text('address'))) errors.address = 'Type your full address: house number, street, barangay and city.';

  name('emergencyContactName', 'the name of someone HR can call in an emergency', true);
  if (!text('emergencyContactPhone')) errors.emergencyContactPhone = 'Type their mobile or phone number.';
  else if (!isPhoneNumber(text('emergencyContactPhone'))) errors.emergencyContactPhone = 'Type a mobile number (0917 123 4567) or a landline with its area code.';
  else if (text('phone') && digitsOf(text('phone')) === digitsOf(text('emergencyContactPhone'))) {
    errors.emergencyContactPhone = 'Use the number of someone else, not your own.';
  }
  if (text('emergencyContactName') && text('emergencyContactName').toLowerCase() === `${text('firstName')} ${text('lastName')}`.toLowerCase()) {
    errors.emergencyContactName = 'Type someone else, not yourself.';
  }

  if (text('school').length < 3) errors.school = text('school') ? 'Type the full name of your school.' : 'Type your school.';
  if (text('course').length < 2) errors.course = 'Type your course or program, like BS Information Technology.';
  return errors;
}

// ---------------------------------------------------------------------------------------------------------------
// The internship details on the link page: required OJT hours, start date, work days
// ---------------------------------------------------------------------------------------------------------------

/** What the intern answers about their internship (as typed: hours may still be text). */
export interface InternshipAnswers {
  requiredHours: string | number;
  startDate: string | null;
  workDays: readonly string[];
}

/**
 * Checks the internship answers on the link page. All three are needed: the school sets the hours, the intern knows
 * their first day and the days they report.
 */
export function checkInternship(values: InternshipAnswers, today = todayIso()): Partial<Record<InternInternshipField, string>> {
  const errors: Partial<Record<InternInternshipField, string>> = {};
  const hoursText = String(values.requiredHours ?? '').trim().replace(/,/g, '');
  const hours = Number(hoursText);
  if (!hoursText) errors.requiredHours = 'Type the OJT hours your school requires, like 486.';
  else if (!Number.isFinite(hours) || hours <= 0 || hours > 5000) errors.requiredHours = 'Type the hours as a number, like 486.';
  else if (Math.round(hours * 100) !== hours * 100) errors.requiredHours = 'Use at most two decimals, like 486.5.';
  const start = values.startDate ?? '';
  if (!start) errors.startDate = 'Choose your first day at APG.';
  else if (!isIsoDate(start) || start < '2020-01-01' || start > addDaysIso(today, 366)) errors.startDate = 'Choose a real date, within the next year.';
  const days = dayList(values.workDays as string[]);
  if (!days.length || values.workDays.some((day) => !(WORK_DAYS as readonly string[]).includes(String(day)))) errors.workDays = 'Choose the days you report to APG.';
  return errors;
}

/** An internship detail as it is kept and compared: "600", "2026-06-29", "mon,tue,wed". */
export function internshipValue(profile: Pick<InternProfile, InternInternshipField>, field: InternInternshipField): string {
  if (field === 'requiredHours') return profile.requiredHours ? formatHours(profile.requiredHours) : '';
  if (field === 'startDate') return profile.startDate ?? '';
  return dayList(profile.workDays).join(',');
}

/** True while the record has nothing for this detail yet (work days: still the default Mon–Fri). */
export function internshipUnset(profile: Pick<InternProfile, InternInternshipField>, field: InternInternshipField): boolean {
  if (field === 'requiredHours') return !profile.requiredHours;
  if (field === 'startDate') return !profile.startDate;
  const days = dayList(profile.workDays);
  return !days.length || days.join(',') === DEFAULT_WORK_DAYS.join(',');
}

/** An internship detail in words: "600 h", "June 29, 2026", "Mon–Sat". */
export function internshipText(field: InternInternshipField, value: string): string {
  if (!value) return 'none';
  if (field === 'requiredHours') return `${formatHours(Number(value))} h`;
  if (field === 'startDate') return formatDateLong(value);
  return formatWorkDays(dayList(value.split(',')) as WorkDay[]) || 'none';
}
