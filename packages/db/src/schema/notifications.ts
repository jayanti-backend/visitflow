import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { id, tstz } from './_common.js';
import { users } from './iam.js';

export const notificationChannel = pgEnum('notification_channel', ['IN_APP', 'EMAIL', 'SMS']);
export const notificationStatus = pgEnum('notification_status', ['PENDING', 'SENT', 'FAILED', 'SKIPPED']);

/**
 * One row per (recipient, channel) message. `dedupe_key` makes every trigger at-most-once,
 * so the minute scanner and retries can run repeatedly without duplicate messages.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    dedupeKey: text().notNull().unique(),
    type: text().notNull(),
    channel: notificationChannel().notNull(),
    recipientUserId: uuid().references(() => users.id),
    /** Email address or phone for non-user recipients (candidates). */
    recipientContact: text(),
    title: text().notNull(),
    body: text().notNull(),
    payload: jsonb().notNull().default({}),
    status: notificationStatus().notNull().default('PENDING'),
    attempts: integer().notNull().default(0),
    lastError: text(),
    sentAt: tstz(),
    readAt: tstz(),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    index('notifications_inbox_idx').on(t.recipientUserId, t.createdAt).where(sql`channel = 'IN_APP'`),
    index().on(t.status, t.createdAt),
  ],
);
