import { boolean, index, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';

export const locations = pgTable('locations', {
  id: id(),
  name: text().notNull().unique(),
  timezone: text().notNull().default('Asia/Kolkata'),
  address: text(),
  isActive: boolean().notNull().default(true),
  ...timestamps,
});

/**
 * Key/value settings. location_id NULL = global value; a non-null row overrides it for that site.
 * Keys and defaults live in @visitflow/domain (DEFAULT_SETTINGS).
 */
export const systemSettings = pgTable(
  'system_settings',
  {
    id: id(),
    key: text().notNull(),
    locationId: uuid().references(() => locations.id, { onDelete: 'cascade' }),
    value: jsonb().notNull(),
    updatedBy: uuid(),
    ...timestamps,
  },
  (t) => [unique('system_settings_key_location_uq').on(t.key, t.locationId).nullsNotDistinct(), index().on(t.key)],
);
