import { describe, expect, it } from 'vitest';
import { currentSuspensions, suspensionDaysShort, suspensionState, suspensionText } from './index.ts';

describe('suspensions', () => {
  it('runs from its first day to its last, or until lifted', () => {
    const tuesdays = { startsOn: '2026-12-01', endsOn: '2026-12-18' };
    expect(suspensionState(tuesdays, '2026-11-30')).toBe('upcoming');
    expect(suspensionState(tuesdays, '2026-12-01')).toBe('active');
    expect(suspensionState(tuesdays, '2026-12-18')).toBe('active');
    expect(suspensionState(tuesdays, '2026-12-19')).toBe('over');
    expect(suspensionState({ startsOn: '2026-12-01', endsOn: null }, '2027-03-01')).toBe('active');
    const later = { startsOn: '2027-01-05', endsOn: null };
    const past = { startsOn: '2026-10-01', endsOn: '2026-10-15' };
    expect(currentSuspensions([later, past, tuesdays], '2026-11-27')).toEqual([tuesdays, later]);
  });

  it('says which days and when in plain words', () => {
    expect(suspensionText({ days: ['tue'], startsOn: '2026-12-01', endsOn: '2026-12-18' })).toBe('Every Tuesday, Dec 1 – Dec 18, 2026');
    expect(suspensionText({ days: ['tue', 'fri'], startsOn: '2026-12-28', endsOn: '2027-01-08' })).toBe(
      'Every Tuesday and Friday, Dec 28, 2026 – Jan 8, 2027',
    );
    expect(suspensionText({ days: ['mon', 'wed', 'fri'], startsOn: '2026-12-01', endsOn: null })).toBe(
      'Every Monday, Wednesday and Friday, from Dec 1, 2026 until lifted',
    );
    expect(suspensionDaysShort(['tue', 'fri'])).toBe('Tue, Fri');
  });
});
