import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { CreateUserInput, UpdateUserInput, User, UserListQuery } from '@visitflow/contracts';
import { type Database, type DbOrTx, roles, userRoles, users } from '@visitflow/db';
import type { Role } from '@visitflow/domain';
import { and, asc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { AppError, NotFound, StaleVersion } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import { requestContext } from '../common/request-context.js';
import { DB } from '../infra/infra.module.js';

type UserRow = typeof users.$inferSelect;

const toDto = (u: UserRow, r: Role[]): User => ({
  id: u.id,
  email: u.email,
  name: u.name,
  phone: u.phone,
  status: u.status,
  roles: r,
  homeLocationId: u.homeLocationId,
  lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
  version: u.version,
  createdAt: u.createdAt.toISOString(),
});

const lockout = (message: string) => new AppError(HttpStatus.CONFLICT, 'ADMIN_LOCKOUT', message);

@Injectable()
export class UsersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async rolesOf(tx: DbOrTx, userIds: string[]): Promise<Map<string, Role[]>> {
    const out = new Map<string, Role[]>();
    if (userIds.length === 0) return out;
    const rows = await tx
      .select({ userId: userRoles.userId, code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(inArray(userRoles.userId, userIds));
    for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), r.code].sort());
    return out;
  }

  async list(q: UserListQuery) {
    const where: SQL[] = [];
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      where.push(or(ilike(users.name, like), ilike(users.email, like))!);
    }
    if (q.status) where.push(eq(users.status, q.status));
    if (q.role) {
      where.push(
        inArray(
          users.id,
          this.db
            .select({ id: userRoles.userId })
            .from(userRoles)
            .innerJoin(roles, eq(roles.id, userRoles.roleId))
            .where(eq(roles.code, q.role)),
        ),
      );
    }
    const cursor = decodeCursor<[string, string]>(q.cursor, 2);
    if (cursor) where.push(sql`(lower(${users.name}), ${users.id}) > (${cursor[0]}, ${cursor[1]}::uuid)`);

    const rows = await this.db
      .select()
      .from(users)
      .where(and(...where))
      .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
      .limit(q.limit + 1);
    const roleMap = await this.rolesOf(this.db, rows.map((r) => r.id));
    return toPage(rows, q.limit, (u) => toDto(u, roleMap.get(u.id) ?? []), (u) => [u.name.toLowerCase(), u.id]);
  }

  async get(id: string): Promise<User> {
    const [u] = await this.db.select().from(users).where(eq(users.id, id));
    if (!u) throw NotFound('User');
    return toDto(u, (await this.rolesOf(this.db, [id])).get(id) ?? []);
  }

  async create(input: CreateUserInput): Promise<User> {
    return this.db.transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({ email: input.email, name: input.name, phone: input.phone ?? null, homeLocationId: input.homeLocationId ?? null })
        .returning();
      await this.replaceRoles(tx, u!.id, input.roles);
      const dto = toDto(u!, [...input.roles].sort());
      await this.audit.record(tx, { action: 'user.create', entityType: 'user', entityId: u!.id, after: dto });
      return dto;
    });
  }

  async update(id: string, input: UpdateUserInput): Promise<User> {
    return this.db.transaction(async (tx) => {
      const before = await this.lockUser(tx, id);
      const patch: Partial<typeof users.$inferInsert> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.phone !== undefined) patch.phone = input.phone;
      if (input.homeLocationId !== undefined) patch.homeLocationId = input.homeLocationId;
      const [u] = await tx
        .update(users)
        .set({ ...patch, version: sql`${users.version} + 1` })
        .where(and(eq(users.id, id), eq(users.version, input.version)))
        .returning();
      if (!u) throw StaleVersion();
      const r = (await this.rolesOf(tx, [id])).get(id) ?? [];
      await this.audit.record(tx, { action: 'user.update', entityType: 'user', entityId: id, before: toDto(before, r), after: toDto(u, r) });
      return toDto(u, r);
    });
  }

  async setRoles(actorId: string, id: string, next: Role[]): Promise<User> {
    return this.db.transaction(async (tx) => {
      const u = await this.lockUser(tx, id);
      const before = (await this.rolesOf(tx, [id])).get(id) ?? [];
      const removingAdmin = before.includes('ADMIN') && !next.includes('ADMIN');
      if (removingAdmin && id === actorId) throw lockout('You cannot remove your own Admin role');
      if (removingAdmin && u.status === 'ACTIVE') await this.assertAnotherActiveAdmin(tx, id);

      await this.replaceRoles(tx, id, next);
      const after = [...new Set(next)].sort();
      await this.audit.record(tx, { action: 'user.roles.update', entityType: 'user', entityId: id, before: { roles: before }, after: { roles: after } });
      await tx.update(users).set({ version: sql`${users.version} + 1` }).where(eq(users.id, id));
      return toDto({ ...u, version: u.version + 1 }, after);
    });
  }

  async setStatus(actorId: string, id: string, status: 'ACTIVE' | 'DISABLED'): Promise<User> {
    return this.db.transaction(async (tx) => {
      const u = await this.lockUser(tx, id);
      if (u.status === status) return toDto(u, (await this.rolesOf(tx, [id])).get(id) ?? []);
      const r = (await this.rolesOf(tx, [id])).get(id) ?? [];
      if (status === 'DISABLED') {
        if (id === actorId) throw lockout('You cannot disable your own account');
        if (r.includes('ADMIN')) await this.assertAnotherActiveAdmin(tx, id);
        // M2+: block when the user still has upcoming interviews (must be reassigned first).
      }
      const [updated] = await tx
        .update(users)
        .set({ status, version: sql`${users.version} + 1` })
        .where(eq(users.id, id))
        .returning();
      await this.audit.record(tx, { action: status === 'DISABLED' ? 'user.disable' : 'user.enable', entityType: 'user', entityId: id, before: { status: u.status }, after: { status } });
      return toDto(updated!, r);
    });
  }

  private async lockUser(tx: DbOrTx, id: string): Promise<UserRow> {
    const [u] = await tx.select().from(users).where(eq(users.id, id)).for('update');
    if (!u) throw NotFound('User');
    return u;
  }

  private async replaceRoles(tx: DbOrTx, userId: string, codes: Role[]): Promise<void> {
    await tx.delete(userRoles).where(eq(userRoles.userId, userId));
    if (codes.length === 0) return;
    const roleRows = await tx.select().from(roles).where(inArray(roles.code, codes));
    const actor = requestContext.get()?.userId ?? null;
    await tx.insert(userRoles).values(roleRows.map((r) => ({ userId, roleId: r.id, grantedBy: actor })));
  }

  /** Never leave the system without an active admin. Locks admin rows to serialize concurrent demotions. */
  private async assertAnotherActiveAdmin(tx: DbOrTx, exceptUserId: string): Promise<void> {
    const others = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(roles.code, 'ADMIN'), eq(users.status, 'ACTIVE'), ne(users.id, exceptUserId)))
      .for('update', { of: users });
    if (others.length === 0) throw lockout('At least one active Admin must remain');
  }
}
