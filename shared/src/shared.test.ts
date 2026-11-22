import { describe, expect, it } from 'vitest';
import {
  EMPTY_PROFILE,
  REQUIREMENTS,
  certificateTexts,
  certificateValues,
  formatFullName,
  internshipStatus,
  layoutField,
  layoutSignatures,
  missingTokens,
  parseParagraphs,
  type SignatureStyle,
  ordinal,
  requirementStatus,
  resolveTemplateText,
  unresolvedPlaceholders,
  wrapLines,
  type CertificateTemplate,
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

  it('needs no paper original for the CV', () => {
    expect(requirementStatus(resume, { submitted: true, hasFile: true, originalReceived: false })).toBe('complete');
  });
});

describe('internship status', () => {
  const base = { requiredHours: 300, completedHours: 0, startDate: '2026-06-01', endDate: '2026-09-30' };
  it('follows the dates', () => {
    expect(internshipStatus({ ...base, startDate: null }, '2026-07-01')).toBe('not_scheduled');
    expect(internshipStatus(base, '2026-05-01')).toBe('upcoming');
    expect(internshipStatus(base, '2026-07-01')).toBe('ongoing');
    expect(internshipStatus(base, '2026-10-01')).toBe('finished');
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
  const values = certificateValues(profile, settings, { issueDate: '2026-10-22', certificateNo: 'APG - 2026 - 001' });

  it('uses He or She from the profile, and leaves a gap when it is not set', () => {
    expect(resolveTemplateText('{He} finished; {his} hours.', values)).toBe('[He or She] finished; [his or her] hours.');
    const she = certificateValues({ ...profile, gender: 'female' }, settings, { issueDate: '2026-10-22' });
    expect(resolveTemplateText('{He} finished; {his} hours.', she)).toBe('She finished; her hours.');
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
