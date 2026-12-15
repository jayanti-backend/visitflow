import { describe, expect, it } from 'vitest';
import { type ActivityInterview, deriveActivity } from '../src/index.js';

const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00Z`);
const iv = (status: ActivityInterview['status'], start: string, end: string, mode: ActivityInterview['mode'] = 'IN_PERSON'): ActivityInterview => ({
  status,
  mode,
  scheduledStart: at(start),
  scheduledEnd: at(end),
});
const base = { lateGraceMinutes: 15, overdueAfterMinutes: 60 };

describe('deriveActivity', () => {
  it('not checked in, interview later: EXPECTED', () => {
    expect(deriveActivity({ ...base, presence: null, interviews: [iv('SCHEDULED', '10:00', '11:00')], now: at('09:30') })).toBe('EXPECTED');
  });

  it('not checked in, past start + grace: LATE', () => {
    expect(deriveActivity({ ...base, presence: null, interviews: [iv('SCHEDULED', '10:00', '11:00')], now: at('10:16') })).toBe('LATE');
  });

  it('virtual-only interviews are not expected on premises', () => {
    expect(deriveActivity({ ...base, presence: null, interviews: [iv('SCHEDULED', '10:00', '11:00', 'VIRTUAL')], now: at('09:00') })).toBeNull();
  });

  it('inside with interview in progress: INTERVIEWING', () => {
    expect(
      deriveActivity({ ...base, presence: 'INSIDE', interviews: [iv('COMPLETED', '09:00', '10:00'), iv('IN_PROGRESS', '11:00', '12:00')], now: at('11:10') }),
    ).toBe('INTERVIEWING');
  });

  it('inside between rounds: WAITING', () => {
    expect(
      deriveActivity({ ...base, presence: 'INSIDE', interviews: [iv('COMPLETED', '09:00', '10:00'), iv('SCHEDULED', '11:00', '12:00')], now: at('10:15') }),
    ).toBe('WAITING');
  });

  it('inside, all done, within threshold: AWAITING_CHECKOUT', () => {
    expect(deriveActivity({ ...base, presence: 'INSIDE', interviews: [iv('COMPLETED', '09:00', '10:00')], now: at('10:59') })).toBe('AWAITING_CHECKOUT');
  });

  it('inside, all done, past threshold: OVERDUE', () => {
    expect(deriveActivity({ ...base, presence: 'INSIDE', interviews: [iv('COMPLETED', '09:00', '10:00')], now: at('11:01') })).toBe('OVERDUE');
  });

  it('unscheduled walk-in inside: WAITING', () => {
    expect(deriveActivity({ ...base, presence: 'INSIDE', interviews: [], now: at('10:00') })).toBe('WAITING');
  });

  it('checked out: LEFT regardless of interviews', () => {
    expect(deriveActivity({ ...base, presence: 'CHECKED_OUT', interviews: [iv('IN_PROGRESS', '09:00', '10:00')], now: at('09:30') })).toBe('LEFT');
  });
});
