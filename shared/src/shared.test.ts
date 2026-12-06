import { describe, expect, it } from 'vitest';
import {
  certificateBundleName,
  DEFAULT_REVIEW_PLACES,
  googleMapsLink,
  reviewsHoldMessage,
  summarizeReviews,
  type ReviewStatus,
  checkInternship,
  internshipText,
  internshipUnset,
  internshipValue,
  EMPLOYEE_ID_PATTERN,
  EMPTY_PROFILE,
  normalizeEmployeeId,
  REQUIREMENTS,
  formatWorkDays,
  parseWorkDays,
  requirementDone,
  certificateTexts,
  certificateValues,
  checkInternDetails,
  joinNames,
  normalizeMobile,
  tidyName,
  formatFullName,
  formatHoursCompact,
  formatHoursMinutes,
  guessRequirement,
  hoursFromParts,
  hoursProgress,
  shownEndText,
  missingItems,
  reminderMessage,
  type RequirementState,
  weekdaysBetween,
  internshipStatus,
  layoutField,
  layoutSignatures,
  missingTokens,
  parseParagraphs,
  type SignatureStyle,
  ordinal,
  requirementStatus,
  scansNeededFor,
  resolveTemplateText,
  unresolvedPlaceholders,
  wrapLines,
  type CertificateTemplate,
  WORK_DAYS,
  type WorkDay,
} from './index.ts';

const medical = REQUIREMENTS.find((item) => item.key === 'medical_certificate')!;
const resume = REQUIREMENTS.find((item) => item.key === 'resume')!;

describe('requirement status', () => {
  it('walks from not submitted to complete', () => {
    expect(requirementStatus(medical, { submitted: false, hasFile: false, originalReceived: false })).toBe('missing');
    expect(requirementStatus(medical, { submitted: true, hasFile: false, originalReceived: false })).toBe('needs_scan');
    expect(requirementStatus(medical, { submitted: true, hasFile: true, originalReceived: false })).toBe('needs_original');
    expect(requirementStatus(medical, { submitted: true, hasFile: true, originalReceived: true })).toBe('complete');
  });

  it('asks batches before scanned copies started for the physical copy alone', () => {
    expect(scansNeededFor(9, 10)).toBe(false);
    expect(scansNeededFor(10, 10)).toBe(true);
    expect(scansNeededFor(11, 10)).toBe(true);
    expect(scansNeededFor(null, 10)).toBe(true);
    expect(scansNeededFor(3, null)).toBe(true);
    const paperOnly = { submitted: false, hasFile: false, scanNeeded: false };
    expect(requirementStatus(medical, { ...paperOnly, originalReceived: true })).toBe('complete');
    expect(requirementStatus(medical, { ...paperOnly, originalReceived: false })).toBe('missing');
    expect(requirementStatus(medical, { submitted: true, hasFile: true, originalReceived: false, scanNeeded: false })).toBe('needs_original');
    expect(requirementStatus(medical, { ...paperOnly, originalReceived: false, notNeeded: true })).toBe('not_needed');
  });

  it('needs a printed copy of the CV in the paper file too', () => {
    expect(requirementStatus(resume, { submitted: true, hasFile: true, originalReceived: false })).toBe('needs_original');
    expect(requirementStatus(resume, { submitted: true, hasFile: true, originalReceived: true })).toBe('complete');
  });

  it('matches files to requirements by their names', () => {
    expect(guessRequirement('Medical Certificate - Ana Reyes.pdf')).toEqual({ key: 'medical_certificate' });
    expect(guessRequirement('medcert_ana.jpg')).toEqual({ key: 'medical_certificate' });
    expect(guessRequirement('NBI_Clearance_2026.pdf')).toEqual({ key: 'clearance', variant: 'nbi' });
    expect(guessRequirement('police clearance.png')).toEqual({ key: 'clearance', variant: 'police' });
    expect(guessRequirement('Barangay Clearance.pdf')).toEqual({ key: 'clearance', variant: undefined });
    expect(guessRequirement('MOA signed.pdf')).toEqual({ key: 'mou' });
    expect(guessRequirement('Endorsement Letter.pdf')).toEqual({ key: 'endorsement_letter' });
    expect(guessRequirement('Reyes_CV.docx')).toEqual({ key: 'resume' });
    expect(guessRequirement('Résumé 2026.pdf')).toEqual({ key: 'resume' });
    // Short words inside other words are not matches.
    expect(guessRequirement('Mount Carmel College endorsement.pdf')).toEqual({ key: 'endorsement_letter' });
    expect(guessRequirement('CvSU letter.pdf')).toBeNull();
    expect(guessRequirement('IMG_20260101.jpg')).toBeNull();
  });
});

