import { DomainError } from './errors.js';

export const INTERVIEW_STATUSES = [
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'CANDIDATE_LEFT',
] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const INTERVIEW_MODES = ['IN_PERSON', 'VIRTUAL'] as const;
export type InterviewMode = (typeof INTERVIEW_MODES)[number];

export type InterviewAction = 'start' | 'complete' | 'cancel' | 'no_show' | 'reschedule' | 'candidate_left';

const TRANSITIONS: Record<InterviewAction, { from: readonly InterviewStatus[]; to: InterviewStatus }> = {
  start: { from: ['SCHEDULED'], to: 'IN_PROGRESS' },
  complete: { from: ['IN_PROGRESS'], to: 'COMPLETED' },
  cancel: { from: ['SCHEDULED'], to: 'CANCELLED' },
  no_show: { from: ['SCHEDULED'], to: 'NO_SHOW' },
  // Reschedule keeps the interview SCHEDULED; history records old/new times.
  reschedule: { from: ['SCHEDULED'], to: 'SCHEDULED' },
  candidate_left: { from: ['SCHEDULED', 'IN_PROGRESS'], to: 'CANDIDATE_LEFT' },
};

export const TERMINAL_INTERVIEW_STATUSES: readonly InterviewStatus[] = [
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'CANDIDATE_LEFT',
];

/** Statuses that occupy a room slot (mirrors the DB exclusion constraint predicate). */
export const SLOT_HOLDING_STATUSES: readonly InterviewStatus[] = ['SCHEDULED', 'IN_PROGRESS'];

export function isTerminalInterview(status: InterviewStatus): boolean {
  return TERMINAL_INTERVIEW_STATUSES.includes(status);
}

export function canTransitionInterview(from: InterviewStatus, action: InterviewAction): boolean {
  return TRANSITIONS[action].from.includes(from);
}

/** Returns the next status or throws INVALID_TRANSITION. */
export function nextInterviewStatus(from: InterviewStatus, action: InterviewAction): InterviewStatus {
  const t = TRANSITIONS[action];
  if (!t.from.includes(from)) {
    throw new DomainError('INVALID_TRANSITION', `Cannot ${action} an interview that is ${from}`, {
      from,
      action,
    });
  }
  return t.to;
}

/** IN_PROGRESS past its scheduled end. Derived, never stored. */
export function isOverrun(i: { status: InterviewStatus; scheduledEnd: Date }, now: Date): boolean {
  return i.status === 'IN_PROGRESS' && now.getTime() > i.scheduledEnd.getTime();
}

export function assertValidSlot(start: Date, end: Date): void {
  if (!(end.getTime() > start.getTime())) {
    throw new DomainError('INVALID_TIME', 'Interview end must be after start');
  }
}
