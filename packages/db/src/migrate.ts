import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './client.js';

/** Migrations folder ships with the package (packages/db/migrations). */
export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function runMigrations(url: string): Promise<void> {
  const h = createDb(url, { max: 1, applicationName: 'visitflow-migrate' });
  try {
    await migrate(h.db, { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await h.close();
  }
}
