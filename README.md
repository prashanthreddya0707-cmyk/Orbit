# Orbit — Backend (Phase 1)

Orbit is an AI-assisted planning, routine and wellness accountability platform
for college students. Students build their own daily plan, hold recurring
routines, and track sleep, water, exercise and steps; an AI companion ("Buddy")
offers observations and reviews but **never generates the plan**. A Telegram bot
mirrors the app for lightweight logging and reminders.

This repository currently contains **Phase 1: the complete Supabase backend** —
schema, migrations, Row Level Security, auth, storage, Edge Functions and tests.
There is no frontend yet; that is Phase 2.

---

## Stack

| Concern | Choice |
|---|---|
| Database | Supabase PostgreSQL 17 |
| Auth | Supabase Auth (email + password; TOTP MFA for admins) |
| Authorization | Row Level Security on every table |
| Server logic | Postgres functions and triggers, plus six Deno Edge Functions |
| Scheduling | `pg_cron` (+ `pg_net` for the two jobs that must leave the database) |
| Storage | One bucket, `avatars` |
| Validation | Zod, at every Edge Function boundary |
| Tests | Vitest against a real PostgreSQL cluster |

No Express server, no Prisma, no GraphQL. Ordinary CRUD goes directly from the
client to PostgREST and is protected by RLS; an Edge Function exists only where
a secret or an external call genuinely requires one.

---

## Prerequisites

- Node.js 20+ and npm
- PostgreSQL 16+ **client and server binaries** (the test harness starts its own
  throwaway cluster; on Debian/Ubuntu, `postgresql-16` provides these)
