import { describe, expect, it } from 'vitest';
import { dayRange, localDate, localIsoWeekday, localTime, zonedTimeToUtc } from '../src/index.js';

describe('time helpers', () => {
  it('IST local date flips at 18:30 UTC', () => {
    expect(localDate(new Date('2026-12-14T18:29:00Z'), 'Asia/Kolkata')).toBe('2026-12-14');
    expect(localDate(new Date('2026-12-14T18:30:00Z'), 'Asia/Kolkata')).toBe('2026-12-15');
  });

  it('local time and weekday', () => {
    const t = new Date('2026-12-14T13:30:00Z'); // Monday 19:00 IST
    expect(localTime(t, 'Asia/Kolkata')).toBe('19:00');
    expect(localIsoWeekday(t, 'Asia/Kolkata')).toBe(1);
  });

  it('zonedTimeToUtc', () => {
    expect(zonedTimeToUtc('2026-12-14', '19:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-14T13:30:00.000Z');
  });

  it('dayRange covers 24h in IST', () => {
    const r = dayRange('2026-12-14', 'Asia/Kolkata');
    expect(r.start.toISOString()).toBe('2026-12-13T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-14T18:30:00.000Z');
  });

  it('dayRange handles a DST day (23h)', () => {
    const r = dayRange('2026-03-08', 'America/New_York');
    expect((r.end.getTime() - r.start.getTime()) / 3_600_000).toBe(23);
  });
});
