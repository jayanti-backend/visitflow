import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLES, type Role } from '@visitflow/domain';
import type { Database } from './client.js';
import { locations, permissions, rolePermissions, roles, userRoles, users } from './schema/index.js';

const ROLE_NAMES: Record<Role, string> = {
  ADMIN: 'Administrator',
  TA: 'Talent Acquisition / HR',
  INTERVIEWER: 'Interviewer',
  SECURITY: 'Security',
};

/**
 * Idempotent reference-data sync. Safe to run on every deploy:
 * - upserts permission codes from code, deletes codes no longer defined
 * - creates system roles; seeds default mappings ONLY for roles that have none
 *   (so admin edits to mappings survive redeploys)
 * - ensures a default location exists
 */
export async function syncReferenceData(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    for (const code of ALL_PERMISSIONS) {
      await tx
        .insert(permissions)
        .values({ code, description: PERMISSIONS[code] })
        .onConflictDoUpdate({ target: permissions.code, set: { description: PERMISSIONS[code] } });
    }
    await tx.delete(permissions).where(notInArray(permissions.code, ALL_PERMISSIONS));

    for (const code of ROLES) {
      const [role] = await tx
        .insert(roles)
        .values({ code, name: ROLE_NAMES[code], isSystem: true })
        .onConflictDoUpdate({ target: roles.code, set: { name: ROLE_NAMES[code] } })
        .returning();
      const existing = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, role!.id));
      if ((existing[0]?.n ?? 0) === 0) {
        await tx
          .insert(rolePermissions)
          .values(DEFAULT_ROLE_PERMISSIONS[code].map((permissionCode) => ({ roleId: role!.id, permissionCode })));
      }
    }

    const [loc] = await tx.select().from(locations).limit(1);
    if (!loc) await tx.insert(locations).values({ name: 'Head Office', timezone: 'Asia/Kolkata' });
  });
}

/** Create (or re-activate) a user and grant roles. Used for bootstrap admin and dev fixtures. */
export async function ensureUser(
  db: Database,
  input: { email: string; name: string; roles: Role[] },
): Promise<string> {
  return db.transaction(async (tx) => {
    const email = input.email.trim().toLowerCase();
    let [u] = await tx
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    if (!u) [u] = await tx.insert(users).values({ email, name: input.name }).returning();
    const roleRows = await tx.select().from(roles).where(inArray(roles.code, input.roles));
    for (const r of roleRows) {
      await tx.insert(userRoles).values({ userId: u!.id, roleId: r.id }).onConflictDoNothing();
    }
    return u!.id;
  });
}

export async function userHasRole(db: Database, userId: string, role: Role): Promise<boolean> {
  const rows = await db
    .select()
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, userId), eq(roles.code, role)));
  return rows.length > 0;
}