- A Supabase project, and the [Supabase CLI](https://supabase.com/docs/guides/cli)
  if you intend to deploy from a workstation

```bash
npm install
cp .env.example .env.local     # then fill in real values
```

---

## Running the test suite

The tests are the fastest way to see the backend work. They spin up a local
PostgreSQL cluster, apply **the same migration files that ship to production**,
and exercise the policies and business rules against it — so a passing run is
evidence about the real migrations, not about a hand-written copy of them.

```bash
npm test              # everything
npm run test:unit     # pure logic only, no database needed
npm run test:db       # database, RLS and business-logic suites
```

What is covered:

| Suite | Tests | Covers |
|---|---:|---|
| `tests/db/rls.test.ts` | 137 | the §5 policy matrix for every table |
| `tests/db/business-logic.test.ts` | 50 | wellness scoring, routines, streaks, risk rules, escalation |
| `tests/db/failure-cases.test.ts` | 32 | constraints, upserts, missing ids, deletion flow |
| `tests/db/auth.test.ts` | 22 | sign-up trigger, blocked accounts, privilege escalation, lockout |
| `tests/unit/edge-validation.test.ts` | 17 | Edge Function input validation and safe errors |
| `tests/unit/telegram-matching.test.ts` | 16 | `/done` fuzzy matching and command parsing |
| `tests/db/storage.test.ts` | 11 | avatar bucket path scoping |

Managing the local cluster by hand:

```bash
npm run db:local:up      # start it and apply every migration
npm run db:local:reset   # drop and rebuild
npm run db:seed          # add the development accounts and sample data
npm run db:local:down    # stop it
```

---

## Applying migrations to a Supabase project

Migrations live in `supabase/migrations/` and are applied in filename order.
They are idempotent and safe to replay.

```bash
supabase link --project-ref <your-project-ref>
supabase db push
supabase functions deploy
```

Two database settings must be set before the scheduled Edge Functions
(`push-telegram-brief`, `purge-deleted-accounts`) will be scheduled. Until they
are, migration 1900 skips those two jobs and says so in a notice:

```sql
alter database postgres set app.settings.functions_url = 'https://<ref>.supabase.co/functions/v1';
alter database postgres set app.settings.cron_secret   = '<ORBIT_CRON_SECRET>';
```

### Seeding

```bash
# Reference data only (slash commands + published legal documents):
psql "$DATABASE_URL" -f supabase/seed.sql

# Reference data plus the development accounts and sample rows:
psql "$DATABASE_URL" -v seed_dev=1 -v dev_password="a-strong-dev-password" -f supabase/seed.sql
```

The dev-account block is never run unless `seed_dev=1` is passed, and no
password is written into the file.

---

## Edge Functions

Six, and deliberately no more. Everything else is direct table access protected
by RLS.

| Function | Caller & auth | Needs configured |
|---|---|---|
| `generate-ai-review` | student or admin session (JWT) | `ORBIT_ENCRYPTION_KEY`, `AI_PROVIDER_*` |
| `ai-buddy-chat` | student session (JWT) | `ORBIT_ENCRYPTION_KEY`, `AI_PROVIDER_*` |
| `telegram-webhook` | Telegram, via `X-Telegram-Bot-Api-Secret-Token` | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` |
| `send-parent-alert` | scheduler (`x-orbit-cron-secret`) or admin JWT | `ORBIT_CRON_SECRET`, `SMS_PROVIDER_*` |
| `push-telegram-brief` | scheduler (`x-orbit-cron-secret`) | `ORBIT_CRON_SECRET`, `TELEGRAM_BOT_TOKEN` |
| `purge-deleted-accounts` | scheduler (`x-orbit-cron-secret`) | `ORBIT_CRON_SECRET` |

All six read `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, which Supabase
injects automatically. Set the rest with:

```bash
supabase secrets set ORBIT_ENCRYPTION_KEY=... TELEGRAM_BOT_TOKEN=... # etc.
```

The AI layer talks plain HTTP to any OpenAI-compatible `/chat/completions`
endpoint, so changing provider is a change to `AI_PROVIDER_BASE_URL` and
`AI_PROVIDER_MODEL`, not to the code. No vendor SDK is imported anywhere.

---

## Scheduled jobs

| Job | Schedule (UTC) | Does |
|---|---|---|
| `orbit_generate_routine_instances` | `1 0 * * *` | creates today's routine instances and tasks |
| `orbit_sweep_missed` | `5 0 * * *` | marks yesterday's stragglers missed, resets streaks, notifies |
| `orbit_goal_deadlines` | `0 2 * * *` | notifies about goals due within two days |
| `orbit_purge_deleted_accounts` | `0 3 * * *` | hard-deletes accounts 30 days past their deletion request |
| `orbit_push_telegram_brief` | `0 6 * * *` | pushes the Morning Brief to connected Telegram accounts |
| `orbit_wellness_gaps` | `0 13 * * *` | midday nudge for a wellness metric that is behind |
| `orbit_parent_alert_scan` | `*/15 * * * *` | escalation sweep (frequent, because a grace period can be 30 minutes) |

---

## Security model in one page

- **RLS is on for every table.** A table added later without a policy is closed,
  not open.
- **Owner-scoped data is owner-only.** Tasks, routines, wellness logs and AI
  conversations are readable by their owner and by nobody else — *including
  admins*. Admin dashboards read aggregates, never rows.
- **Admin access requires two factors.** `is_admin_session()` demands the JWT's
  `aal` claim be `aal2`, so admin-only data stays unreadable until the TOTP
  challenge has actually been completed. Phase 2 must call
  `supabase.auth.mfa.challengeAndVerify()` after `signInWithPassword` or every
  admin screen will return empty.
- **Blocked accounts cannot write**, enforced in the write policies themselves,
  so revoking access does not depend on the client cooperating.
- **Privileged columns are trigger-guarded.** A student cannot set their own
  `role` or `is_blocked` even though they may update their own profile row.
- **Provider secrets are unreadable.** `admin_api_keys` has no grant for any
  client role; admins see a redacted view with no `encrypted_key` column, and
  only Edge Functions decrypt.
- **Functions are granted deliberately.** PostgreSQL's default
  `EXECUTE TO PUBLIC` is revoked across the schema; two functions are reachable
  anonymously (the login lockout gate) and the platform-wide sweeps are
  reachable only by `service_role`.

---

## Repository layout

```
supabase/
  migrations/      24 migrations, applied in filename order
  functions/       6 Edge Functions + _shared/
  seed.sql         reference data, plus optional dev accounts
  config.toml      CLI configuration
scripts/
  local-db.sh      throwaway PostgreSQL cluster for the tests
  supabase-shim.sql  local stand-in for the auth/storage schemas
tests/             Vitest suites (see the table above)
docs/
  PHASE1_HANDOFF.md  full Phase 1 report and Phase 2 starting point
```

---

## Next: Phase 2

`docs/PHASE1_HANDOFF.md` is written for a fresh session with no memory of this
one. It covers what exists, what was verified, the decisions taken where the
design handoff was silent, and what a frontend needs to know to build against
this backend as-is.
