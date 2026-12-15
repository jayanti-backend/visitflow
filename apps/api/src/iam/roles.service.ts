import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { RoleWithPermissions } from '@visitflow/contracts';
import { type Database, permissions, rolePermissions, roles } from '@visitflow/db';
import type { Permission } from '@visitflow/domain';
import { asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { AppError, NotFound } from '../common/errors.js';
import { DB } from '../infra/infra.module.js';

/** Permissions the ADMIN role must always keep, otherwise nobody could repair the configuration. */
const ADMIN_LOCKED: readonly Permission[] = ['user:manage', 'role:manage', 'user:read'];

@Injectable()
export class RolesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<RoleWithPermissions[]> {
    const rows = await this.db
      .select({ role: roles, permission: rolePermissions.permissionCode })
      .from(roles)
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .orderBy(asc(roles.code), asc(rolePermissions.permissionCode));
    const byId = new Map<string, RoleWithPermissions>();
    for (const { role, permission } of rows) {
      const r = byId.get(role.id) ?? { id: role.id, code: role.code, name: role.name, isSystem: role.isSystem, permissions: [] };
      if (permission) r.permissions.push(permission);
      byId.set(role.id, r);
    }
    return [...byId.values()];
  }

  listPermissions() {
    return this.db.select().from(permissions).orderBy(asc(permissions.code));
  }

  async setPermissions(roleId: string, next: Permission[]): Promise<RoleWithPermissions> {
    return this.db.transaction(async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, roleId)).for('update');
      if (!role) throw NotFound('Role');
      const unique = [...new Set(next)].sort();
      if (role.code === 'ADMIN') {
        const missing = ADMIN_LOCKED.filter((p) => !unique.includes(p));
        if (missing.length) {
          throw new AppError(HttpStatus.CONFLICT, 'ADMIN_LOCKOUT', 'The Admin role must keep user and role management permissions', { missing });
        }
      }
      const before = (await tx.select().from(rolePermissions).where(eq(rolePermissions.roleId, roleId))).map((r) => r.permissionCode).sort();
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      if (unique.length) await tx.insert(rolePermissions).values(unique.map((permissionCode) => ({ roleId, permissionCode })));
      await this.audit.record(tx, { action: 'role.permissions.update', entityType: 'role', entityId: roleId, before: { permissions: before }, after: { permissions: unique } });
      return { id: role.id, code: role.code, name: role.name, isSystem: role.isSystem, permissions: unique };
    });
  }
}
