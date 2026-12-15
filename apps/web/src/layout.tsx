import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import type { Me } from '@visitflow/contracts';
import type { Permission } from '@visitflow/domain';
import clsx from 'clsx';
import { type ReactNode, useEffect, useState } from 'react';
import { ApiRequestError, api } from './lib/api';
import { AppProvider, useApp } from './lib/app';
import { Loading, Select } from './ui';

export function RequireAuth({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/auth/me'), retry: false, refetchInterval: false });
  const unauthenticated = me.error instanceof ApiRequestError && me.error.status === 401;

  useEffect(() => {
    const h = () => void qc.invalidateQueries({ queryKey: ['me'] });
    window.addEventListener('vf:unauthenticated', h);
    return () => window.removeEventListener('vf:unauthenticated', h);
  }, [qc]);

  // Full-page redirect (once) to the login page; keeps the current path to come back after sign-in.
  useEffect(() => {
    if (!unauthenticated) return;
    const back = window.location.pathname + window.location.search;
    window.location.replace(`/login?returnTo=${encodeURIComponent(back)}`);
  }, [unauthenticated]);

  if (me.isLoading || unauthenticated) return <Loading />;
  if (!me.data) return <div className="p-10 text-center text-red-600">Could not reach the server. Retrying…</div>;
  return <AppProvider me={me.data}>{children}</AppProvider>;
}

interface NavItem {
  to: string;
  label: string;
  any: Permission[];
}

const NAV: Array<{ section: string; items: NavItem[] }> = [
  {
    section: 'Security desk',
    items: [
      { to: '/security', label: 'Live board', any: ['dashboard:security'] },
      { to: '/security/eod', label: 'End of day', any: ['eod:read'] },
    ],
  },
  { section: 'Interviews', items: [{ to: '/interviewer', label: 'My day', any: ['dashboard:interviewer'] }] },
  {
    section: 'Talent acquisition',
    items: [
      { to: '/ta', label: 'Dashboard', any: ['dashboard:ta'] },
      { to: '/schedule', label: 'Schedule', any: ['interview:schedule', 'interview:read'] },
      { to: '/candidates', label: 'Candidates', any: ['candidate:read'] },
      { to: '/reports', label: 'Reports', any: ['report:read'] },
    ],
  },
  {
    section: 'Administration',
    items: [
      { to: '/admin', label: 'Overview', any: ['dashboard:admin'] },
      { to: '/admin/users', label: 'Users', any: ['user:manage'] },
      { to: '/admin/roles', label: 'Roles & permissions', any: ['role:manage'] },
      { to: '/admin/org', label: 'Locations & rooms', any: ['org:manage'] },
      { to: '/admin/settings', label: 'Settings', any: ['settings:manage'] },
      { to: '/admin/audit', label: 'Audit log', any: ['audit:read'] },
    ],
  },
];

export function Layout({ children }: { children: ReactNode }) {
  const { me, canAny, locations, location, setLocationId } = useApp();
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const inbox = useQuery({ queryKey: ['inbox', 'count'], queryFn: () => api.get<{ unread: number }>('/me/notifications', { limit: 1 }) });
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSettled: () => {
      qc.clear();
      window.location.href = '/login';
    },
  });

  useEffect(() => setOpen(false), [path]);

  const nav = NAV.map((s) => ({ ...s, items: s.items.filter((i) => canAny(...i.any)) })).filter((s) => s.items.length);

  return (
    <div className="min-h-screen lg:pl-60">
      <aside className={clsx('fixed inset-y-0 left-0 z-40 w-60 border-r border-slate-200 bg-white transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-14 items-center gap-2 border-b border-slate-100 px-4">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">VF</div>
          <div className="font-semibold">VisitFlow</div>
        </div>
        <nav className="space-y-5 overflow-y-auto p-3">
          {nav.map((s) => (
            <div key={s.section}>
              <div className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{s.section}</div>
              {s.items.map((i) => (
                <Link
                  key={i.to}
                  to={i.to as "/"}
                  className={clsx('block rounded-lg px-2.5 py-1.5 text-sm', path === i.to ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-700 hover:bg-slate-100')}
                >
                  {i.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)} />}

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur">
        <button className="rounded p-1.5 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
          ☰
        </button>
        {locations.length > 1 ? (
          <Select className="w-auto" value={location.id} onChange={(e) => setLocationId(e.target.value)} aria-label="Location">
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        ) : (
          <span className="text-sm text-slate-600">{location.name}</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Link to={"/notifications" as "/"} className="relative rounded-lg px-2.5 py-1.5 text-sm text-slate-700 hover:bg-slate-100">
            🔔
            {!!inbox.data?.unread && (
              <span className="absolute -top-0.5 -right-0.5 rounded-full bg-red-600 px-1.5 text-[10px] font-semibold text-white">{inbox.data.unread > 99 ? '99+' : inbox.data.unread}</span>
            )}
          </Link>
          <div className="hidden text-right sm:block">
            <div className="text-sm font-medium">{me.name}</div>
            <div className="text-xs text-slate-500">{me.roles.map((r) => r.charAt(0) + r.slice(1).toLowerCase()).join(' · ')}</div>
          </div>
          <button className="rounded-lg px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-100" onClick={() => logout.mutate()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-4 sm:p-6">{children}</main>
    </div>
  );
}
