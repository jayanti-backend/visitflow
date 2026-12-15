import { Outlet, createRootRoute, createRoute, createRouter, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { Layout, RequireAuth } from './layout';
import { homeFor, useApp } from './lib/app';
import { AdminDashboardPage, AuditPage, OrgPage, RolesPage, SettingsPage, UsersPage } from './pages/admin';
import { CandidatesPage } from './pages/candidates';
import { InterviewerPage } from './pages/interviewer';
import { LoginPage } from './pages/login';
import { NotificationsPage } from './pages/notifications';
import { EodPage, SecurityPage } from './pages/security';
import { ReportsPage, SchedulePage, TaDashboardPage } from './pages/ta';

const root = createRootRoute({ component: () => <Outlet /> });

const login = createRoute({ getParentRoute: () => root, path: '/login', component: LoginPage });

const app = createRoute({
  getParentRoute: () => root,
  id: 'app',
  component: () => (
    <RequireAuth>
      <Layout>
        <Outlet />
      </Layout>
    </RequireAuth>
  ),
});

function Home() {
  const { me } = useApp();
  const navigate = useNavigate();
  const target = homeFor(me);
  useEffect(() => {
    void navigate({ to: target as '/', replace: true });
  }, [navigate, target]);
  return null;
}

const r = (path: string, component: () => React.ReactNode) => createRoute({ getParentRoute: () => app, path, component });

const routeTree = root.addChildren([
  login,
  app.addChildren([
    r('/', Home),
    r('/security', SecurityPage),
    r('/security/eod', EodPage),
    r('/interviewer', InterviewerPage),
    r('/ta', TaDashboardPage),
    r('/schedule', SchedulePage),
    r('/candidates', CandidatesPage),
    r('/reports', ReportsPage),
    r('/admin', AdminDashboardPage),
    r('/admin/users', UsersPage),
    r('/admin/roles', RolesPage),
    r('/admin/org', OrgPage),
    r('/admin/settings', SettingsPage),
    r('/admin/audit', AuditPage),
    r('/notifications', NotificationsPage),
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
