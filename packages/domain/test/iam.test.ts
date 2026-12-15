import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, ROLES, permissionsFor } from '../src/index.js';

describe('permission matrix', () => {
  it('only references known permissions', () => {
    for (const role of ROLES) for (const p of DEFAULT_ROLE_PERMISSIONS[role]) expect(ALL_PERMISSIONS).toContain(p);
  });

  it('multi-role user gets the union', () => {
    const p = permissionsFor(['TA', 'INTERVIEWER']);
    expect(p.has('interview:schedule')).toBe(true);
    expect(p.has('interview:progress_own')).toBe(true);
  });

  it('only security can check in/out', () => {
    for (const role of ROLES) {
      const p = permissionsFor([role]);
      expect(p.has('visit:checkin')).toBe(role === 'SECURITY');
      expect(p.has('visit:checkout')).toBe(role === 'SECURITY');
    }
  });

  it('interviewer cannot see all candidates or schedule', () => {
    const p = permissionsFor(['INTERVIEWER']);
    expect(p.has('candidate:read')).toBe(false);
    expect(p.has('interview:schedule')).toBe(false);
  });

  it('only admin manages users, roles and settings', () => {
    for (const role of ROLES) {
      const p = permissionsFor([role]);
      for (const code of ['user:manage', 'role:manage', 'settings:manage'] as const) expect(p.has(code)).toBe(role === 'ADMIN');
    }
  });
});
