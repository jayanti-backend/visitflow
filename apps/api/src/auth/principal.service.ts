import { Inject, Injectable } from '@nestjs/common';
import { type Database, rolePermissions, roles, userRoles, users } from '@visitflow/db';
import type { Permission, Role } from '@visitflow/domain';
import { eq } from 'drizzle-orm';
import { DB } from '../infra/infra.module.js';
import type { Principal } from './principal.js';

@Injectable()
export class PrincipalService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Returns null when the user no longer exists or is disabled. */
  async load(userId: string): Promise<Principal | null> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user || user.status !== 'ACTIVE') return null;

    const rows = await this.db
      .select({ role: roles.code, permission: rolePermissions.permissionCode })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(eq(userRoles.userId, userId));

    const roleSet = new Set<Role>();
    const permissions = new Set<Permission>();
    for (const r of rows) {
      roleSet.add(r.role);
      if (r.permission) permissions.add(r.permission as Permission);
    }
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      roles: [...roleSet].sort(),
      permissions,
      homeLocationId: user.homeLocationId,
    };
  }
}
