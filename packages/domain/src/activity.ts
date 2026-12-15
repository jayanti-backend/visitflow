import { type InterviewMode, type InterviewStatus, isTerminalInterview } from './interview.js';
import type { PresenceStatus } from './visit.js';

/**
 * Candidate activity shown on dashboards. DERIVED from presence + interview states,
 * never stored, so it cannot contradict either source.
 */
export const ACTIVITY_STATUSES = [
  'EXPECTED',
  'LATE',
  'WAITING',
  'INTERVIEWING',
  'AWAITING_CHECKOUT',
  'OVERDUE',
  'LEFT',
] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export interface ActivityInterview {
  status: InterviewStatus;
  mode: InterviewMode;
  scheduledStart: Date;
  scheduledEnd: Date;
}

export interface ActivityInput {
  /** null when the candidate has not checked in today */
  presence: PresenceStatus | null;
  interviews: readonly ActivityInterview[];
  now: Date;
  lateGraceMinutes: number;
  /** minutes after the last interview's end before AWAITING_CHECKOUT turns OVERDUE */
  overdueAfterMinutes: number;
}

const MIN = 60_000;

export function deriveActivity(input: ActivityInput): ActivityStatus | null {
  const { presence, now } = input;
  const inPerson = input.interviews.filter((i) => i.mode === 'IN_PERSON');

  if (presence === 'CHECKED_OUT') return 'LEFT';

  if (presence === null) {
    const pending = inPerson.filter((i) => i.status === 'SCHEDULED');
    if (pending.length === 0) return null; // not expected
    const firstStart = Math.min(...pending.map((i) => i.scheduledStart.getTime()));
    return now.getTime() > firstStart + input.lateGraceMinutes * MIN ? 'LATE' : 'EXPECTED';
  }

  // INSIDE
  if (inPerson.some((i) => i.status === 'IN_PROGRESS')) return 'INTERVIEWING';
  if (inPerson.some((i) => i.status === 'SCHEDULED')) return 'WAITING';

  // All interviews terminal (or none linked, e.g. unscheduled walk-in awaiting TA).
  const ended = inPerson.filter((i) => isTerminalInterview(i.status));
  if (ended.length === 0) return 'WAITING';
  const lastEnd = Math.max(...ended.map((i) => i.scheduledEnd.getTime()));
  return now.getTime() > lastEnd + input.overdueAfterMinutes * MIN ? 'OVERDUE' : 'AWAITING_CHECKOUT';
}