describe('internship status', () => {
  const base = { requiredHours: 300, completedHours: 0, startDate: '2026-06-01', endDate: '2026-09-30' };
  it('follows the dates', () => {
    expect(internshipStatus({ ...base, startDate: null }, '2026-07-01')).toBe('not_scheduled');
    expect(internshipStatus(base, '2026-05-01')).toBe('upcoming');
    expect(internshipStatus(base, '2026-07-01')).toBe('ongoing');
    // Past the end date with hours still short: still going, not due a certificate. Without required hours, finished.
    expect(internshipStatus(base, '2026-10-01')).toBe('ongoing');
    expect(internshipStatus({ ...base, requiredHours: 0 }, '2026-10-01')).toBe('finished');
  });
  it('is finished once the required hours are done', () => {
    expect(internshipStatus({ ...base, completedHours: 300 }, '2026-07-01')).toBe('finished');
  });
});

describe('names and dates', () => {
  it('formats a full name with the middle initial', () => {
    expect(formatFullName({ firstName: 'Juan', middleName: 'santos', lastName: 'Dela Cruz', suffix: 'Jr.' })).toBe(
      'Juan S. Dela Cruz Jr.',
    );
  });
  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd',
    ]);
  });
});

describe('certificate text', () => {
  const profile = {
    ...EMPTY_PROFILE,
    firstName: 'Ana',
    lastName: 'Reyes',
    school: 'Sample State University',
    requiredHours: 486,
    startDate: '2026-06-01',
  };
  const settings = { companyName: 'Alpha Premier Group of Companies', companyAddress: '' };
  const values = certificateValues(profile, settings, { issueDate: '2026-10-22' });

  it('uses He or She from the profile, and leaves a gap when it is not set', () => {
    expect(resolveTemplateText('{He} finished; {his} hours.', values)).toBe('[He or She] finished; [his or her] hours.');
    const she = certificateValues({ ...profile, gender: 'female' }, settings, { issueDate: '2026-10-22' });
    expect(resolveTemplateText('{He} finished; {his} hours.', she)).toBe('She finished; her hours.');
  });

  it("prints the intern's employee ID, and nothing for a guest without one", () => {
    expect(resolveTemplateText('{employeeId}', values)).toBe('[Employee ID]');
    expect(missingTokens('{employeeId}', values)).toEqual(['employeeId']);
    const withId = certificateValues({ ...profile, employeeId: 'APG-2026-108' }, settings, { issueDate: '2026-10-22' });
    expect(resolveTemplateText('{employeeId}', withId)).toBe('APG-2026-108');
    const guest = certificateValues(null, settings, { issueDate: '2026-02-14', recipientName: 'Group 1' });
    expect(resolveTemplateText('{employeeId}', guest)).toBe('');
    expect(missingTokens('{employeeId}', guest)).toEqual([]);
    const guestWithId = certificateValues(null, settings, { issueDate: '2026-02-14', recipientName: 'Ana', employeeId: 'APG-2025-007' });
    expect(resolveTemplateText('{employeeId}', guestWithId)).toBe('APG-2025-007');
  });

  it('tidies employee IDs as typed', () => {
    expect(normalizeEmployeeId(' apg 2026 108 ')).toBe('APG-2026-108');
    expect(normalizeEmployeeId('APG-2026-7')).toBe('APG-2026-007');
    expect(normalizeEmployeeId('apg2026108')).toBe('APG-2026-108');
    expect(EMPLOYEE_ID_PATTERN.test(normalizeEmployeeId('APG-26-108'))).toBe(false);
  });

  it('prints a typed name for a free-hand certificate without an intern', () => {
    const free = certificateValues(null, settings, { issueDate: '2026-02-14', recipientName: 'Sample Recipient', awardTitle: 'Mr. Valentine' });
    expect(resolveTemplateText('{awardTitle}: {fullName}', free)).toBe('Mr. Valentine: Sample Recipient');
  });

  it('fills in tokens and marks the missing ones', () => {
    expect(resolveTemplateText('{fullName}, {hours} hours, {startDate} to {endDate}', values)).toBe(
      'Ana Reyes, 486 hours, June 1, 2026 to [End date]',
    );
    expect(resolveTemplateText('Given this {issueDay} day of {issueMonth} {issueYear}', values)).toBe(
      'Given this 22nd day of October 2026',
    );
    expect(missingTokens('{school} {endDate} {companyAddress}', values)).toEqual(['endDate', 'companyAddress']);
  });

  it('uses HR edits over the template and finds leftover gaps', () => {
    const template = {
      fields: [
        { key: 'a', source: '{fullName}' },
        { key: 'b', source: 'at {companyAddress}' },
      ],
    } as unknown as CertificateTemplate;
    const texts = certificateTexts(template, values, { a: 'Ana L. Reyes' });
    expect(texts).toEqual({ a: 'Ana L. Reyes', b: 'at [Office address]' });
    expect(unresolvedPlaceholders(texts)).toEqual(['Office address']);
  });
});

