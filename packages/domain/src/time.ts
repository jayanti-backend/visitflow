/**
 * Timezone helpers. All instants are stored in UTC; "business day" is the
 * location's local calendar day (e.g. Asia/Kolkata).
 */

function parts(instant: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(instant)) p[x.type] = x.value;
  return p as { year: string; month: string; day: string; hour: string; minute: string; second: string; weekday: string };
}

/** Offset of `timeZone` from UTC at `instant`, in ms (IST = +19800000). */
export function tzOffsetMs(instant: Date, timeZone: string): number {
  const p = parts(instant, timeZone);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Local calendar date (YYYY-MM-DD) of `instant` in `timeZone`. */
export function localDate(instant: Date, timeZone: string): string {
  const p = parts(instant, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Local wall-clock time (HH:mm). */
export function localTime(instant: Date, timeZone: string): string {
  const p = parts(instant, timeZone);
  return `${p.hour}:${p.minute}`;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** ISO weekday (1 = Monday … 7 = Sunday) in `timeZone`. */
export function localIsoWeekday(instant: Date, timeZone: string): number {
  return WEEKDAYS[parts(instant, timeZone).weekday] ?? 0;
}

/** UTC instant of local wall time `date`+`time` (HH:mm) in `timeZone`. */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ts = guess - tzOffsetMs(new Date(guess), timeZone);
  // Second pass handles DST transitions between guess and result.
  ts = guess - tzOffsetMs(new Date(ts), timeZone);
  return new Date(ts);
}

/** [start, end) UTC instants covering the local calendar day. */
export function dayRange(date: string, timeZone: string): { start: Date; end: Date } {
  const start = zonedTimeToUtc(date, '00:00', timeZone);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { start, end: zonedTimeToUtc(next, '00:00', timeZone) };
}
