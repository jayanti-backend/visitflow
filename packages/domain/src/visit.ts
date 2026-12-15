import { DomainError } from './errors.js';

/** Physical presence. Stored. Independent of interview status. */
export const PRESENCE_STATUSES = ['INSIDE', 'CHECKED_OUT'] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

/**
 * DESK            candidate physically checked out at the desk
 * VERIFIED_ABSENT security confirmed (call/search) the candidate already left
 * BACKFILLED      entered after the fact (e.g. network outage, paper log)
 */
export const CHECKOUT_METHODS = ['DESK', 'VERIFIED_ABSENT', 'BACKFILLED'] as const;
export type CheckoutMethod = (typeof CHECKOUT_METHODS)[number];

export type Actor = { kind: 'user'; userId: string } | { kind: 'system' };

export interface CheckoutInput {
  presence: PresenceStatus;
  actor: Actor;
  method: CheckoutMethod;
  checkedInAt: Date;
  exitTime?: Date;
  reason?: string;
  now: Date;
}

/**
 * Validates a checkout. Business rule: a candidate is NEVER checked out by the system.
 * Returns the exit time to record.
 */
export function validateCheckout(input: CheckoutInput): Date {
  if (input.actor.kind !== 'user') {
    throw new DomainError('SYSTEM_ACTOR_FORBIDDEN', 'Candidates can only be checked out by a person');
  }
  if (input.presence !== 'INSIDE') {
    throw new DomainError('INVALID_TRANSITION', `Visit is already ${input.presence}`);
  }
  if (input.method !== 'DESK') {
    if (!input.reason?.trim()) {
      throw new DomainError('REASON_REQUIRED', `A reason is required for ${input.method} checkout`);
    }
    if (!input.exitTime) {
      throw new DomainError('EXIT_TIME_REQUIRED', `An exit time is required for ${input.method} checkout`);
    }
  }
  const exit = input.method === 'DESK' ? input.now : input.exitTime!;
  if (exit.getTime() < input.checkedInAt.getTime()) {
    throw new DomainError('INVALID_TIME', 'Exit time cannot be before check-in time');
  }
  if (exit.getTime() > input.now.getTime()) {
    throw new DomainError('INVALID_TIME', 'Exit time cannot be in the future');
  }
  return exit;
}

export interface CheckinTimeInput {
  entryTime?: Date;
  reason?: string;
  now: Date;
}

/** Returns entry time. A backdated entry (paper fallback) requires a reason. */
export function validateCheckinTime(input: CheckinTimeInput): { entryTime: Date; backfilled: boolean } {
  if (!input.entryTime) return { entryTime: input.now, backfilled: false };
  if (input.entryTime.getTime() > input.now.getTime()) {
    throw new DomainError('INVALID_TIME', 'Entry time cannot be in the future');
  }
  if (!input.reason?.trim()) {
    throw new DomainError('REASON_REQUIRED', 'A reason is required for a backdated check-in');
  }
  return { entryTime: input.entryTime, backfilled: true };
}