describe('certificate layout', () => {
  // Every character is 10 units wide at size 10 (1 per point of size).
  const measure = (text: string, _font: string, size: number) => text.length * size;

  it('wraps words to the width', () => {
    expect(wrapLines('aa bb cc dd', 50, (line) => line.length * 10)).toEqual(['aa bb', 'cc dd']);
  });

  it('keeps **bold** words and their spaces, and starts a new line at a line break', () => {
    const paragraphs = parseParagraphs('of your **best work** in, **this**.\nNext');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].map((w) => [w.text, w.bold, w.space])).toEqual([
      ['of', false, false],
      ['your', false, true],
      ['best', true, true],
      ['work', true, true],
      ['in,', false, true],
      ['this', true, true],
      ['.', false, false],
    ]);
    const field = { key: 'b', label: 'B', source: '', x: 0, y: 50, width: 1000, align: 'left' as const, font: 'f', size: 10, color: '#000', maxLines: 3 };
    const laid = layoutField(field, 'a **bc** d\ne', measure);
    expect(laid.lines.map((line) => line.segments.map((s) => [s.text, s.bold]))).toEqual([
      [['a', false], ['bc', true], ['d', false]],
      [['e', false]],
    ]);
    expect(laid.boldStroke).toBeGreaterThan(0);
  });

  it('spreads one to four signatories evenly and keeps them centred', () => {
    const style: SignatureStyle = {
      y: 500, centerX: 400, spacing: [0, 300, 270, 186], lineLength: [184, 170, 160, 150], scale: [1.1, 1, 1, 0.9],
      name: { font: 'f', size: 10, color: '#000', uppercase: true },
      role: { font: 'f', size: 10, color: '#000', offset: 16 },
      line: { color: '#855d25', width: 0.8, offset: 3 },
    };
    const people = ['a', 'b', 'c', 'd'].map((key) => ({ key, name: `Name ${key}`, role: 'Role' }));
    for (let count = 1; count <= 4; count++) {
      const { rules, fields } = layoutSignatures(style, people.slice(0, count), measure);
      expect(rules).toHaveLength(count);
      expect(fields).toHaveLength(count * 2);
      const centres = rules.map((rule) => (rule.x1 + rule.x2) / 2);
      expect((centres[0] + centres[centres.length - 1]) / 2).toBeCloseTo(400);
    }
    expect(layoutSignatures(style, people.slice(0, 1), measure).fields[0].lines[0].text).toBe('NAME A');
  });

  it('shrinks a single line until it fits, centred in its box', () => {
    const field = { key: 'n', label: 'Name', source: '', x: 0, y: 100, width: 100, align: 'center' as const, font: 'f', size: 10, minSize: 5, color: '#000' };
    const laid = layoutField(field, 'abcdefghijkl', measure);
    expect(laid.size).toBeLessThan(10);
    expect(laid.lines[0].width).toBeLessThanOrEqual(100);
    expect(laid.lines[0].x).toBeCloseTo((100 - laid.lines[0].width) / 2);
    expect(laid.overflow).toBe(false);
  });

  it('flags text that cannot fit at the smallest size', () => {
    const field = { key: 'b', label: 'Body', source: '', x: 0, y: 0, width: 50, align: 'left' as const, font: 'f', size: 10, minSize: 9, color: '#000', maxLines: 1 };
    expect(layoutField(field, 'x'.repeat(40), measure).overflow).toBe(true);
  });
});

