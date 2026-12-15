import { describe, expect, it } from 'vitest';
import {
  DomainError,
  INTERVIEW_STATUSES,
  type InterviewAction,
  type InterviewStatus,
  assertValidSlot,
  canTransitionInterview,
  isOverrun,
  nextInterviewStatus,
} from '../src/index.js';

const allowed: Array<[InterviewStatus, InterviewAction, InterviewStatus]> = [
  ['SCHEDULED', 'start', 'IN_PROGRESS'],
  ['IN_PROGRESS', 'complete', 'COMPLETED'],
  ['SCHEDULED', 'cancel', 'CANCELLED'],
  ['SCHEDULED', 'no_show', 'NO_SHOW'],
  ['SCHEDULED', 'reschedule', 'SCHEDULED'],
  ['SCHEDULED', 'candidate_left', 'CANDIDATE_LEFT'],
  ['IN_PROGRESS', 'candidate_left', 'CANDIDATE_LEFT'],
];

describe('interview state machine', () => {
  it.each(allowed)('%s --%s--> %s', (from, action, to) => {
    expect(nextInterviewStatus(from, action)).toBe(to);
  });

  it('rejects every transition not explicitly allowed', () => {
    const actions: InterviewAction[] = ['start', 'complete', 'cancel', 'no_show', 'reschedule', 'candidate_left'];
    for (const from of INTERVIEW_STATUSES) {
      for (const action of actions) {
        const ok = allowed.some(([f, a]) => f === from && a === action);
        expect(canTransitionInterview(from, action)).toBe(ok);
        if (!ok) expect(() => nextInterviewStatus(from, action)).toThrow(DomainError);
      }
    }
  });

  it('cannot cancel an interview in progress', () => {
    expect(() => nextInterviewStatus('IN_PROGRESS', 'cancel')).toThrow(/Cannot cancel/);
  });

  it('flags overrun only when in progress past scheduled end', () => {
    const end = new Date('2026-12-14T10:00:00Z');
    const after = new Date('2026-12-14T10:01:00Z');
    expect(isOverrun({ status: 'IN_PROGRESS', scheduledEnd: end }, after)).toBe(true);
    expect(isOverrun({ status: 'IN_PROGRESS', scheduledEnd: end }, end)).toBe(false);
    expect(isOverrun({ status: 'SCHEDULED', scheduledEnd: end }, after)).toBe(false);
  });

  it('requires end after start', () => {
    const t = new Date('2026-12-14T10:00:00Z');
    expect(() => assertValidSlot(t, t)).toThrow(DomainError);
    expect(() => assertValidSlot(t, new Date(t.getTime() + 1))).not.toThrow();
  });
});
