import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { id, tstz } from './_common.js';

/**
 * Append-only audit trail. Never updated or deleted by the app
 * (enforced by a trigger in the initial migration).
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    at: tstz().notNull().defaultNow(),
    actorUserId: uuid(),
    /** e.g. user.create, role.permissions.update, candidate.photo.view */
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    before: jsonb(),
    after: jsonb(),
    ip: text(),
    userAgent: text(),
    requestId: text(),
  },
  (t) => [index().on(t.entityType, t.entityId), index().on(t.actorUserId, t.at), index().on(t.at)],
);

/**
 * Transactional outbox: a domain row and its event are written in one transaction;
 * the worker relays unprocessed rows to the job queue.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    aggregateType: text().notNull(),
    aggregateId: text().notNull(),
    type: text().notNull(),
    payload: jsonb().notNull(),
    createdAt: tstz().notNull().defaultNow(),
    processedAt: tstz(),
    attempts: integer().notNull().default(0),
    lastError: text(),
  },
  (t) => [index('outbox_unprocessed_idx').on(t.createdAt).where(sql`processed_at IS NULL`)],
);