describe('OJT hours', () => {
  it('formats hours the way the attendance system does', () => {
    expect(formatHoursMinutes(384)).toBe('384h 00m');
    expect(formatHoursMinutes(102.5)).toBe('102h 30m');
    expect(formatHoursMinutes(-3)).toBe('0h 00m');
    expect(formatHoursCompact(164)).toBe('164h');
    expect(formatHoursCompact(164.25)).toBe('164h 15m');
    expect(hoursFromParts(7, 45)).toBe(7.75);
  });

  it('counts weekdays only', () => {
    // Fri 2026-11-20 to Mon 2026-11-23: Friday and Monday.
    expect(weekdaysBetween('2026-11-20', '2026-11-23')).toBe(2);
    expect(weekdaysBetween('2026-11-23', '2026-11-20')).toBe(0);
  });

  it('counts the pace up to the day the hours were counted, not today', () => {
    // 40 of 80 hours from Mon Nov 2, counted up to Fri Nov 6, looked at on Wed Nov 11.
    const base = { completedHours: 40, requiredHours: 80, startDate: '2026-11-02', endDate: null };
    const counted = hoursProgress({ ...base, hoursAsOf: '2026-11-06' }, '2026-11-11');
    expect(counted.pacePerWeekday).toBe(8); // 40 h over 5 work days
    expect(counted.projectedEnd).toBe('2026-11-13'); // 5 more work days from Mon Nov 9
    expect(counted.hoursAsOf).toBe('2026-11-06');
    // Without the day, the same hours look slow: 40 h over the 7 work days up to yesterday.
    const unknown = hoursProgress(base, '2026-11-11');
    expect(unknown.pacePerWeekday).toBeCloseTo(40 / 7);
    expect(unknown.projectedEnd).toBe('2026-11-19');
    // With an end date: the hours a day needed count from the day after, and "behind" compares at that day.
    const fixed = hoursProgress({ ...base, endDate: '2026-11-20', hoursAsOf: '2026-11-06' }, '2026-11-11');
    expect(fixed.perWeekdayNeeded).toBe(4); // 40 h over Nov 9–20
    expect(fixed.weekdaysLeft).toBe(8); // from today, for "work days left"
    expect(fixed.calendarPercent).toBe(22.2);
    // A day in the future is ignored.
    expect(hoursProgress({ ...base, hoursAsOf: '2026-12-01' }, '2026-11-11').hoursAsOf).toBeNull();
  });

  it('counts whole weeks at once, the same as day by day, and stays quick on odd input', () => {
    const slowCount = (from: string, to: string, days: readonly WorkDay[]) => {
      let count = 0;
      for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
        if (days.includes(WORK_DAYS[(new Date(t).getUTCDay() + 6) % 7])) count += 1;
      }
      return count;
    };
    const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
    for (const days of [['mon', 'tue', 'wed', 'thu', 'fri'], ['tue', 'thu'], ['sat'], ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']] as WorkDay[][]) {
      for (const [a, b] of [[0, 0], [0, 6], [3, 17], [5, 400], [12, 11], [100, 731]]) {
        expect(weekdaysBetween(day(a), day(b), days)).toBe(slowCount(day(a), day(b), days));
      }
    }
    // The estimate lands on a work day: 16 hours at 8 a day from Thu 2026-11-12 on Tue/Thu is Tue 2026-11-17.
    expect(hoursProgress({ completedHours: 0, requiredHours: 16, startDate: '2026-11-12', endDate: null, workDays: ['tue', 'thu'] }, '2026-11-12').projectedEnd).toBe('2026-11-17');
    const started = performance.now();
    // A start year typed as 0206, a pace of seconds a day, and a work-day value that is not a day.
    const odd = hoursProgress({ completedHours: 0.01, requiredHours: 486, startDate: '0206-06-01', endDate: null, workDays: ['xyz' as WorkDay] }, '2026-11-29');
    expect(performance.now() - started).toBeLessThan(50);
    expect(odd.projectedEnd! < '2037-01-01').toBe(true); // about ten years ahead at most
  });

  it('works out progress, remaining hours and the pace needed', () => {
    const progress = hoursProgress({ completedHours: 384, requiredHours: 486, startDate: '2026-06-01', endDate: '2026-06-30' }, '2026-06-29');
    expect(progress.remaining).toBe(102);
    expect(progress.percent).toBe(79);
    expect(progress.done).toBe(false);
    expect(progress.weekdaysLeft).toBe(2); // Mon 29 and Tue 30
    expect(progress.perWeekdayNeeded).toBe(51);
    expect(progress.calendarPercent).toBeCloseTo(96.6, 1);
  });

  it('caps at 100% and has no pace once done', () => {
    const progress = hoursProgress({ completedHours: 500, requiredHours: 486, startDate: null, endDate: null }, '2026-06-29');
    expect(progress.percent).toBe(100);
    expect(progress.remaining).toBe(0);
    expect(progress.done).toBe(true);
    expect(progress.perWeekdayNeeded).toBeNull();
    expect(progress.projectedEnd).toBeNull();
  });

  it('estimates the finish from the intern’s own pace when no end date is fixed', () => {
    // Started Monday Nov 2; by Monday Nov 9 they have 40h over 5 weekdays (8 a day); 40h left = 5 more weekdays.
    const steady = hoursProgress({ completedHours: 40, requiredHours: 80, startDate: '2026-11-02', endDate: null }, '2026-11-09');
    expect(steady.pacePerWeekday).toBe(8);
    expect(steady.projectedEnd).toBe('2026-11-13');
    expect(steady).toMatchObject({ shownEnd: '2026-11-13', endIsEstimate: true });
    // Half the pace (20h in 5 weekdays): 60h left at 4 a day = 15 weekdays, skipping weekends.
    const slow = hoursProgress({ completedHours: 20, requiredHours: 80, startDate: '2026-11-02', endDate: null }, '2026-11-09');
    expect(slow.projectedEnd).toBe('2026-11-27');
    expect(shownEndText({ completedHours: 20, requiredHours: 80, startDate: '2026-11-02', endDate: null }, (iso) => iso, '2026-11-09')).toBe('2026-11-27 (est.)');
    // A brand-new intern has no pace yet: a full day stands in.
    expect(hoursProgress({ completedHours: 0, requiredHours: 16, startDate: '2026-11-09', endDate: null }, '2026-11-09').projectedEnd).toBe('2026-11-10');
  });

  it('shows a fixed end date as it is', () => {
    const fixed = hoursProgress({ completedHours: 20, requiredHours: 80, startDate: '2026-11-02', endDate: '2026-12-18' }, '2026-11-09');
    expect(fixed).toMatchObject({ shownEnd: '2026-12-18', endIsEstimate: false });
    expect(shownEndText({ completedHours: 20, requiredHours: 80, startDate: '2026-11-02', endDate: '2026-12-18' }, (iso) => iso, '2026-11-09')).toBe('2026-12-18');
  });
});

