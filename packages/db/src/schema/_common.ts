import { integer, timestamp, uuid } from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

/** UUIDv7: time-ordered, index-friendly, generated app-side (Postgres 16 has no native v7). */
export const id = () =>
  uuid()
    .primaryKey()
    .$defaultFn(() => uuidv7());

export const tstz = () => timestamp({ withTimezone: true, mode: 'date' });

export const timestamps = {
  createdAt: tstz().notNull().defaultNow(),
  updatedAt: tstz()
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/** Optimistic-lock counter. Services bump it and filter on it in UPDATE ... WHERE version = $n. */
export const version = () => integer().notNull().default(1);

export { uuidv7 };
