import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { INTERVIEW_MODES, INTERVIEW_STATUSES } from '@visitflow/domain';
import { id, timestamps, tstz, version } from './_common.js';
import { users } from './iam.js';
import { locations, positions, rooms } from './org.js';

export const candidates = pgTable(
  'candidates',
  {
    id: id(),
    fullName: text().notNull(),
    email: text(),
    /** E.164, e.g. +919876543210 */
    phone: text(),
    currentCompany: text(),
    experienceYears: integer(),
    source: text(),
    notes: text(),
    createdBy: uuid().references(() => users.id),
    /** Set when merged into another record or anonymised by retention. */
    mergedIntoId: uuid(),
    anonymizedAt: tstz(),
    deletedAt: tstz(),
    version: version(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('candidates_phone_active_uq').on(t.phone).where(sql`deleted_at IS NULL AND phone IS NOT NULL`),
    index('candidates_email_lower_idx').on(sql`lower(${t.email})`),
    index('candidates_name_trgm_idx').using('gin', sql`${t.fullName} gin_trgm_ops`),
  ],
);

export const interviewStatus = pgEnum('interview_status', INTERVIEW_STATUSES);
export const interviewMode = pgEnum('interview_mode', INTERVIEW_MODES);

export const interviews = pgTable(
  'interviews',
  {
    id: id(),
    candidateId: uuid()
      .notNull()
      .references(() => candidates.id),
    positionId: uuid().references(() => positions.id),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    /** Null for virtual interviews. */
    roomId: uuid().references(() => rooms.id),
    roundNo: integer().notNull().default(1),
    roundType: text().notNull().default('Technical'),
    mode: interviewMode().notNull().default('IN_PERSON'),
    topics: text().array().notNull().default(sql`'{}'::text[]`),
    meetingLink: text(),
    notes: text(),
    scheduledStart: tstz().notNull(),
    scheduledEnd: tstz().notNull(),
    status: interviewStatus().notNull().default('SCHEDULED'),
    actualStart: tstz(),
    actualEnd: tstz(),
    cancelReason: text(),
    /** TA who owns this interview (receives arrival/escalation notifications). */
    ownerId: uuid().references(() => users.id),
    createdBy: uuid().references(() => users.id),
    version: version(),
    ...timestamps,
  },
  (t) => [
    index().on(t.scheduledStart),
    index().on(t.candidateId),
    index().on(t.locationId, t.scheduledStart),
    // Room double-booking guard lives in a custom migration (EXCLUDE USING gist).
  ],
);

export const interviewPanelists = pgTable(
  'interview_panelists',
  {
    interviewId: uuid()
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    isLead: boolean().notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.interviewId, t.userId] }), index().on(t.userId)],
);

export const interviewHistory = pgTable(
  'interview_history',
  {
    id: id(),
    interviewId: uuid()
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    changeType: text().notNull(),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    actorId: uuid().references(() => users.id),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [index().on(t.interviewId, t.at)],
);
