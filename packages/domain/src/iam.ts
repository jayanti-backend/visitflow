export const ROLES = ['ADMIN', 'TA', 'INTERVIEWER', 'SECURITY'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Permission codes are `resource:action`. They are defined in code (the source of truth)
 * and synced into the `permissions` table on startup/seed. Admins edit only the
 * role -> permission mapping, never the codes themselves.
 */
export const PERMISSIONS = {
  // IAM & system
  'user:read': 'View users',
  'user:manage': 'Create, edit, deactivate users and assign roles',
  'role:manage': 'Edit role permission mappings',
  'settings:read': 'View system settings',
  'settings:manage': 'Edit system settings',
  'org:manage': 'Manage locations, rooms, positions',
  'audit:read': 'View all audit logs',

  // Candidates
  'candidate:read': 'View all candidates',
  'candidate:read_assigned': 'View candidates of own interviews',
  'candidate:read_desk': 'View candidate name, phone and photo at the security desk',
  'candidate:write': 'Create and edit candidates',
  'candidate:merge': 'Merge duplicate candidates',

  // Interviews
  'interview:read': 'View all interviews',
  'interview:read_own': 'View own interviews',
  'interview:read_desk': 'View today’s interview time, room and interviewer (no topics)',
  'interview:schedule': 'Schedule, reschedule, reassign, cancel interviews',
  'interview:progress_own': 'Start and complete own interviews',
  'interview:progress_any': 'Start/complete any interview (override)',

  // Visits
  'visit:checkin': 'Check candidates in',
  'visit:checkout': 'Check candidates out',
  'visit:read': 'View all visits and live presence',
  'visit:read_own': 'View presence of own candidates',

  // EOD & reports
  'eod:read': 'View EOD reports',
  'eod:resolve': 'Resolve EOD verification items',
  'report:read': 'View and export reports',

  // Dashboards
  'dashboard:admin': 'Admin dashboard',
  'dashboard:ta': 'TA dashboard',
  'dashboard:interviewer': 'Interviewer dashboard',
  'dashboard:security': 'Security dashboard',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const DEFAULT_ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: [
    'user:read',
    'user:manage',
    'role:manage',
    'settings:read',
    'settings:manage',
    'org:manage',
    'audit:read',
    'candidate:read',
    'interview:read',
    'visit:read',
    'eod:read',
    'report:read',
    'dashboard:admin',
  ],
  TA: [
    'user:read',
    'settings:read',
    'candidate:read',
    'candidate:write',
    'candidate:merge',
    'interview:read',
    'interview:schedule',
    'interview:progress_any',
    'visit:read',
    'eod:read',
    'report:read',
    'dashboard:ta',
  ],
  INTERVIEWER: [
    'candidate:read_assigned',
    'interview:read_own',
    'interview:progress_own',
    'visit:read_own',
    'dashboard:interviewer',
  ],
  SECURITY: [
    'candidate:read_desk',
    'candidate:write',
    'interview:read_desk',
    'visit:checkin',
    'visit:checkout',
    'visit:read',
    'eod:read',
    'eod:resolve',
    'dashboard:security',
  ],
};

/** Union of permissions across all roles a user holds. */
export function permissionsFor(
  roles: readonly Role[],
  mapping: Record<Role, readonly Permission[]> = DEFAULT_ROLE_PERMISSIONS,
): Set<Permission> {
  const out = new Set<Permission>();
  for (const role of roles) for (const p of mapping[role] ?? []) out.add(p);
  return out;
}

export function hasAll(granted: ReadonlySet<Permission>, required: readonly Permission[]): boolean {
  return required.every((p) => granted.has(p));
}

export function hasAny(granted: ReadonlySet<Permission>, required: readonly Permission[]): boolean {
  return required.some((p) => granted.has(p));
}
