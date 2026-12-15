import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Candidate, Interview, Page, Position, Room } from '@visitflow/contracts';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../lib/app';
import { ACTIVITY_LABEL, ACTIVITY_TONE, STATUS_TONE, fmtDate, fmtTime, fromLocalInput, human, todayIn, toLocalInput } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Loading, Modal, PageHeader, Select, Stat, Table, Td, Textarea } from '../ui';

interface TaDash {
  date: string;
  kpis: Record<'scheduled' | 'expected' | 'inside' | 'interviewing' | 'completed' | 'cancelled' | 'noShow' | 'pendingCheckout' | 'overdue', number>;
  byInterviewer: Array<{ userId: string; name: string; total: number; completed: number }>;
  byHour: Array<{ hour: number; count: number }>;
}

export function TaDashboardPage() {
  const { location } = useApp();
  const [date, setDate] = useState(todayIn(location.timezone));
  const d = useQuery({ queryKey: ['dashboard', 'ta', location.id, date], queryFn: () => api.get<TaDash>('/dashboards/ta', { locationId: location.id, date }) });
  const k = d.data?.kpis;
  const max = Math.max(1, ...(d.data?.byInterviewer.map((x) => x.total) ?? [1]));
  return (
    <>
      <PageHeader title="TA dashboard" subtitle={fmtDate(date)} actions={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" />} />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Stat label="Scheduled" value={k?.scheduled ?? '–'} />
        <Stat label="Expected" value={k?.expected ?? '–'} />
        <Stat label="Inside now" value={k?.inside ?? '–'} />
        <Stat label="Interviewing" value={k?.interviewing ?? '–'} />
        <Stat label="Completed" value={k?.completed ?? '–'} />
        <Stat label="No-show" value={k?.noShow ?? '–'} />
        <Stat label="Pending checkout" value={k?.pendingCheckout ?? '–'} tone={k?.pendingCheckout ? 'amber' : 'default'} />
        <Stat label="Overdue" value={k?.overdue ?? '–'} tone={k?.overdue ? 'red' : 'default'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Interviews per interviewer">
          {!d.data?.byInterviewer.length ? (
            <Empty>No interviews.</Empty>
          ) : (
            <div className="space-y-2">
              {d.data.byInterviewer.map((x) => (
                <div key={x.userId} className="text-sm">
                  <div className="flex justify-between">
                    <span>{x.name}</span>
                    <span className="tabular-nums text-slate-500">
                      {x.completed}/{x.total}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded bg-slate-100">
                    <div className="h-2 rounded bg-brand-500" style={{ width: `${(x.total / max) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Interviews by hour">
          {!d.data?.byHour.length ? (
            <Empty>No interviews.</Empty>
          ) : (
            <div className="flex h-40 items-end gap-2">
              {d.data.byHour.map((h) => (
                <div key={h.hour} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-xs tabular-nums">{h.count}</span>
                  <div className="w-full rounded-t bg-brand-500" style={{ height: `${(h.count / Math.max(...d.data!.byHour.map((x) => x.count))) * 100}%` }} />
                  <span className="text-xs text-slate-500">{h.hour}:00</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
      <div className="mt-4">
        <ScheduleTable date={date} />
      </div>
    </>
  );
}

export function SchedulePage() {
  const { location, can } = useApp();
  const [date, setDate] = useState(todayIn(location.timezone));
  const [editing, setEditing] = useState<Interview | 'new' | null>(null);
  return (
    <>
      <PageHeader
        title="Interview schedule"
        subtitle={fmtDate(date)}
        actions={
          <>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" />
            {can('interview:schedule') && <Button onClick={() => setEditing('new')}>+ Schedule interview</Button>}
          </>
        }
      />
      <ScheduleTable date={date} onEdit={can('interview:schedule') ? setEditing : undefined} />
      {editing && <InterviewForm interview={editing === 'new' ? null : editing} defaultDate={date} onClose={() => setEditing(null)} />}
    </>
  );
}

function ScheduleTable({ date, onEdit }: { date: string; onEdit?: (i: Interview) => void }) {
  const { location, can } = useApp();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['interviews', 'all', location.id, date], queryFn: () => api.get<Interview[]>('/interviews', { locationId: location.id, date }) });
  const act = useMutation({
    mutationFn: ({ i, action, reason }: { i: Interview; action: string; reason?: string }) => api.post(`/interviews/${i.id}/${action}`, { version: i.version, reason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['interviews'] }),
  });
  return (
    <Card title="Interviews">
      <ErrorText>{act.error ? errorMessage(act.error) : null}</ErrorText>
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.length ? (
        <Empty>No interviews scheduled.</Empty>
      ) : (
        <Table head={['Time', 'Candidate', 'Round', 'Room', 'Interviewers', 'Status', 'Arrival', '']}>
          {list.data.map((i) => (
            <tr key={i.id}>
              <Td className="whitespace-nowrap tabular-nums">
                {fmtTime(i.scheduledStart, location.timezone)}–{fmtTime(i.scheduledEnd, location.timezone)}
              </Td>
              <Td>
                <div className="font-medium">{i.candidate.fullName}</div>
                <div className="text-xs text-slate-500">{i.position?.title}</div>
              </Td>
              <Td>
                {i.roundNo} · {i.roundType}
                {i.topics.length > 0 && <div className="text-xs text-slate-500">{i.topics.join(', ')}</div>}
              </Td>
              <Td>{i.mode === 'VIRTUAL' ? 'Virtual' : i.room?.name}</Td>
              <Td className="text-xs">{i.panelists.map((p) => p.name).join(', ')}</Td>
              <Td>
                <Badge tone={STATUS_TONE[i.status]}>{human(i.status)}</Badge>
                {i.overrun && <Badge tone="amber">Over time</Badge>}
              </Td>
              <Td>{i.arrival.activity && <Badge tone={ACTIVITY_TONE[i.arrival.activity]}>{ACTIVITY_LABEL[i.arrival.activity]}</Badge>}</Td>
              <Td className="whitespace-nowrap">
                {onEdit && i.status === 'SCHEDULED' && (
                  <Button size="sm" variant="ghost" onClick={() => onEdit(i)}>
                    Edit
                  </Button>
                )}
                {can('interview:schedule') && i.status === 'SCHEDULED' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const reason = prompt('Reason for cancelling?');
                      if (reason && reason.trim().length >= 3) act.mutate({ i, action: 'cancel', reason });
                    }}
                  >
                    Cancel
                  </Button>
                )}
                {can('interview:schedule') && i.status === 'SCHEDULED' && !i.arrival.visitId && new Date(i.scheduledStart) < new Date() && (
                  <Button size="sm" variant="ghost" onClick={() => act.mutate({ i, action: 'no-show' })}>
                    No-show
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

function InterviewForm({ interview, defaultDate, onClose }: { interview: Interview | null; defaultDate: string; onClose: () => void }) {
  const { location } = useApp();
  const qc = useQueryClient();
  const rooms = useQuery({ queryKey: ['rooms', location.id], queryFn: () => api.get<Room[]>('/rooms', { locationId: location.id }) });
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => api.get<Position[]>('/positions') });
  const interviewers = useQuery({ queryKey: ['interviewers'], queryFn: () => api.get<Array<{ id: string; name: string }>>('/interviews/interviewers') });
  const [q, setQ] = useState('');
  const cands = useQuery({ queryKey: ['candidates', 'search', q], queryFn: () => api.get<Page<Candidate>>('/candidates', { q, limit: 8 }), enabled: !interview && q.length >= 2 });
  const [candidate, setCandidate] = useState<{ id: string; fullName: string } | null>(interview?.candidate ?? null);
  const [newCand, setNewCand] = useState({ fullName: '', phone: '', email: '' });
  const start0 = interview?.scheduledStart ?? `${defaultDate}T10:00`;
  const [f, setF] = useState({
    positionId: interview?.position?.id ?? '',
    roomId: interview?.room?.id ?? '',
    mode: interview?.mode ?? 'IN_PERSON',
    roundNo: interview?.roundNo ?? 1,
    roundType: interview?.roundType ?? 'Technical',
    topics: interview?.topics.join(', ') ?? '',
    notes: interview?.notes ?? '',
    meetingLink: interview?.meetingLink ?? '',
    start: interview ? toLocalInput(interview.scheduledStart) : start0,
    duration: interview ? Math.round((+new Date(interview.scheduledEnd) - +new Date(interview.scheduledStart)) / 60000) : 60,
    panelistIds: interview?.panelists.map((p) => p.userId) ?? ([] as string[]),
    reason: '',
  });
  const [conflicts, setConflicts] = useState<Array<{ kind: string; label: string }> | null>(null);

  const save = useMutation({
    mutationFn: async (allowConflicts: boolean) => {
      let candidateId = candidate?.id;
      if (!candidateId) {
        const c = await api.post<Candidate>('/candidates', { fullName: newCand.fullName, phone: newCand.phone || null, email: newCand.email || null });
        candidateId = c.id;
        setCandidate(c);
      }
      const startIso = fromLocalInput(f.start);
      const body = {
        positionId: f.positionId || null,
        locationId: location.id,
        roomId: f.mode === 'IN_PERSON' ? f.roomId || null : null,
        mode: f.mode,
        roundNo: Number(f.roundNo),
        roundType: f.roundType,
        topics: f.topics.split(',').map((t) => t.trim()).filter(Boolean),
        notes: f.notes || null,
        meetingLink: f.meetingLink || null,
        scheduledStart: startIso,
        scheduledEnd: new Date(new Date(startIso).getTime() + Number(f.duration) * 60000).toISOString(),
        panelistIds: f.panelistIds,
        allowConflicts,
      };
      return interview ? api.patch(`/interviews/${interview.id}`, { ...body, version: interview.version, reason: f.reason || null }) : api.post('/interviews', { ...body, candidateId });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['interviews'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (e: unknown) => {
      const d = (e as { code?: string; details?: { conflicts?: Array<{ kind: string; label: string }> } }).details;
      if ((e as { code?: string }).code === 'SCHEDULE_CONFLICT' && d?.conflicts) setConflicts(d.conflicts);
    },
  });
  const set = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  const softOnly = conflicts && conflicts.every((c) => c.kind !== 'ROOM');

  return (
    <Modal open onClose={onClose} title={interview ? 'Edit / reschedule interview' : 'Schedule interview'} wide>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 md:col-span-2">
          {interview || candidate ? (
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
              <span className="font-medium">{candidate?.fullName}</span>
              {!interview && (
                <Button size="sm" variant="ghost" onClick={() => setCandidate(null)}>
                  Change
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Field label="Find existing candidate">{(id) => <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, phone, email" />}</Field>
                {cands.data?.items.map((c) => (
                  <button key={c.id} onClick={() => setCandidate(c)} className="mt-1 block w-full rounded border border-slate-200 px-2 py-1 text-left text-sm hover:bg-brand-50">
                    {c.fullName} <span className="text-xs text-slate-500">{c.phone}</span>
                  </button>
                ))}
              </div>
              <div className="space-y-2 rounded-lg border border-dashed border-slate-300 p-3">
                <div className="text-xs font-semibold text-slate-500 uppercase">…or new candidate</div>
                <Input placeholder="Full name" value={newCand.fullName} onChange={(e) => setNewCand({ ...newCand, fullName: e.target.value })} />
                <Input placeholder="+919876543210" value={newCand.phone} onChange={(e) => setNewCand({ ...newCand, phone: e.target.value })} />
                <Input placeholder="Email" type="email" value={newCand.email} onChange={(e) => setNewCand({ ...newCand, email: e.target.value })} />
              </div>
            </div>
          )}
        </div>
        <Field label="Start">{(id) => <Input id={id} type="datetime-local" value={f.start} onChange={(e) => set('start', e.target.value)} />}</Field>
        <Field label="Duration (minutes)">{(id) => <Input id={id} type="number" min={15} step={15} value={f.duration} onChange={(e) => set('duration', e.target.value)} />}</Field>
        <Field label="Mode">
          {(id) => (
            <Select id={id} value={f.mode} onChange={(e) => set('mode', e.target.value)}>
              <option value="IN_PERSON">In person</option>
              <option value="VIRTUAL">Virtual</option>
            </Select>
          )}
        </Field>
        {f.mode === 'IN_PERSON' ? (
          <Field label="Room">
            {(id) => (
              <Select id={id} value={f.roomId} onChange={(e) => set('roomId', e.target.value)}>
                <option value="">Select room</option>
                {rooms.data?.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.floor ? ` (floor ${r.floor})` : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <Field label="Meeting link">{(id) => <Input id={id} value={f.meetingLink} onChange={(e) => set('meetingLink', e.target.value)} placeholder="https://…" />}</Field>
        )}
        <Field label="Position">
          {(id) => (
            <Select id={id} value={f.positionId} onChange={(e) => set('positionId', e.target.value)}>
              <option value="">—</option>
              {positions.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Round #">{(id) => <Input id={id} type="number" min={1} value={f.roundNo} onChange={(e) => set('roundNo', e.target.value)} />}</Field>
          <Field label="Round type">{(id) => <Input id={id} value={f.roundType} onChange={(e) => set('roundType', e.target.value)} />}</Field>
        </div>
        <div className="md:col-span-2">
          <Field label="Interviewers">
            {() => (
              <div className="flex flex-wrap gap-2">
                {interviewers.data?.map((u) => {
                  const on = f.panelistIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => set('panelistIds', on ? f.panelistIds.filter((x) => x !== u.id) : [...f.panelistIds, u.id])}
                      className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-300'}`}
                    >
                      {on ? '✓ ' : ''}
                      {u.name}
                    </button>
                  );
                })}
              </div>
            )}
          </Field>
        </div>
        <Field label="Topics (comma separated)">{(id) => <Input id={id} value={f.topics} onChange={(e) => set('topics', e.target.value)} />}</Field>
        <Field label="Notes for interviewers">{(id) => <Textarea id={id} value={f.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
        {interview && <Field label="Reason for change (sent to panel)">{(id) => <Input id={id} value={f.reason} onChange={(e) => set('reason', e.target.value)} />}</Field>}
      </div>
      {conflicts && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <div className="font-medium">Conflicts:</div>
          {conflicts.map((c, i) => (
            <div key={i}>
              • {human(c.kind)}: {c.label}
            </div>
          ))}
          {softOnly && <div className="mt-1">You can still save if this is intentional.</div>}
        </div>
      )}
      <ErrorText>{save.error && !conflicts ? errorMessage(save.error) : null}</ErrorText>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        {softOnly && (
          <Button variant="danger" onClick={() => save.mutate(true)} loading={save.isPending}>
            Save anyway
          </Button>
        )}
        <Button onClick={() => (setConflicts(null), save.mutate(false))} loading={save.isPending} disabled={(!candidate && newCand.fullName.length < 2) || !f.panelistIds.length}>
          {interview ? 'Save changes' : 'Schedule'}
        </Button>
      </div>
    </Modal>
  );
}

export function ReportsPage() {
  const { location } = useApp();
  const today = todayIn(location.timezone);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const link = (kind: string) => api.url(`/reports/${kind}.csv`, { from, to, locationId: location.id });
  return (
    <>
      <PageHeader title="Reports" subtitle="CSV exports for the selected date range" />
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="From">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="To">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <a className="rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white" href={link('interviews')}>
            Interviews CSV
          </a>
          <a className="rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white" href={link('visits')}>
            Visits (entry/exit) CSV
          </a>
        </div>
      </Card>
    </>
  );
}
