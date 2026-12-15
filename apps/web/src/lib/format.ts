import type { ActivityStatus } from '@visitflow/domain';

export const fmtTime = (iso: string | null | undefined, tz?: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: tz }) : '—';

export const fmtDateTime = (iso: string | null | undefined, tz?: string) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz }) : '—';

export const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const todayIn = (tz: string) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return p; // en-CA => YYYY-MM-DD
};

/** datetime-local value (YYYY-MM-DDTHH:mm) in the browser's zone <-> ISO */
export const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => new Date(v).toISOString();

export const minutesSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));

export const ACTIVITY_LABEL: Record<ActivityStatus, string> = {
  EXPECTED: 'Expected',
  LATE: 'Late',
  WAITING: 'Waiting',
  INTERVIEWING: 'Interviewing',
  AWAITING_CHECKOUT: 'Awaiting checkout',
  OVERDUE: 'Overdue checkout',
  LEFT: 'Left',
};

export const ACTIVITY_TONE: Record<ActivityStatus, Tone> = {
  EXPECTED: 'slate',
  LATE: 'amber',
  WAITING: 'blue',
  INTERVIEWING: 'violet',
  AWAITING_CHECKOUT: 'teal',
  OVERDUE: 'red',
  LEFT: 'green',
};

export const STATUS_TONE: Record<string, Tone> = {
  SCHEDULED: 'blue',
  IN_PROGRESS: 'violet',
  COMPLETED: 'green',
  CANCELLED: 'slate',
  NO_SHOW: 'amber',
  CANDIDATE_LEFT: 'red',
};

export type Tone = 'slate' | 'blue' | 'violet' | 'teal' | 'amber' | 'red' | 'green';

export const human = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
