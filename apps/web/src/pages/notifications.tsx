import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InboxItem, Page } from '@visitflow/contracts';
import clsx from 'clsx';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Button, Card, Empty, Loading, PageHeader } from '../ui';

export function NotificationsPage() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['inbox', 'list'], queryFn: () => api.get<Page<InboxItem> & { unread: number }>('/me/notifications', { limit: 50 }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['inbox'] });
  const readAll = useMutation({ mutationFn: () => api.post('/me/notifications/read-all'), onSuccess: refresh });
  const read = useMutation({ mutationFn: (id: string) => api.post(`/me/notifications/${id}/read`), onSuccess: refresh });
  return (
    <>
      <PageHeader title="Notifications" actions={<Button variant="secondary" onClick={() => readAll.mutate()}>Mark all read</Button>} />
      <Card>
        {list.isLoading ? (
          <Loading />
        ) : !list.data?.items.length ? (
          <Empty>No notifications yet.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.data.items.map((n) => (
              <li key={n.id} className={clsx('flex gap-3 py-3', !n.readAt && 'font-medium')} onClick={() => !n.readAt && read.mutate(n.id)}>
                <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-600')} />
                <div className="flex-1">
                  <div className="text-sm">{n.title}</div>
                  <div className="text-sm font-normal text-slate-600">{n.body}</div>
                  <div className="text-xs font-normal text-slate-400">{fmtDateTime(n.createdAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
