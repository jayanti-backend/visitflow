import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuditLog, Page, Position, RoleWithPermissions, SystemSettings, User } from '@visitflow/contracts';
import { ROLES } from '@visitflow/domain';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../lib/app';
import { fmtDateTime } from '../lib/format';
import { Badge, Button, Card, ErrorText, Field, Input, Loading, PageHeader, Stat, Table, Td } from '../ui';

type Room = { id: string; name: string; floor: string | null; isActive: boolean; locationId: string };
type RoleCode = (typeof ROLES)[number];

interface AdminDash {
  users: { active: number; disabled: number; byRole: Record<string, number> };
  visits: { today: number; last30Days: number; insideNow: number };
  interviews: { today: number; last30Days: number };
  notifications: { failed24h: number; pending: number; sent24h: number };
  rooms: number;
  recentAudit: Array<{ action: string; actorName: string | null; at: string }>;
}

export function AdminDashboardPage() {
  const d = useQuery({ queryKey: ['dashboard', 'admin'], queryFn: () => api.get<AdminDash>('/dashboards/admin') });
  if (!d.data) return <Loading />;
  const x = d.data;
  return (
    <>
      <PageHeader title="Admin overview" />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Active users" value={x.users.active} hint={Object.entries(x.users.byRole).map(([k, v]) => `${k} ${v}`).join(' · ')} />
        <Stat label="Visits today" value={x.visits.today} hint={`${x.visits.last30Days} in 30 days`} />
        <Stat label="Inside now" value={x.visits.insideNow} />
        <Stat label="Interviews today" value={x.interviews.today} hint={`${x.interviews.last30Days} in 30 days`} />
        <Stat label="Rooms" value={x.rooms} />
        <Stat label="Notifications sent (24h)" value={x.notifications.sent24h} />
        <Stat label="Pending" value={x.notifications.pending} />
        <Stat label="Failed (24h)" value={x.notifications.failed24h} tone={x.notifications.failed24h ? 'red' : 'default'} />
      </div>
      <Card title="Recent activity">
        <Table head={['When', 'Who', 'Action']}>
          {x.recentAudit.map((a, i) => (
            <tr key={i}>
              <Td>{fmtDateTime(a.at)}</Td>
              <Td>{a.actorName ?? 'System'}</Td>
              <Td>{a.action}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

export function UsersPage() {
  const { me } = useApp();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['users'], queryFn: () => api.get<Page<User>>('/users', { limit: 100 }) });
  const [f, setF] = useState({ name: '', email: '', roles: [] as RoleCode[] });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const create = useMutation({
    mutationFn: () => api.post('/users', f),
    onSuccess: () => {
      setF({ name: '', email: '', roles: [] });
      void refresh();
    },
  });
  const setRoles = useMutation({ mutationFn: ({ id, roles }: { id: string; roles: RoleCode[] }) => api.put(`/users/${id}/roles`, { roles }), onSuccess: refresh });
  const setStatus = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api.put(`/users/${id}/status`, { status }), onSuccess: refresh });
  const err = create.error ?? setRoles.error ?? setStatus.error;

  return (
    <>
      <PageHeader title="Users" subtitle="People must be added here before they can sign in with SSO." />
      <Card title="Add user" className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Company email">{(id) => <Input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
          <div className="flex gap-3 pb-2 text-sm">
            {ROLES.map((r) => (
              <label key={r} className="flex items-center gap-1">
                <input type="checkbox" checked={f.roles.includes(r)} onChange={(e) => setF({ ...f, roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r) })} />
                {r}
              </label>
            ))}
          </div>
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!f.name || !f.email || !f.roles.length}>
            Add
          </Button>
        </div>
      </Card>
      <ErrorText>{err ? errorMessage(err) : null}</ErrorText>
      <Card>
        {!list.data ? (
          <Loading />
        ) : (
          <Table head={['Name', 'Email', 'Roles', 'Status', 'Last login', '']}>
            {list.data.items.map((u) => (
              <tr key={u.id}>
                <Td className="font-medium">{u.name}</Td>
                <Td>{u.email}</Td>
                <Td>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {ROLES.map((r) => (
                      <label key={r} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={u.roles.includes(r)}
                          onChange={(e) => setRoles.mutate({ id: u.id, roles: e.target.checked ? [...u.roles, r] : u.roles.filter((x) => x !== r) })}
                        />
                        {r}
                      </label>
                    ))}
                  </div>
                </Td>
                <Td>
                  <Badge tone={u.status === 'ACTIVE' ? 'green' : 'slate'}>{u.status}</Badge>
                </Td>
                <Td>{fmtDateTime(u.lastLoginAt)}</Td>
                <Td>
                  {u.id !== me.id && (
                    <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: u.id, status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })}>
                      {u.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

export function RolesPage() {
  const qc = useQueryClient();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<RoleWithPermissions[]>('/roles') });
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<Array<{ code: string; description: string }>>('/permissions') });
  const save = useMutation({
    mutationFn: ({ id, permissions }: { id: string; permissions: string[] }) => api.put(`/roles/${id}/permissions`, { permissions }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['roles'] }),
  });
  if (!roles.data || !perms.data) return <Loading />;
  return (
    <>
      <PageHeader title="Roles & permissions" />
      <ErrorText>{save.error ? errorMessage(save.error) : null}</ErrorText>
      <Card>
        <Table head={['Permission', ...roles.data.map((r) => r.code)]}>
          {perms.data.map((p) => (
            <tr key={p.code}>
              <Td>
                <div className="font-mono text-xs">{p.code}</div>
                <div className="text-xs text-slate-500">{p.description}</div>
              </Td>
              {roles.data.map((r) => (
                <Td key={r.id} className="text-center">
                  <input
                    type="checkbox"
                    checked={r.permissions.includes(p.code)}
                    onChange={(e) => save.mutate({ id: r.id, permissions: e.target.checked ? [...r.permissions, p.code] : r.permissions.filter((x) => x !== p.code) })}
                  />
                </Td>
              ))}
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

export function OrgPage() {
  const { location } = useApp();
  const qc = useQueryClient();
  const rooms = useQuery({ queryKey: ['rooms', 'all', location.id], queryFn: () => api.get<Room[]>('/rooms', { locationId: location.id, includeInactive: true }) });
  const positions = useQuery({ queryKey: ['positions', 'all'], queryFn: () => api.get<Position[]>('/positions', { includeInactive: true }) });
  const [room, setRoom] = useState({ name: '', floor: '' });
  const [pos, setPos] = useState({ title: '', department: '' });
  const refresh = () => qc.invalidateQueries();
  const addRoom = useMutation({ mutationFn: () => api.post('/rooms', { locationId: location.id, name: room.name, floor: room.floor || null }), onSuccess: () => (setRoom({ name: '', floor: '' }), refresh()) });
  const toggleRoom = useMutation({ mutationFn: (r: Room) => api.put(`/rooms/${r.id}`, { locationId: r.locationId, name: r.name, floor: r.floor, isActive: !r.isActive }), onSuccess: refresh });
  const addPos = useMutation({ mutationFn: () => api.post('/positions', { title: pos.title, department: pos.department || null }), onSuccess: () => (setPos({ title: '', department: '' }), refresh()) });
  const err = addRoom.error ?? toggleRoom.error ?? addPos.error;
  return (
    <>
      <PageHeader title="Locations, rooms & positions" subtitle={`Location: ${location.name} (${location.timezone})`} />
      <ErrorText>{err ? errorMessage(err) : null}</ErrorText>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Interview rooms">
          <div className="mb-3 flex gap-2">
            <Input placeholder="Room name" value={room.name} onChange={(e) => setRoom({ ...room, name: e.target.value })} />
            <Input placeholder="Floor" value={room.floor} onChange={(e) => setRoom({ ...room, floor: e.target.value })} className="w-24" />
            <Button onClick={() => addRoom.mutate()} disabled={!room.name}>
              Add
            </Button>
          </div>
          <Table head={['Room', 'Floor', 'Status', '']}>
            {rooms.data?.map((r) => (
              <tr key={r.id}>
                <Td>{r.name}</Td>
                <Td>{r.floor}</Td>
                <Td>{r.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</Td>
                <Td>
                  <Button size="sm" variant="ghost" onClick={() => toggleRoom.mutate(r)}>
                    {r.isActive ? 'Deactivate' : 'Activate'}
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Positions">
          <div className="mb-3 flex gap-2">
            <Input placeholder="Title" value={pos.title} onChange={(e) => setPos({ ...pos, title: e.target.value })} />
            <Input placeholder="Department" value={pos.department} onChange={(e) => setPos({ ...pos, department: e.target.value })} />
            <Button onClick={() => addPos.mutate()} disabled={pos.title.length < 2}>
              Add
            </Button>
          </div>
          <Table head={['Title', 'Department']}>
            {positions.data?.map((p) => (
              <tr key={p.id}>
                <Td>{p.title}</Td>
                <Td>{p.department}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}

const SETTING_LABELS: Array<[keyof SystemSettings, string, string]> = [
  ['checkoutReminder2AfterMin', 'Second checkout reminder (min after last interview)', 'number'],
  ['escalateSecurityTaAfterMin', 'Escalate to Security + TA (min after last interview)', 'number'],
  ['eodTime', 'End-of-day report time (HH:mm)', 'text'],
  ['lateGraceMin', 'Mark candidate late after (min)', 'number'],
  ['photoRetentionDays', 'Delete photos after (days)', 'number'],
  ['candidatePiiRetentionDays', 'Anonymise inactive candidates after (days)', 'number'],
];

export function SettingsPage() {
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['settings'], queryFn: () => api.get<SystemSettings>('/settings') });
  const [draft, setDraft] = useState<Partial<SystemSettings>>({});
  const save = useMutation({
    mutationFn: () => api.patch('/settings', draft),
    onSuccess: () => {
      setDraft({});
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
  });
  if (!s.data) return <Loading />;
  const v = { ...s.data, ...draft };
  return (
    <>
      <PageHeader title="Settings" />
      <Card>
        <div className="grid max-w-2xl gap-4">
          {SETTING_LABELS.map(([k, label, type]) => (
            <Field key={k} label={label}>
              {(id) => (
                <Input
                  id={id}
                  type={type}
                  value={String(v[k])}
                  onChange={(e) => setDraft({ ...draft, [k]: type === 'number' ? Number(e.target.value) : e.target.value })}
                />
              )}
            </Field>
          ))}
          <Field label="EOD working days (1=Mon … 7=Sun)">
            {(id) => (
              <Input
                id={id}
                value={v.workingDays.join(',')}
                onChange={(e) => setDraft({ ...draft, workingDays: e.target.value.split(',').map((x) => Number(x.trim())).filter(Boolean) })}
              />
            )}
          </Field>
          <ErrorText>{save.error ? errorMessage(save.error) : null}</ErrorText>
          <div>
            <Button onClick={() => save.mutate()} disabled={!Object.keys(draft).length} loading={save.isPending}>
              Save settings
            </Button>
          </div>
        </div>
      </Card>
    </>
  );
}

export function AuditPage() {
  const [action, setAction] = useState('');
  const list = useQuery({ queryKey: ['audit', action], queryFn: () => api.get<Page<AuditLog>>('/audit-logs', { limit: 100, action: action || undefined }) });
  return (
    <>
      <PageHeader title="Audit log" actions={<Input placeholder="Filter by action, e.g. visit.check_out" value={action} onChange={(e) => setAction(e.target.value)} className="w-72" />} />
      <Card>
        {!list.data ? (
          <Loading />
        ) : (
          <Table head={['When', 'Who', 'Action', 'Entity', 'Details']}>
            {list.data.items.map((a) => (
              <tr key={a.id}>
                <Td className="whitespace-nowrap">{fmtDateTime(a.at)}</Td>
                <Td>{a.actorName ?? 'System'}</Td>
                <Td className="font-mono text-xs">{a.action}</Td>
                <Td className="text-xs">{a.entityType}</Td>
                <Td className="max-w-md truncate font-mono text-xs" >{a.after ? JSON.stringify(a.after) : ''}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}


