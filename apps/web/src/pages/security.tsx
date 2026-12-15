import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardEntry, Candidate, CheckInInput, EodListItem, EodReport, Page, VisitDetail } from '@visitflow/contracts';
import type { ActivityStatus } from '@visitflow/domain';
import { useState } from 'react';
import { CameraCapture, Photo } from '../components/camera';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../lib/app';
import { ACTIVITY_LABEL, ACTIVITY_TONE, fmtDate, fmtDateTime, fmtTime, fromLocalInput, human, minutesSince, todayIn, toLocalInput } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Loading, Modal, PageHeader, Select, Stat, Table, Td, Textarea } from '../ui';

interface SecurityKpis {
  kpis: { expected: number; late: number; checkedInToday: number; waiting: number; interviewing: number; awaitingCheckout: number; overdue: number; inside: number; pendingEodItems: number };
}

const COLUMNS: Array<{ title: string; statuses: ActivityStatus[] }> = [
  { title: 'Expected', statuses: ['LATE', 'EXPECTED'] },
  { title: 'Waiting in lobby', statuses: ['WAITING'] },
  { title: 'Interviewing', statuses: ['INTERVIEWING'] },
  { title: 'Awaiting checkout', statuses: ['OVERDUE', 'AWAITING_CHECKOUT'] },
];

export function useBoard(date?: string) {
  const { location } = useApp();
  return useQuery({ queryKey: ['board', location.id, date], queryFn: () => api.get<BoardEntry[]>('/visits/board', { locationId: location.id, date }), refetchInterval: 30_000 });
}

