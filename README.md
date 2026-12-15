# VisitFlow: Interview & Candidate Visit Management

Tracks interview candidates from entry to exit. TA schedules interviews. Security checks candidates in with a photo and checks them out. Interviewers see their day and get arrival alerts. Reminders and escalations run automatically, and an end-of-day report lists anyone still inside. **Candidates are never checked out automatically.**

## What's in it

| Role | Screens |
|---|---|
| Security | Live board (Expected / Waiting / Interviewing / Awaiting checkout / Overdue), camera check-in, check-out, end-of-day verification |
| Interviewer | My day: arrival status, photo, topics, room, Start / Complete |
| TA / HR | Dashboard (KPIs, interviewer distribution), schedule/reschedule/cancel with conflict checks, candidates, CSV reports |
| Admin | Overview, users & roles, permission matrix, rooms & positions, settings (reminder timers, EOD time, retention), audit log |

Background worker:
- **Arrival notifications:** sent through a transactional outbox.
- **Interview-end notice:** to the interviewer and the candidate.
- **Second checkout reminder:** sent after the configured interval.
- **Security/TA escalation:** for candidates still inside.
- **Automatic EOD report:** generated at the configured time.
- **Retention job:** deletes old photos and anonymises old candidate data.

## Stack

pnpm + Turborepo · TypeScript · NestJS 12 (API + worker) · PostgreSQL + Drizzle · Redis (sessions, BullMQ, Socket.IO) · React 19 + Vite + TanStack Router/Query + Tailwind.

```
apps/api            NestJS modular monolith (src/main.ts = HTTP, src/main.worker.ts = jobs)
apps/web            React SPA (all roles)
packages/domain     Business rules: state machines, permissions, derived candidate activity, time zones
packages/contracts  Zod request/response schemas shared by API and web
packages/db         Drizzle schema, migrations, seed
```

## Run locally

Requires Node ≥ 22.12, pnpm, PostgreSQL 16+ and Redis 7+.

```bash
pnpm install
cp .env.example .env                 # set SESSION_SECRET (openssl rand -base64 48)
pnpm db:migrate && pnpm db:seed      # roles, permissions, default location, dev users
pnpm build

# Terminal 1: API (also serves the built web app)
cd apps/api && APP_BASE_URL=http://localhost:3000 WEB_DIST_DIR=../web/dist node --env-file=../../.env dist/main.js
# Terminal 2: worker
cd apps/api && node --env-file=../../.env dist/main.worker.js
```

Open http://localhost:3000. Sign in with the development buttons (Security, TA, Interviewer, Admin).
For hot reload, run `pnpm --filter @visitflow/web dev` and open http://localhost:5173 instead.

When no SMTP or SMS gateway is configured, emails and SMS are printed to the worker log.

## Tests

```bash
pnpm test                                                        # domain unit tests
APP_ORIGIN=http://localhost:3000 node apps/api/scripts/smoke.mjs  # end-to-end API scenario (API + worker running)
```

## Production notes

- Login is OIDC SSO only (`OIDC_*`); dev login is refused when `NODE_ENV=production`.
- Production requires S3 for photos, SMTP for email, and HTTPS (the browser camera needs a secure context).
- Indian SMS needs DLT-registered templates on the gateway.