describe('reminder message', () => {
  const state = (key: string, submitted: boolean, original: boolean): RequirementState => ({
    key: key as RequirementState['key'],
    submitted,
    originalReceived: original,
    variant: null,
    file: submitted ? { id: 1, name: 'x.pdf', size: 1, mimeType: 'application/pdf', uploadedAt: '', uploadedBy: '' } as never : null,
    status: 'missing',
    later: false,
    receivedOn: null,
    notNeeded: false,
  });

  it('lists only what is still missing, copy by copy', () => {
    const requirements = [
      state('medical_certificate', false, false),
      state('clearance', true, false),
      state('mou', false, true),
      state('endorsement_letter', true, true),
      state('resume', false, false),
    ];
    expect(missingItems(requirements)).toEqual([
      'Medical Certificate: scanned copy and physical copy',
      'NBI or Police Clearance: physical copy',
      'Memorandum of Understanding (MOU): scanned copy',
      'CV or Résumé: soft copy and physical copy',
    ]);
    const message = reminderMessage({
      profile: { firstName: 'Ana', phone: '0917', school: 'X', course: '', emergencyContactName: 'Y', requiredHours: 0, startDate: '2026-06-01' },
      requirements,
      url: 'http://192.168.1.14:4310/submit/abc',
      linkExpiresOn: '2026-12-07',
    });
    expect(message).toContain('Hi Ana!');
    expect(message).toContain('• Your details: course, required OJT hours');
    expect(message).toContain('http://192.168.1.14:4310/submit/abc');
    expect(message).toContain('December 7, 2026');
    expect(message).toContain('hand the physical copies');
  });

  it('thanks the intern when nothing is missing', () => {
    const requirements = REQUIREMENTS.map((def) => state(def.key, true, true));
    const message = reminderMessage({
      profile: { firstName: 'Ana', phone: '1', school: '1', course: '1', emergencyContactName: '1', requiredHours: 486, startDate: '2026-06-01' },
      requirements,
    });
    expect(message).toBe('Hi Ana! This is APG HR. Thank you, we have all your internship requirements.');
  });
});
describe('names typed by hand', () => {
  it('tidies all-small or all-capital names, and leaves mixed capitals alone', () => {
    expect(tidyName('  juan   s dela cruz jr ')).toBe('Juan S. Dela Cruz Jr.');
    expect(tidyName('MARIA CLARA DE LEON III')).toBe('Maria Clara De Leon III');
    expect(tidyName("ar-jee o'brien")).toBe("Ar-Jee O'Brien");
    expect(tidyName('ma. teresa')).toBe('Ma. Teresa');
    expect(tidyName('Juan dela Cruz')).toBe('Juan dela Cruz');
    expect(tidyName('McDonald')).toBe('McDonald');
    expect(tidyName('maria  SANTOS')).toBe('Maria Santos');
    expect(tidyName('JUAN dela CRUZ')).toBe('Juan dela Cruz');
    expect(tidyName('Juan S Dela Cruz')).toBe('Juan S. Dela Cruz');
    expect(tidyName('Nguyen Vi')).toBe('Nguyen Vi');
    expect(tidyName('   ')).toBe('');
  });

  it('capitalizes titles only when typed in small letters, keeping small words small', () => {
    expect(tidyName('mr. and ms. apg', 'title')).toBe('Mr. and Ms. Apg');
    expect(tidyName('team of the year', 'title')).toBe('Team of the Year');
    expect(tidyName('IT TEAM', 'title')).toBe('IT TEAM');
    expect(tidyName('Sales  Team A', 'title')).toBe('Sales Team A');
  });

  it('lists names the way a sentence does', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['Ana'])).toBe('Ana');
    expect(joinNames(['Ana', 'Ben'])).toBe('Ana and Ben');
    expect(joinNames(['Ana', 'Ben', 'Cy'], true)).toBe('**Ana**, **Ben**, and **Cy**');
  });

  it('builds the members line from the list and leaves it off when there are none', () => {
    const template = { fields: [{ key: 'members', source: 'The group is composed of {members}.' }, { key: 'x', source: 'Hi' }] } as Parameters<typeof certificateTexts>[0];
    const settings = { companyName: 'APG', companyAddress: '' };
    const withMembers = certificateValues(null, settings, { issueDate: '2026-11-24', recipientName: 'Team A', members: ['Ana', ' ', 'Ben'] });
    expect(certificateTexts(template, withMembers, { members: 'typed by hand' }).members).toBe('The group is composed of **Ana** and **Ben**.');
    const none = certificateValues(null, settings, { issueDate: '2026-11-24', recipientName: 'Team A' });
    expect(certificateTexts(template, none, {}).members).toBe('');
  });
});

