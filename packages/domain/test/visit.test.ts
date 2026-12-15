import { describe, expect, it } from 'vitest';
import { DomainError, validateCheckinTime, validateCheckout } from '../src/index.js';

const now = new Date('2026-12-14T13:00:00Z');
const checkedInAt = new Date('2026-12-14T09:00:00Z');
const user = { kind: 'user', userId: 'u1' } as const;

describe('validateCheckout', () => {
  it('desk checkout records now', () => {
    expect(validateCheckout({ presence: 'INSIDE', actor: user, method: 'DESK', checkedInAt, now })).toEqual(now);
  });

  it('never allows the system to check a candidate out', () => {
    expect(() =>
      validateCheckout({ presence: 'INSIDE', actor: { kind: 'system' }, method: 'DESK', checkedInAt, now }),
    ).toThrow(expect.objectContaining({ code: 'SYSTEM_ACTOR_FORBIDDEN' }));
  });

  it('rejects double checkout', () => {
    expect(() =>
      validateCheckout({ presence: 'CHECKED_OUT', actor: user, method: 'DESK', checkedInAt, now }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_TRANSITION' }));
  });

  it.each(['VERIFIED_ABSENT', 'BACKFILLED'] as const)('%s requires reason and exit time', (method) => {
    const exitTime = new Date('2026-12-14T12:00:00Z');
    expect(() => validateCheckout({ presence: 'INSIDE', actor: user, method, checkedInAt, now, exitTime })).toThrow(
      expect.objectContaining({ code: 'REASON_REQUIRED' }),
    );
    expect(() =>
      validateCheckout({ presence: 'INSIDE', actor: user, method, checkedInAt, now, reason: 'called, left at 12' }),
    ).toThrow(expect.objectContaining({ code: 'EXIT_TIME_REQUIRED' }));
    expect(
      validateCheckout({ presence: 'INSIDE', actor: user, method, checkedInAt, now, exitTime, reason: 'called' }),
    ).toEqual(exitTime);
  });

  it('rejects exit before entry or in the future', () => {
    const base = { presence: 'INSIDE', actor: user, method: 'BACKFILLED', checkedInAt, now, reason: 'x' } as const;
    expect(() => validateCheckout({ ...base, exitTime: new Date('2026-12-14T08:00:00Z') })).toThrow(DomainError);
    expect(() => validateCheckout({ ...base, exitTime: new Date('2026-12-14T14:00:00Z') })).toThrow(DomainError);
  });
});

describe('validateCheckinTime', () => {
  it('defaults to now', () => {
    expect(validateCheckinTime({ now })).toEqual({ entryTime: now, backfilled: false });
  });
  it('backdated entry needs a reason', () => {
    const entryTime = new Date('2026-12-14T09:00:00Z');
    expect(() => validateCheckinTime({ now, entryTime })).toThrow(expect.objectContaining({ code: 'REASON_REQUIRED' }));
    expect(validateCheckinTime({ now, entryTime, reason: 'network down' })).toEqual({ entryTime, backfilled: true });
  });
  it('rejects future entry', () => {
    expect(() => validateCheckinTime({ now, entryTime: new Date('2026-12-14T14:00:00Z'), reason: 'x' })).toThrow(
      expect.objectContaining({ code: 'INVALID_TIME' }),
    );
  });
});
