# VisitFlow — Interview & Candidate Visit Management

Tracks interview candidates from entry to exit: scheduling (TA), check-in/out with photo (Security),
interviewer schedules, notifications, and end-of-day presence verification. Candidates are **never**
checked out automatically.

> Status: **M0 (foundations) in progress.** Not deployed yet.

## Stack

pnpm + Turborepo monorepo · TypeScript · NestJS 12 (API + worker entrypoints) · PostgreSQL + Drizzle ·
Redis (sessions, BullMQ from M4) · React + Vite (web, in progress) · Zod contracts shared by API and web.

```
apps/api            NestJS modular monolith (src/main.ts = HTTP, src/main.worker.ts = jobs)
packages/domain     Pure business rules: state machines, permission matrix, derived candidate activity, settings
packages/contracts  Zod request/response schemas shared by API and web
packages/db         Drizzle schema, migrations, reference-data seed
```

## Local setup

Requirements: Node ≥ 22.12, pnpm 12, PostgreSQL 16+, Redis 7+.

```bash
pnpm install
cp .env.example .env            # set SESSION_SECRET (openssl rand -base64 48)
createdb visitflow              # or use the DATABASE_URL in .env
pnpm db:migrate && pnpm db:seed # seeds roles/permissions + dev users (*@dev.local)
pnpm build
pnpm --filter @visitflow/api dev
curl localhost:3000/readyz
```

Dev login (non-production only): `POST /api/v1/auth/dev-login {"email":"admin@dev.local"}`.
Production login is OIDC SSO only; users must be created by an admin first.

## Tests

```bash
pnpm test        # unit tests (domain rules)
```

## Milestones

M0 Foundations → M1 Master data → M2 Scheduling → M3 Check-in/out → M4 Notifications →
M5 EOD → M6 Dashboards → M7 Hardening & go-live.