describe("an intern's details on their link page", () => {
  const good = {
    firstName: 'Ana',
    middleName: '',
    lastName: 'Reyes',
    suffix: '',
    gender: 'female' as const,
    phone: '0917 123 4567',
    email: 'ana@example.test',
    address: '12 Mabini St., Pasig City',
    emergencyContactName: 'Maria Reyes',
    emergencyContactPhone: '(02) 8123 4567',
    school: 'Sample State University',
    course: 'BSIT',
  };

  it('accepts complete details', () => {
    expect(checkInternDetails(good)).toEqual({});
  });

  it('needs pronouns, a real mobile number, an email, an address and an emergency contact', () => {
    const errors = checkInternDetails({ ...good, gender: '', phone: '12345', email: 'ana@', address: 'Pasig', emergencyContactName: '', emergencyContactPhone: '' });
    expect(Object.keys(errors).sort()).toEqual(['address', 'email', 'emergencyContactName', 'emergencyContactPhone', 'gender', 'phone']);
  });

  it('refuses digits in names, odd suffixes, and the intern as their own emergency contact', () => {
    expect(checkInternDetails({ ...good, firstName: 'Ana2', suffix: 'Esq' })).toMatchObject({ firstName: expect.any(String), suffix: expect.any(String) });
    expect(checkInternDetails({ ...good, emergencyContactPhone: '+639171234567' }).emergencyContactPhone).toMatch(/someone else/);
    expect(checkInternDetails({ ...good, emergencyContactName: 'ana reyes' }).emergencyContactName).toMatch(/someone else/);
    expect(checkInternDetails({ ...good, firstName: "Ma. Ar-Jee O'Neil" })).toEqual({});
  });

  it('reads Philippine mobile numbers typed any common way', () => {
    for (const typed of ['09171234567', '0917-123-4567', '+63 917 123 4567', '639171234567', '917 123 4567']) expect(normalizeMobile(typed)).toBe('0917 123 4567');
    for (const typed of ['0817 123 4567', '12345', '0917 123 456', 'phone']) expect(normalizeMobile(typed)).toBeNull();
  });
});

