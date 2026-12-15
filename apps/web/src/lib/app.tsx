import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Location, Me } from '@visitflow/contracts';
import type { Permission } from '@visitflow/domain';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { api } from './api';

interface AppCtx {
  me: Me;
  can: (...p: Permission[]) => boolean;
  canAny: (...p: Permission[]) => boolean;
  locations: Location[];
  location: Location;
  setLocationId: (id: string) => void;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

export function AppProvider({ me, children }: { me: Me; children: ReactNode }) {
  const locs = useQuery({ queryKey: ['locations'], queryFn: () => api.get<Location[]>('/locations') });
  const [locationId, setLocationId] = useState<string | null>(() => localStorage.getItem('vf.location'));
  const qc = useQueryClient();

  const locations = locs.data ?? [];
  const location = locations.find((l) => l.id === locationId) ?? locations.find((l) => l.id === me.homeLocationId) ?? locations[0];

  // Live updates: the server pushes "something changed" events; we refetch the affected queries.
  useEffect(() => {
    if (!location) return;
    const socket = io({ path: '/api/v1/socket', withCredentials: true, auth: { locationId: location.id } });
    socket.on('event', (e: { type: string }) => {
      if (e.type === 'board.changed' || e.type === 'interviews.changed') {
        void qc.invalidateQueries({ queryKey: ['board'] });
        void qc.invalidateQueries({ queryKey: ['interviews'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
      }
      if (e.type === 'eod.changed') void qc.invalidateQueries({ queryKey: ['eod'] });
      if (e.type === 'notification.new') void qc.invalidateQueries({ queryKey: ['inbox'] });
    });
    return () => {
      socket.disconnect();
    };
  }, [location?.id, qc]);

  const value = useMemo<AppCtx | null>(() => {
    if (!location) return null;
    const perms = new Set(me.permissions);
    return {
      me,
      can: (...p) => p.every((x) => perms.has(x)),
      canAny: (...p) => p.some((x) => perms.has(x)),
      locations,
      location,
      setLocationId: (id) => {
        localStorage.setItem('vf.location', id);
        setLocationId(id);
      },
    };
  }, [me, location, locations]);

  if (locs.isLoading) return null;
  if (!value) return <div className="p-10 text-center text-slate-600">No active location configured. Ask an administrator to add one.</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Default landing page per role. */
export function homeFor(me: Me): string {
  const p = new Set(me.permissions);
  if (p.has('dashboard:security')) return '/security';
  if (p.has('dashboard:ta')) return '/ta';
  if (p.has('dashboard:interviewer')) return '/interviewer';
  if (p.has('dashboard:admin')) return '/admin';
  return '/notifications';
}
