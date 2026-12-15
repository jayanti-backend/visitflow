import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Interview } from '@visitflow/contracts';
import { useState } from 'react';
import { Photo } from '../components/camera';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../lib/app';
import { ACTIVITY_LABEL, ACTIVITY_TONE, STATUS_TONE, fmtDate, fmtTime, human, minutesSince, todayIn } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorText, Input, Loading, PageHeader, Stat } from '../ui';

export function InterviewerPage() {
  const { location } = useApp();
  const [date, setDate] = useState(todayIn(location.timezone));
  const list = useQuery({
    queryKey: ['interviews', 'mine', location.id, date],
    queryFn: () => api.get<Interview[]>('/interviews', { locationId: location.id, date, mine: true }),
    refetchInterval: 30_000,
  });
  const live = (list.data ?? []).filter((i) => i.status !== 'CANCELLED');
  const now = Date.now();
  const isToday = date === todayIn(location.timezone);

  return (
    <>
      <PageHeader
        title="My interviews"
        subtitle={fmtDate(date)}
        actions={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" aria-label="Date" />}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Total" value={live.length} />
        <Stat label="Arrived & waiting" value={live.filter((i) => i.status === 'SCHEDULED' && i.arrival.activity === 'WAITING').length} tone="amber" />
        <Stat label="In progress" value={live.filter((i) => i.status === 'IN_PROGRESS').length} />
        <Stat label="Upcoming" value={live.filter((i) => i.status === 'SCHEDULED' && new Date(i.scheduledStart).getTime() > now).length} />
        <Stat label="Completed" value={live.filter((i) => i.status === 'COMPLETED').length} />
      </div>
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.length ? (
        <Empty>No interviews on this day.</Empty>
      ) : (
        <div className="space-y-3">
          {list.data.map((i) => (
            <InterviewCard key={i.id} i={i} tz={location.timezone} actionable={isToday} />
          ))}
        </div>
      )}
    </>
  );
}

function InterviewCard({ i, tz, actionable }: { i: Interview; tz: string; actionable: boolean }) {
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: (action: 'start' | 'complete') => api.post<Interview>(`/interviews/${i.id}/${action}`, { version: i.version }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['interviews'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
  const arrived = i.arrival.activity && ['WAITING', 'INTERVIEWING', 'AWAITING_CHECKOUT', 'OVERDUE'].includes(i.arrival.activity);
  return (
    <Card>
      <div className="flex flex-wrap items-start gap-4">
        <div className="w-24 shrink-0">
          <div className="text-lg font-semibold tabular-nums">{fmtTime(i.scheduledStart, tz)}</div>
          <div className="text-xs text-slate-500">to {fmtTime(i.scheduledEnd, tz)}</div>
        </div>
        <Photo mediaId={i.arrival.photoMediaId} name={i.candidate.fullName} size={56} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{i.candidate.fullName}</span>
            <Badge tone={STATUS_TONE[i.status]}>{human(i.status)}</Badge>
            {i.overrun && <Badge tone="amber">Over time</Badge>}
            {i.mode === 'IN_PERSON' && i.arrival.activity && i.status === 'SCHEDULED' && (
              <Badge tone={ACTIVITY_TONE[i.arrival.activity]}>
                {i.arrival.activity === 'WAITING' && i.arrival.checkedInAt ? `Arrived · waiting ${minutesSince(i.arrival.checkedInAt)} min` : ACTIVITY_LABEL[i.arrival.activity]}
              </Badge>
            )}
          </div>
          <div className="text-sm text-slate-600">
            {i.position?.title ?? 'Position n/a'} · Round {i.roundNo} ({i.roundType}) · {i.mode === 'VIRTUAL' ? 'Virtual' : (i.room?.name ?? '—')}
            {i.room?.floor && `, floor ${i.room.floor}`}
          </div>
          {i.topics.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {i.topics.map((t) => (
                <Badge key={t} tone="blue">
                  {t}
                </Badge>
              ))}
            </div>
          )}
          {i.notes && <p className="text-sm text-slate-600">{i.notes}</p>}
          {i.meetingLink && (
            <a href={i.meetingLink} target="_blank" rel="noreferrer noopener" className="text-sm text-brand-600 underline">
              Join meeting
            </a>
          )}
          <div className="text-xs text-slate-500">
            Panel: {i.panelists.map((p) => p.name + (p.isLead ? ' (lead)' : '')).join(', ')} · {i.candidate.email ?? ''} {i.candidate.phone ?? ''}
          </div>
        </div>
        {actionable && (
          <div className="flex flex-col gap-2">
            {i.status === 'SCHEDULED' && (
              <Button onClick={() => act.mutate('start')} loading={act.isPending} disabled={i.mode === 'IN_PERSON' && !arrived} title={i.mode === 'IN_PERSON' && !arrived ? 'Candidate has not checked in yet' : undefined}>
                Start
              </Button>
            )}
            {i.status === 'IN_PROGRESS' && (
              <Button onClick={() => act.mutate('complete')} loading={act.isPending}>
                Complete
              </Button>
            )}
          </div>
        )}
      </div>
      <ErrorText>{act.error ? errorMessage(act.error) : null}</ErrorText>
    </Card>
  );
}