describe('batches, work days and outcomes', () => {
  it('reads the work days the HR sheet writes', () => {
    expect(parseWorkDays('Mon-Fri')).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(parseWorkDays('Mon- Friday')).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(parseWorkDays('Tues-Saturday')).toEqual(['tue', 'wed', 'thu', 'fri', 'sat']);
    // A run that goes past Sunday.
    expect(parseWorkDays('Sat-Wednesday')).toEqual(['mon', 'tue', 'wed', 'sat', 'sun']);
    expect(parseWorkDays('Sunday-Thursday')).toEqual(['mon', 'tue', 'wed', 'thu', 'sun']);
    expect(parseWorkDays('Monday, Wednesday')).toEqual(['mon', 'wed']);
    expect(parseWorkDays('flexible')).toBeNull();
  });

  it('writes work days short', () => {
    expect(formatWorkDays(['mon', 'tue', 'wed', 'thu', 'fri'])).toBe('Mon–Fri');
    expect(formatWorkDays(['mon', 'tue', 'wed', 'sat', 'sun'])).toBe('Sat–Wed');
    expect(formatWorkDays(['mon', 'wed', 'fri'])).toBe('Mon, Wed, Fri');
    expect(formatWorkDays(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).toBe('Every day');
    // No days recorded (a past intern's tab had no Schedule): nothing, rather than a guess.
    expect(formatWorkDays([])).toBe('');
  });

  it('counts only the intern\'s own work days for the pace and the estimate', () => {
    // 2026-11-21 is a Saturday. Sat–Wed has 5 days in the week of 2026-11-21 to 2026-11-27.
    expect(weekdaysBetween('2026-11-21', '2026-11-27', ['mon', 'tue', 'wed', 'sat', 'sun'])).toBe(5);
    expect(weekdaysBetween('2026-11-21', '2026-11-27')).toBe(5);
    expect(weekdaysBetween('2026-11-21', '2026-11-22', ['sat', 'sun'])).toBe(2);
    // 16 hours left at 8 a day from a Saturday: Mon–Fri ends on Tuesday, Sat–Wed on Sunday.
    const base = { completedHours: 0, requiredHours: 16, startDate: '2026-11-21', endDate: null };
    expect(hoursProgress(base, '2026-11-21').projectedEnd).toBe('2026-11-24');
    expect(hoursProgress({ ...base, workDays: ['mon', 'tue', 'wed', 'sat', 'sun'] }, '2026-11-21').projectedEnd).toBe('2026-11-22');
  });

  it('shows the outcome HR set instead of the worked-out status', () => {
    const base = { startDate: '2026-06-01', endDate: '2026-09-30', requiredHours: 300, completedHours: 120 };
    expect(internshipStatus(base, '2026-07-01')).toBe('ongoing');
    expect(internshipStatus({ ...base, outcome: 'terminated' }, '2026-07-01')).toBe('terminated');
    expect(internshipStatus({ ...base, outcome: 'incomplete' }, '2026-10-01')).toBe('incomplete');
    expect(internshipStatus({ ...base, outcome: 'completed' }, '2026-10-01')).toBe('completed');
    expect(EMPTY_PROFILE.workDays).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
  });

  it('counts a requirement HR marked as not needed as done', () => {
    const medical = REQUIREMENTS.find((item) => item.key === 'medical_certificate')!;
    expect(requirementStatus(medical, { submitted: false, hasFile: false, originalReceived: false, notNeeded: true })).toBe('not_needed');
    expect(requirementDone('not_needed')).toBe(true);
    expect(requirementDone('needs_scan')).toBe(false);
  });
});

describe('downloading several certificates', () => {
  const completion = { kind: 'completion' as const, awardPeriod: '', awardTitle: '' };
  const listing = { kind: 'best_listing' as const, awardPeriod: 'November 2026', awardTitle: '' };
  const custom = { kind: 'custom' as const, awardPeriod: '', awardTitle: 'Mr. and Ms. APG' };
  it('names the file after what the certificates are, with how many and the day', () => {
    expect(certificateBundleName([completion, completion, completion, completion], 'print', '2026-11-30')).toBe('Certificate of Completion - 4 for printing - 2026-11-30.pdf');
    expect(certificateBundleName([listing, listing], 'pictures', '2026-11-30')).toBe('Best in Listing (November 2026) - 2 pictures - 2026-11-30.zip');
    expect(certificateBundleName([custom], 'pdfs', '2026-11-30')).toBe('Mr. and Ms. APG - 1 PDF - 2026-11-30.zip');
    expect(certificateBundleName([listing], 'pictures', '2026-11-30')).toBe('Best in Listing (November 2026) - 1 picture - 2026-11-30.zip');
  });
  it('calls a mix "APG certificates" and keeps characters Windows refuses out of the name', () => {
    expect(certificateBundleName([completion, listing], 'pdfs', '2026-11-30')).toBe('APG certificates - 2 PDFs - 2026-11-30.zip');
    expect(certificateBundleName([{ ...custom, awardTitle: 'Best: Team/Of the Year?' }], 'print', '2026-11-30')).toBe('Best TeamOf the Year - 1 for printing - 2026-11-30.pdf');
  });
});

describe('the internship on the intern link', () => {
  it('needs the hours, a real first day and at least one work day', () => {
    const ok = { requiredHours: '486', startDate: '2026-06-01', workDays: ['mon', 'tue'] };
    expect(checkInternship(ok, '2026-11-30')).toEqual({});
    expect(Object.keys(checkInternship({ requiredHours: '', startDate: null, workDays: [] }, '2026-11-30'))).toEqual(['requiredHours', 'startDate', 'workDays']);
    expect(checkInternship({ ...ok, requiredHours: '1,000' }, '2026-11-30')).toEqual({});
    expect(checkInternship({ ...ok, requiredHours: '486.5' }, '2026-11-30')).toEqual({});
    expect(checkInternship({ ...ok, requiredHours: '-5' }, '2026-11-30').requiredHours).toMatch(/number/);
    expect(checkInternship({ ...ok, requiredHours: '486.125' }, '2026-11-30').requiredHours).toMatch(/two decimals/);
    expect(checkInternship({ ...ok, startDate: '2028-01-01' }, '2026-11-30').startDate).toMatch(/next year/);
    expect(checkInternship({ ...ok, workDays: ['mon', 'funday'] }, '2026-11-30').workDays).toBeTruthy();
  });

  it('treats no hours, no start date and the default Mon–Fri as not filled in yet', () => {
    const blank = { requiredHours: 0, startDate: null, workDays: [...EMPTY_PROFILE.workDays] };
    expect(internshipUnset(blank, 'requiredHours') && internshipUnset(blank, 'startDate') && internshipUnset(blank, 'workDays')).toBe(true);
    const set = { requiredHours: 486.5, startDate: '2026-06-01', workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as typeof blank.workDays };
    expect(internshipUnset(set, 'workDays')).toBe(false);
    expect(internshipValue(set, 'requiredHours')).toBe('486.5');
    expect(internshipValue(set, 'workDays')).toBe('mon,tue,wed,thu,fri,sat');
    expect(internshipText('requiredHours', '486.5')).toBe('486.5 h');
    expect(internshipText('startDate', '2026-06-01')).toBe('June 1, 2026');
    expect(internshipText('workDays', 'mon,tue,wed,thu,fri,sat')).toBe('Mon–Sat');
  });
});

describe('Google reviews before the Certificate of Completion', () => {
  it('accepts only Google Maps links, since HR opens them', () => {
    expect(googleMapsLink('https://maps.app.goo.gl/AbC123')).toBe('https://maps.app.goo.gl/AbC123');
    // What a phone's Share adds to a short link is dropped, so the same link sent twice is recognised.
    expect(googleMapsLink(' maps.app.goo.gl/AbC123?g_st=ic ')).toBe('https://maps.app.goo.gl/AbC123');
    expect(googleMapsLink('https://www.google.com.ph/maps/place/Alpha')).toBe('https://www.google.com.ph/maps/place/Alpha');
    expect(googleMapsLink('https://maps.google.co.uk/?cid=123')).toBe('https://maps.google.co.uk/?cid=123');
    expect(googleMapsLink('https://www.google.com/maps/place/Alpha+Premier/@14.58,121.06,17z')).toMatch(/^https:\/\/www\.google\.com\/maps\/place\//);
    expect(googleMapsLink('https://maps.google.com/?cid=123')).toBe('https://maps.google.com/?cid=123');
    expect(googleMapsLink('https://g.co/kgs/abc123')).toBe('https://g.co/kgs/abc123');
    expect(googleMapsLink('https://share.google/abc123')).toBe('https://share.google/abc123');
    for (const other of [
      '',
      'my review',
      'https://example.com/maps',
      'https://maps.app.goo.gl.example.com/abc',
      // Somebody else's site under a name that starts with "google".
      'https://google.abc.de/maps/x',
      'https://maps.google.abc.de/anything',
      'https://www.google.example.ph/maps/x',
      'https://evil.google.com/maps/x',
      'https://docs.google.com/document/d/abc',
      'https://sites.google.com/view/abc',
      'https://www.google.com/search?q=alpha+premier',
      'https://goo.gl/abc123',
      'https://user:pass@maps.app.goo.gl/abc',
      'https://maps.app.goo.gl/',
      'javascript:alert(1)',
    ]) {
      expect(googleMapsLink(other)).toBeNull();
    }
  });

  it('asks current interns without a certificate, opens at 90% of the hours, and clears when every place is checked', () => {
    const state = (statuses: ReviewStatus[], extra: Partial<Parameters<typeof summarizeReviews>[0]> = {}) =>
      summarizeReviews({
        required: true,
        places: DEFAULT_REVIEW_PLACES,
        hasCertificate: false,
        archived: false,
        percent: 50,
        openedEarly: false,
        statusOf: (id) => statuses[DEFAULT_REVIEW_PLACES.findIndex((place) => place.id === id)],
        ...extra,
      });
    expect(state(['none', 'none'])).toEqual({ asked: true, open: false, cleared: false, done: 0, total: 2, toCheck: 0, toSend: 2 });
    expect(state(['none', 'none'], { percent: 89.9 }).open).toBe(false);
    expect(state(['none', 'none'], { percent: 90 }).open).toBe(true);
    expect(state(['none', 'none'], { openedEarly: true }).open).toBe(true);
    // Once something was sent it stays open, whatever the hours say later.
    expect(state(['sent', 'none'])).toMatchObject({ open: true, toCheck: 1, toSend: 1, done: 0, cleared: false });
    expect(state(['verified', 'not_found'], { percent: 100 })).toMatchObject({ done: 1, toSend: 1, cleared: false });
    // A waiver alone is HR's doing: it does not open the step for the other place.
    expect(state(['waived', 'none'])).toMatchObject({ open: false, done: 1, toSend: 1 });
    // No required hours set: it opens once the internship is over, not before.
    expect(state(['none', 'none'], { percent: null }).open).toBe(false);
    expect(state(['none', 'none'], { percent: null, finished: true }).open).toBe(true);
    expect(state(['verified', 'waived'], { percent: 100 })).toMatchObject({ done: 2, toCheck: 0, toSend: 0, cleared: true });
    // Not asked: the rule is off, no places, a certificate already on record, or a past intern.
    for (const exempt of [{ required: false }, { places: [] }, { hasCertificate: true }, { archived: true }]) {
      expect(state(['none', 'none'], { percent: 100, ...exempt })).toMatchObject({ asked: false, open: false, cleared: true, toCheck: 0, toSend: 0 });
    }
    expect(reviewsHoldMessage({ done: 1, total: 2 }, 'Ana')).toBe(
      "Ana's Google reviews are not verified yet (1 of 2). Check them on the intern's OJT details tab in APG Onboard first.",
    );
  });

  it('adds the reviews still to send to the reminder message', () => {
    const complete = REQUIREMENTS.map((def) => ({
      key: def.key,
      submitted: true,
      originalReceived: true,
      variant: null,
      file: { id: 1, originalName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1, uploadedAt: '', uploadedBy: '' },
      status: 'complete' as const,
      later: false,
      receivedOn: null,
      notNeeded: false,
    }));
    const profile = { firstName: 'Ana', phone: '1', school: '1', course: '1', emergencyContactName: '1', requiredHours: 486, startDate: '2026-06-01' };
    const message = reminderMessage({ profile, requirements: complete, url: 'http://office:4310/submit/abc', linkExpiresOn: '2026-12-20', reviewsToSend: ['Alpha Premier Group of Companies', 'Virtual Office Alpha Premier Group'] });
    expect(message).toContain('• Google reviews (the link and a screenshot): Alpha Premier Group of Companies, Virtual Office Alpha Premier Group');
    expect(message).toContain('Please send them on the Google reviews step here: http://office:4310/submit/abc');
    expect(reminderMessage({ profile, requirements: complete })).toBe('Hi Ana! This is APG HR. Thank you, we have all your internship requirements.');
  });
});