export function SecurityPage() {
  const { location, can } = useApp();
  const board = useBoard();
  const kpis = useQuery({ queryKey: ['dashboard', 'security', location.id], queryFn: () => api.get<SecurityKpis>('/dashboards/security', { locationId: location.id }) });
  const [checkIn, setCheckIn] = useState<{ open: boolean; entry?: BoardEntry }>({ open: false });
  const [checkout, setCheckout] = useState<BoardEntry | null>(null);
  const [showLeft, setShowLeft] = useState(false);
  const k = kpis.data?.kpis;
  const left = (board.data ?? []).filter((e) => e.activity === 'LEFT');

  return (
    <>
      <PageHeader
        title="Security desk"
        subtitle={`${location.name} · ${fmtDate(todayIn(location.timezone))}`}
        actions={can('visit:checkin') && <Button size="lg" onClick={() => setCheckIn({ open: true })}>+ Check in candidate</Button>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Stat label="Expected" value={k?.expected ?? '–'} />
        <Stat label="Late" value={k?.late ?? '–'} tone={k?.late ? 'amber' : 'default'} />
        <Stat label="Checked in" value={k?.checkedInToday ?? '–'} />
        <Stat label="Waiting" value={k?.waiting ?? '–'} />
        <Stat label="Interviewing" value={k?.interviewing ?? '–'} />
        <Stat label="Awaiting out" value={k?.awaitingCheckout ?? '–'} />
        <Stat label="Overdue" value={k?.overdue ?? '–'} tone={k?.overdue ? 'red' : 'default'} />
        <Stat label="Inside now" value={k?.inside ?? '–'} hint={k?.pendingEodItems ? `${k.pendingEodItems} EOD to verify` : undefined} />
      </div>

      {board.isLoading ? (
        <Loading />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const items = (board.data ?? []).filter((e) => e.activity && col.statuses.includes(e.activity));
            return (
              <div key={col.title} className="rounded-xl bg-slate-100/70 p-3">
                <div className="mb-2 flex items-center justify-between px-1">
                  <h2 className="text-sm font-semibold text-slate-700">{col.title}</h2>
                  <span className="text-xs text-slate-500">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.length === 0 && <div className="px-1 py-4 text-center text-xs text-slate-400">None</div>}
                  {items.map((e) => (
                    <BoardCard key={e.candidate.id} e={e} tz={location.timezone} onCheckIn={() => setCheckIn({ open: true, entry: e })} onCheckOut={() => setCheckout(e)} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-6">
        <button className="text-sm text-slate-600 underline" onClick={() => setShowLeft((v) => !v)}>
          {showLeft ? 'Hide' : 'Show'} checked out today ({left.length})
        </button>
        {showLeft && (
          <Card className="mt-2">
            <Table head={['Candidate', 'In', 'Out', 'Method']}>
              {left.map((e) => (
                <tr key={e.candidate.id}>
                  <Td>{e.candidate.fullName}</Td>
                  <Td>{fmtTime(e.visit?.checkedInAt, location.timezone)}</Td>
                  <Td>{fmtTime(e.visit?.checkedOutAt, location.timezone)}</Td>
                  <Td>{e.visit?.checkoutMethod && human(e.visit.checkoutMethod)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </div>

      {checkIn.open && <CheckInModal entry={checkIn.entry} board={board.data ?? []} onClose={() => setCheckIn({ open: false })} />}
      {checkout && <CheckOutModal entry={checkout} onClose={() => setCheckout(null)} />}
    </>
  );
}

function BoardCard({ e, tz, onCheckIn, onCheckOut }: { e: BoardEntry; tz: string; onCheckIn: () => void; onCheckOut: () => void }) {
  const { can } = useApp();
  const next = e.interviews.find((i) => i.status === 'SCHEDULED' || i.status === 'IN_PROGRESS') ?? e.interviews[e.interviews.length - 1];
  const inside = e.visit?.presence === 'INSIDE';
  return (
    <div className={`rounded-lg border bg-white p-3 shadow-sm ${e.activity === 'OVERDUE' ? 'border-red-300' : 'border-slate-200'}`}>
      <div className="flex items-start gap-3">
        <Photo mediaId={e.visit?.photoMediaId} name={e.candidate.fullName} size={40} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{e.candidate.fullName}</div>
          <div className="text-xs text-slate-500">{e.candidate.phone ?? 'No phone'}</div>
        </div>
        {e.activity && <Badge tone={ACTIVITY_TONE[e.activity]}>{ACTIVITY_LABEL[e.activity]}</Badge>}
      </div>
      {next && (
        <div className="mt-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-600">
          {fmtTime(next.scheduledStart, tz)}–{fmtTime(next.scheduledEnd, tz)} · {next.roomName ?? '—'} · {next.panelists.join(', ') || 'No interviewer'}
          {next.overrun && <span className="ml-1 font-medium text-amber-700">(overrunning)</span>}
          {e.interviews.length > 1 && <span className="ml-1">· {e.interviews.length} rounds</span>}
        </div>
      )}
      {e.visit && inside && (
        <div className="mt-1.5 text-xs text-slate-500">
          In since {fmtTime(e.visit.checkedInAt, tz)} ({minutesSince(e.visit.checkedInAt)} min){e.visit.badgeNo && ` · Badge ${e.visit.badgeNo}`}
          {e.visit.carriedOver && <Badge tone="red">from earlier day</Badge>}
          {e.visit.isUnscheduled && <span className="ml-1"><Badge tone="amber">Unscheduled</Badge></span>}
        </div>
      )}
      <div className="mt-2 flex gap-2">
        {!e.visit && can('visit:checkin') && (
          <Button size="sm" onClick={onCheckIn}>
            Check in
          </Button>
        )}
        {inside && can('visit:checkout') && (
          <Button size="sm" variant={e.activity === 'OVERDUE' || e.activity === 'AWAITING_CHECKOUT' ? 'primary' : 'secondary'} onClick={onCheckOut}>
            Check out
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- check-in

function CheckInModal({ entry, board, onClose }: { entry?: BoardEntry; board: BoardEntry[]; onClose: () => void }) {
  const { location } = useApp();
  const qc = useQueryClient();
  const [candidate, setCandidate] = useState<{ id: string; fullName: string; phone: string | null } | null>(entry ? entry.candidate : null);
  const [walkIn, setWalkIn] = useState({ fullName: '', phone: '', email: '' });
  const [mode, setMode] = useState<'pick' | 'new'>(entry ? 'pick' : 'pick');
  const [q, setQ] = useState('');
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [skipPhoto, setSkipPhoto] = useState(false);
  const [skipReason, setSkipReason] = useState('');
  const [consent, setConsent] = useState(false);
  const [badgeNo, setBadgeNo] = useState('');
  const [idType, setIdType] = useState('');
  const [idLast4, setIdLast4] = useState('');
  const [backdate, setBackdate] = useState(false);
  const [entryTime, setEntryTime] = useState(toLocalInput(new Date().toISOString()));
  const [backfillReason, setBackfillReason] = useState('');

  const expected = board.filter((b) => !b.visit && (b.activity === 'EXPECTED' || b.activity === 'LATE'));
  const search = useQuery({
    queryKey: ['candidates', 'search', q],
    queryFn: () => api.get<Page<Candidate>>('/candidates', { q, limit: 8 }),
    enabled: q.trim().length >= 2,
  });
  const todays = candidate ? board.find((b) => b.candidate.id === candidate.id)?.interviews.filter((i) => i.status === 'SCHEDULED' || i.status === 'IN_PROGRESS') ?? [] : [];

  const submit = useMutation({
    mutationFn: () => {
      const body: CheckInInput = {
        locationId: location.id,
        candidateId: mode === 'pick' ? candidate?.id : null,
        newCandidate:
          mode === 'new' ? { fullName: walkIn.fullName, phone: walkIn.phone || null, email: walkIn.email || null } : null,
        interviewIds: [],
        photoMediaId: skipPhoto ? null : photoId,
        photoSkipReason: skipPhoto ? skipReason : null,
        consentAccepted: consent,
        badgeNo: badgeNo || null,
        idProofType: (idType || null) as CheckInInput['idProofType'],
        idProofLast4: idLast4 || null,
        entryTime: backdate ? fromLocalInput(entryTime) : null,
        backfillReason: backdate ? backfillReason : null,
      };
      return api.post<VisitDetail>('/visits', body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['board'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
  });

  const who = mode === 'new' ? walkIn.fullName.trim().length >= 2 : !!candidate;
  const photoOk = skipPhoto ? skipReason.trim().length >= 3 : !!photoId && consent;
  const backOk = !backdate || backfillReason.trim().length >= 3;

  return (
    <Modal open onClose={onClose} title="Check in candidate" wide>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <div className="flex gap-2">
            <Button size="sm" variant={mode === 'pick' ? 'primary' : 'secondary'} onClick={() => setMode('pick')}>
              Scheduled / existing
            </Button>
            <Button
              size="sm"
              variant={mode === 'new' ? 'primary' : 'secondary'}
              onClick={() => {
                setMode('new');
                setCandidate(null);
              }}
            >
              New walk-in
            </Button>
          </div>

          {mode === 'pick' && !candidate && (
            <>
              {expected.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-semibold text-slate-500 uppercase">Expected today</div>
                  <div className="max-h-48 space-y-1 overflow-y-auto">
                    {expected.map((e) => (
                      <button key={e.candidate.id} className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-brand-50" onClick={() => setCandidate(e.candidate)}>
                        <span className="font-medium">{e.candidate.fullName}</span>
                        <span className="text-xs text-slate-500">{fmtTime(e.interviews[0]?.scheduledStart, location.timezone)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <Field label="Search by name, phone or email">{(id) => <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type at least 2 characters" autoFocus />}</Field>
              {search.data?.items.map((c) => (
                <button key={c.id} className="flex w-full justify-between rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-brand-50" onClick={() => setCandidate(c)}>
                  <span className="font-medium">{c.fullName}</span>
                  <span className="text-xs text-slate-500">{c.phone}</span>
                </button>
              ))}
              {search.data && search.data.items.length === 0 && <p className="text-sm text-slate-500">No match. Use “New walk-in”.</p>}
            </>
          )}

          {mode === 'pick' && candidate && (
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">{candidate.fullName}</div>
                  <div className="text-xs text-slate-500">{candidate.phone}</div>
                </div>
                {!entry && (
                  <Button size="sm" variant="ghost" onClick={() => setCandidate(null)}>
                    Change
                  </Button>
                )}
              </div>
              <div className="mt-2 text-xs text-slate-600">
                {todays.length ? (
                  <>
                    <div className="font-medium">Will be linked to today’s interviews:</div>
                    {todays.map((i) => (
                      <div key={i.id}>
                        {fmtTime(i.scheduledStart, location.timezone)} · {i.roomName} · {i.panelists.join(', ')}
                      </div>
                    ))}
                  </>
                ) : (
                  <Badge tone="amber">No interview today: TA will be alerted</Badge>
                )}
              </div>
            </div>
          )}

          {mode === 'new' && (
            <div className="space-y-3">
              <Field label="Full name">{(id) => <Input id={id} value={walkIn.fullName} onChange={(e) => setWalkIn({ ...walkIn, fullName: e.target.value })} autoFocus />}</Field>
              <Field label="Phone" hint="International format, e.g. +919876543210">
                {(id) => <Input id={id} value={walkIn.phone} onChange={(e) => setWalkIn({ ...walkIn, phone: e.target.value })} inputMode="tel" />}
              </Field>
              <Field label="Email">{(id) => <Input id={id} type="email" value={walkIn.email} onChange={(e) => setWalkIn({ ...walkIn, email: e.target.value })} />}</Field>
              <p className="text-xs text-amber-700">Walk-ins without an interview today are flagged and TA is notified.</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Visitor badge no.">{(id) => <Input id={id} value={badgeNo} onChange={(e) => setBadgeNo(e.target.value)} />}</Field>
            <Field label="ID proof (type / last 4)">
              {(id) => (
                <div className="flex gap-1">
                  <Select id={id} value={idType} onChange={(e) => setIdType(e.target.value)}>
                    <option value="">—</option>
                    {['AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENCE', 'VOTER_ID', 'OTHER'].map((t) => (
                      <option key={t} value={t}>
                        {human(t)}
                      </option>
                    ))}
                  </Select>
                  <Input value={idLast4} maxLength={4} onChange={(e) => setIdLast4(e.target.value)} className="w-20" aria-label="Last 4" />
                </div>
              )}
            </Field>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={backdate} onChange={(e) => setBackdate(e.target.checked)} /> Record an earlier entry time (paper log / outage)
          </label>
          {backdate && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Actual entry time">{(id) => <Input id={id} type="datetime-local" value={entryTime} onChange={(e) => setEntryTime(e.target.value)} />}</Field>
              <Field label="Reason">{(id) => <Input id={id} value={backfillReason} onChange={(e) => setBackfillReason(e.target.value)} />}</Field>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-700">Photograph</div>
          {!skipPhoto && <CameraCapture onUploaded={setPhotoId} />}
          {!skipPhoto && (
            <label className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
              <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                Candidate was informed and agreed: the photo is used only to identify them on the premises today and is deleted automatically after the retention period.
              </span>
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={skipPhoto} onChange={(e) => setSkipPhoto(e.target.checked)} /> Can’t take a photo
          </label>
          {skipPhoto && <Field label="Reason (required)">{(id) => <Input id={id} value={skipReason} onChange={(e) => setSkipReason(e.target.value)} placeholder="e.g. candidate declined, camera broken" />}</Field>}
        </div>
      </div>

      <ErrorText>{submit.error ? errorMessage(submit.error) : null}</ErrorText>
      <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button size="lg" onClick={() => submit.mutate()} disabled={!who || !photoOk || !backOk} loading={submit.isPending}>
          Check in
        </Button>
      </div>
    </Modal>
  );
}

// --------------------------------------------------------------- check-out

function CheckOutModal({ entry, onClose }: { entry: BoardEntry; onClose: () => void }) {
  const qc = useQueryClient();
  const { location } = useApp();
  const [method, setMethod] = useState<'DESK' | 'VERIFIED_ABSENT' | 'BACKFILLED'>('DESK');
  const [exitTime, setExitTime] = useState(toLocalInput(new Date().toISOString()));
  const [reason, setReason] = useState('');
  const open = entry.interviews.filter((i) => i.status === 'SCHEDULED' || i.status === 'IN_PROGRESS');
  const m = useMutation({
    mutationFn: () =>
      api.post(`/visits/${entry.visit!.id}/check-out`, {
        version: entry.visit!.version,
        method,
        exitTime: method === 'DESK' ? null : fromLocalInput(exitTime),
        reason: reason || null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['board'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['eod'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={`Check out ${entry.candidate.fullName}`}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Photo mediaId={entry.visit?.photoMediaId} name={entry.candidate.fullName} size={64} />
          <div className="text-sm text-slate-600">
            Checked in {fmtDateTime(entry.visit?.checkedInAt, location.timezone)}
            {entry.visit?.badgeNo && <div>Collect badge {entry.visit.badgeNo}</div>}
          </div>
        </div>
        {open.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            {open.length} interview(s) not finished. They will be marked “candidate left”.
          </div>
        )}
        <Field label="How">
          {(id) => (
            <Select id={id} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
              <option value="DESK">Candidate is at the desk now</option>
              <option value="VERIFIED_ABSENT">Already left: verified by phone/search</option>
              <option value="BACKFILLED">Enter from paper log</option>
            </Select>
          )}
        </Field>
        {method !== 'DESK' && (
          <>
            <Field label="Actual exit time">{(id) => <Input id={id} type="datetime-local" value={exitTime} onChange={(e) => setExitTime(e.target.value)} />}</Field>
            <Field label="Reason / how verified (required)">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
          </>
        )}
        <ErrorText>{m.error ? errorMessage(m.error) : null}</ErrorText>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate()} loading={m.isPending} disabled={method !== 'DESK' && reason.trim().length < 3}>
            Confirm check-out
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// --------------------------------------------------------------------- EOD

export function EodPage() {
  const { location, can } = useApp();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['eod', 'list', location.id], queryFn: () => api.get<EodListItem[]>('/eod-reports', { locationId: location.id }) });
  const [selected, setSelected] = useState<string | null>(null);
  const reportId = selected ?? list.data?.[0]?.id ?? null;
  const report = useQuery({ queryKey: ['eod', 'report', reportId], queryFn: () => api.get<EodReport>(`/eod-reports/${reportId}`), enabled: !!reportId });
  const generate = useMutation({
    mutationFn: () => api.post<EodReport>('/eod-reports/generate', { locationId: location.id }),
    onSuccess: (r) => {
      setSelected(r.id);
      void qc.invalidateQueries({ queryKey: ['eod'] });
    },
  });
  const [resolving, setResolving] = useState<EodReport['items'][number] | null>(null);

  return (
    <>
      <PageHeader
        title="End-of-day verification"
        subtitle="Candidates still marked inside. Verify physical presence, contact them, and record the outcome. Nobody is checked out automatically."
        actions={
          <>
            {reportId && (
              <a className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-slate-50" href={api.url(`/eod-reports/${reportId}/export`)}>
                Export CSV
              </a>
            )}
            {can('eod:resolve') && (
              <Button onClick={() => generate.mutate()} loading={generate.isPending}>
                Run / refresh today’s report
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <Card title="Reports">
          {list.isLoading ? (
            <Loading />
          ) : !list.data?.length ? (
            <p className="text-sm text-slate-500">No reports yet. They are generated automatically at the configured EOD time.</p>
          ) : (
            <div className="space-y-1">
              {list.data.map((r) => (
                <button key={r.id} onClick={() => setSelected(r.id)} className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm ${r.id === reportId ? 'bg-brand-50 font-medium' : 'hover:bg-slate-50'}`}>
                  <span>{fmtDate(r.businessDate)}</span>
                  {r.pending > 0 ? <Badge tone="red">{r.pending}</Badge> : <Badge tone="green">✓</Badge>}
                </button>
              ))}
            </div>
          )}
        </Card>
        <div>
          {report.isLoading && <Loading />}
          {report.data && (
            <Card title={`${fmtDate(report.data.businessDate)} · generated ${fmtTime(report.data.generatedAt, location.timezone)}${report.data.generatedByName ? ` by ${report.data.generatedByName}` : ' automatically'}`}>
              <div className="mb-3 flex gap-4 text-sm text-slate-600">
                <span>Visits today: {report.data.summary.totalVisits}</span>
                <span>Still inside at report time: {report.data.summary.stillInside}</span>
                <span>Carried over: {report.data.summary.carriedOver}</span>
              </div>
              {report.data.items.length === 0 ? (
                <Empty>Everyone was checked out. 🎉</Empty>
              ) : (
                <Table head={['Candidate', 'In since', 'Interviewers', 'Contact log', 'Status', '']}>
                  {report.data.items.map((i) => (
                    <tr key={i.id} className={i.presenceNow === 'INSIDE' && i.resolution !== 'FOUND_INSIDE' ? 'bg-red-50/40' : ''}>
                      <Td>
                        <div className="flex items-center gap-2">
                          <Photo mediaId={i.photoMediaId} name={i.candidate.fullName} size={36} />
                          <div>
                            <div className="font-medium">{i.candidate.fullName}</div>
                            {i.candidate.phone && (
                              <a className="text-xs text-brand-600" href={`tel:${i.candidate.phone}`}>
                                {i.candidate.phone}
                              </a>
                            )}
                            {i.carriedOver && <div><Badge tone="red">carried over</Badge></div>}
                          </div>
                        </div>
                      </Td>
                      <Td>
                        {fmtDateTime(i.checkedInAt, location.timezone)}
                        {i.badgeNo && <div className="text-xs text-slate-500">Badge {i.badgeNo}</div>}
                      </Td>
                      <Td className="text-xs">{i.panelists.join(', ') || '—'}</Td>
                      <Td className="text-xs">
                        {i.contactAttempts.map((a, idx) => (
                          <div key={idx}>
                            {fmtTime(a.at, location.timezone)} {human(a.outcome)} ({a.by}){a.note && `: ${a.note}`}
                          </div>
                        ))}
                      </Td>
                      <Td>
                        <Badge tone={i.resolution === 'PENDING' ? 'amber' : i.resolution === 'UNREACHABLE' ? 'red' : 'green'}>{human(i.resolution)}</Badge>
                        <div className="mt-1 text-xs text-slate-500">{i.presenceNow === 'INSIDE' ? 'Still marked inside' : 'Checked out'}</div>
                        {i.notes && <div className="mt-1 text-xs text-slate-600">{i.notes}</div>}
                      </Td>
                      <Td>
                        {can('eod:resolve') && (i.presenceNow === 'INSIDE' || i.resolution === 'PENDING') && (
                          <Button size="sm" variant="secondary" onClick={() => setResolving(i)}>
                            Verify
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          )}
        </div>
      </div>
      {resolving && <ResolveModal item={resolving} onClose={() => setResolving(null)} />}
    </>
  );
}

function ResolveModal({ item, onClose }: { item: EodReport['items'][number]; onClose: () => void }) {
  const qc = useQueryClient();
  const [resolution, setResolution] = useState<'FOUND_INSIDE' | 'CONTACTED_LEFT' | 'UNREACHABLE'>('CONTACTED_LEFT');
  const [notes, setNotes] = useState('');
  const [exitTime, setExitTime] = useState(toLocalInput(new Date().toISOString()));
  const [outcome, setOutcome] = useState('NO_ANSWER');
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['eod'] });
    void qc.invalidateQueries({ queryKey: ['board'] });
  };
  const contact = useMutation({ mutationFn: () => api.post(`/eod-reports/items/${item.id}/contact-attempts`, { outcome, note: notes || undefined }), onSuccess: done });
  const resolve = useMutation({
    mutationFn: () => api.post(`/eod-reports/items/${item.id}/resolve`, { resolution, notes: notes || null, exitTime: resolution === 'CONTACTED_LEFT' ? fromLocalInput(exitTime) : null }),
    onSuccess: () => {
      done();
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={`Verify ${item.candidate.fullName}`}>
      <div className="space-y-4">
        {item.candidate.phone && (
          <a href={`tel:${item.candidate.phone}`} className="block rounded-lg bg-brand-50 px-3 py-2 text-center font-medium text-brand-700">
            📞 Call {item.candidate.phone}
          </a>
        )}
        <div className="flex items-end gap-2">
          <Field label="Log a contact attempt">
            {(id) => (
              <Select id={id} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                <option value="NO_ANSWER">No answer</option>
                <option value="REACHED">Reached</option>
                <option value="MESSAGE_LEFT">Message left</option>
                <option value="WRONG_NUMBER">Wrong number</option>
              </Select>
            )}
          </Field>
          <Button variant="secondary" onClick={() => contact.mutate()} loading={contact.isPending}>
            Log
          </Button>
        </div>
        <Field label="Outcome">
          {(id) => (
            <Select id={id} value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)}>
              <option value="CONTACTED_LEFT">Confirmed they already left (record check-out)</option>
              <option value="FOUND_INSIDE">Found on premises (check out at desk when they leave)</option>
              <option value="UNREACHABLE">Cannot locate or reach (escalate to TA)</option>
            </Select>
          )}
        </Field>
        {resolution === 'CONTACTED_LEFT' && <Field label="When did they leave?">{(id) => <Input id={id} type="datetime-local" value={exitTime} onChange={(e) => setExitTime(e.target.value)} />}</Field>}
        <Field label={resolution === 'CONTACTED_LEFT' ? 'How was this verified? (required)' : 'Notes'}>{(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <ErrorText>{resolve.error ? errorMessage(resolve.error) : contact.error ? errorMessage(contact.error) : null}</ErrorText>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => resolve.mutate()} loading={resolve.isPending} disabled={resolution === 'CONTACTED_LEFT' && notes.trim().length < 3}>
            Save outcome
          </Button>
        </div>
      </div>
    </Modal>
  );
}
