import { Inject, Injectable } from '@nestjs/common';
import { type Database, type DbOrTx, auditLogs, users } from '@visitflow/db';
import type { AuditLogQuery } from '@visitflow/contracts';
import { and, desc, eq, gte, lt, lte, type SQL } from 'drizzle-orm';
import { decodeCursor, toPage } from '../common/pagination.js';
import { requestContext } from '../common/request-context.js';
import { DB } from '../infra/infra.module.js';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  /** Defaults to the current request's user. */
  actorUserId?: string | null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Write an audit row. Pass the transaction handle of the business change so the
   * audit row commits (or rolls back) atomically with it.
   */
  async record(tx: DbOrTx, entry: AuditEntry): Promise<void> {
    const ctx = requestContext.get();
    await tx.insert(auditLogs).values({
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      actorUserId: entry.actorUserId !== undefined ? entry.actorUserId : (ctx?.userId ?? null),
      ip: ctx?.ip ?? null,
      userAgent: ctx?.userAgent ?? null,
      requestId: ctx?.requestId ?? null,
    });
  }

  async list(q: AuditLogQuery, restrictToActor?: string) {
    const where: SQL[] = [];
    if (q.entityType) where.push(eq(auditLogs.entityType, q.entityType));
    if (q.entityId) where.push(eq(auditLogs.entityId, q.entityId));
    if (q.action) where.push(eq(auditLogs.action, q.action));
    if (q.from) where.push(gte(auditLogs.at, new Date(q.from)));
    if (q.to) where.push(lte(auditLogs.at, new Date(q.to)));
    const actor = restrictToActor ?? q.actorUserId;
    if (actor) where.push(eq(auditLogs.actorUserId, actor));
    // ids are UUIDv7 (time-ordered): id order == insertion order
    const cursor = decodeCursor<[string]>(q.cursor, 1);
    if (cursor) where.push(lt(auditLogs.id, cursor[0]));

    const rows = await this.db
      .select({ log: auditLogs, actorName: users.name })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(and(...where))
      .orderBy(desc(auditLogs.id))
      .limit(q.limit + 1);

    return toPage(
      rows,
      q.limit,
      ({ log, actorName }) => ({
        id: log.id,
        at: log.at.toISOString(),
        actorUserId: log.actorUserId,
        actorName,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        before: log.before,
        after: log.after,
        ip: log.ip,
        requestId: log.requestId,
      }),
      ({ log }) => [log.id],
    );
  }
}
