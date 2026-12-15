import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  // Point at compiled JS so drizzle-kit does not need to resolve NodeNext `.js` imports in TS sources.
  schema: './dist/schema/index.js',
  out: './migrations',
  casing: 'snake_case',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://localhost:5432/visitflow',
  },
  strict: true,
});
