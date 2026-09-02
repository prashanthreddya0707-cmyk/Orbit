# Orbit

Orbit is an AI-assisted planning, routine and wellness accountability platform
for college students. Students build their own daily plan, hold recurring
routines, and track sleep, water, exercise and steps; an AI companion ("Buddy")
offers observations and reviews but **never generates the plan**. A Telegram bot
mirrors the app for lightweight logging and reminders.

This repository contains the Supabase backend (Phase 1), the frontend
(Phase 2), the integration between them (Phase 3), and a final QA pass
(Phase 4). It is a working application: every screen reads and writes through
`lib/data/`, and every one of those functions calls the real Supabase API.

`docs/PHASE3_HANDOFF.md` is the current report — what was integrated, what was
verified and with what output, and what is still broken. Read it first.

---

## Stack

| Concern | Choice |
|---|---|
| Frontend | Next.js 14 (App Router), React 18, TypeScript strict |
| UI | The Orbit design system — tokens copied verbatim, components ported to TS |
| Icons | `lucide-react` 0.462.0 |
| Database | Supabase PostgreSQL 17 |
| Auth | Supabase Auth (email + password; TOTP MFA for admins) |
| Authorization | Row Level Security on every table |
| Server logic | Postgres functions and triggers, plus six Deno Edge Functions |
| Scheduling | `pg_cron` (+ `pg_net` for the two jobs that must leave the database) |
| Storage | One bucket, `avatars` |
| Validation | Zod, at every Edge Function boundary and every form |
| Tests | Vitest — database suites against a real PostgreSQL cluster, UI suites in jsdom with React Testing Library and `vitest-axe` |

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
npm test              # everything — 626 tests
npm run test:ui       # frontend only, no database needed
npm run test:db       # database, RLS and business-logic suites
npm run dev           # the app itself, on http://localhost:3000
```

What is covered:

| Suite | Tests | Covers |
|---|---:|---|
| `tests/db/rls.test.ts` | 137 | the §5 policy matrix for every table |
| `tests/ui/screens.test.tsx` | 111 | all 22 screens in all 5 states |
| `tests/ui/schemas.test.ts` | 80 | every Zod form schema |
| `tests/ui/components.test.tsx` | 70 | every core/data/app component, every state |
| `tests/db/business-logic.test.ts` | 50 | wellness scoring, routines, streaks, risk rules, escalation |
| `tests/db/failure-cases.test.ts` | 32 | constraints, upserts, missing ids, deletion flow |
| `tests/a11y/axe.test.tsx` | 23 | axe scan of all 22 screens |
| `tests/db/auth.test.ts` | 22 | sign-up trigger, blocked accounts, privilege escalation, lockout |
| `tests/ui/flows.test.tsx` | 20 | planner, focus timer, routine recovery, setup wizard, admin lockout |
| `tests/unit/edge-validation.test.ts` | 17 | Edge Function input validation and safe errors |
| `tests/unit/telegram-matching.test.ts` | 16 | `/done` fuzzy matching and command parsing |
| `tests/a11y/keyboard.test.tsx` | 14 | keyboard-only modal interaction |
| `tests/ui/responsive.test.tsx` | 12 | both layouts and design-token discipline |
| `tests/ui/routing.test.tsx` | 11 | protected routes and redirects |
| `tests/db/storage.test.ts` | 11 | avatar bucket path scoping |

### Seeing the UI states

Every screen supports the five states from the design handoff. Append
`?state=loading`, `empty`, `error` or `success` to any URL, or use the floating
switcher in the bottom-right corner. The forced state drives the fixture data
layer itself, so `loading` really does leave promises unsettled and `error`
really does reject.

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

Five, and deliberately no more. Everything else is direct table access
protected by RLS. Parent Accountability escalation delivers entirely in-app —
see `process_parent_alerts()` — so there is no Edge Function or SMS provider
in that path.

| Function | Caller & auth | Needs configured |
|---|---|---|
| `generate-ai-review` | student or admin session (JWT) | `ORBIT_ENCRYPTION_KEY`, `AI_PROVIDER_*` |
| `ai-buddy-chat` | student session (JWT) | `ORBIT_ENCRYPTION_KEY`, `AI_PROVIDER_*` |
| `telegram-webhook` | Telegram, via `X-Telegram-Bot-Api-Secret-Token` | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` |
| `push-telegram-brief` | scheduler (`x-orbit-cron-secret`) | `ORBIT_CRON_SECRET`, `TELEGRAM_BOT_TOKEN` |
| `purge-deleted-accounts` | scheduler (`x-orbit-cron-secret`) | `ORBIT_CRON_SECRET` |

All five read `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, which Supabase
injects automatically. Set the rest with:

```bash
supabase secrets set ORBIT_ENCRYPTION_KEY=... TELEGRAM_BOT_TOKEN=... # etc.
```

The AI layer talks plain HTTP to any OpenAI-compatible `/chat/completions`
endpoint, so changing provider is a change to `AI_PROVIDER_BASE_URL` and
`AI_PROVIDER_MODEL`, not to the code. No vendor SDK is imported anywhere.

---

## Turning the Telegram bot on

The bot is optional — everything it does, the app already does — but nothing
about it works until all four of these are true.

1. **Create the bot.** Talk to [@BotFather](https://t.me/BotFather), create one,
   keep the token it gives you.

2. **Set the Edge Function secrets** (Supabase, not the Next.js host).
   `TELEGRAM_WEBHOOK_SECRET` is a value you invent — Telegram echoes it back on
   every call and the webhook refuses anything that does not match, which is
   what stops the endpoint being driven by anyone who finds its URL.

   ```bash
   supabase secrets set \
     TELEGRAM_BOT_TOKEN=<from BotFather> \
     TELEGRAM_WEBHOOK_SECRET=$(openssl rand -hex 32)
   ```

3. **Point Telegram at the webhook.** Telegram delivers nothing until told
   where to, and the `secret_token` here must equal `TELEGRAM_WEBHOOK_SECRET`:

   ```bash
   curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -d "url=https://<project-ref>.supabase.co/functions/v1/telegram-webhook" \
     -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
   ```

4. **Tell the app the bot's @username**, so the Telegram screen can build the
   deep link and name the right bot: set `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`
   (defaults to `OrbitBuddyBot`) wherever the Next.js app is hosted.

### How a student connects

Pairing is deliberately split across both sides, because `telegram_user_id` is
a value a browser could invent and only Telegram can vouch for:

1. The app's Telegram screen calls `issue_telegram_pairing_code()` and shows an
   8-character code, good for 15 minutes and one use.
2. The student sends it to the bot — `/start ABCD2345`, or by tapping the
   `t.me/<bot>?start=ABCD2345` deep link, which fills it in for them.
3. `telegram-webhook` calls `redeem_telegram_pairing_code()`, which consumes the
   code under a row lock and writes the `telegram_links` row.
4. The screen is polling, sees the link, and flips to "Connected".

The client has no INSERT path onto `telegram_links` at all — the database
revokes it — so that server-side redemption is the only way a link is ever
created.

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
app/               25 Next.js routes (thin wrappers around the screens)
components/
  core/ data/ app/ the ported design system
  states/          loading / empty / error / success, with the handoff's copy
  screens/         13 user + 9 admin screens
lib/
  data/            the data layer Phase 3 swaps — one module per domain
  schemas/         every Zod form schema
  state/           session, toast, screen-state, data hook
  types/           database.ts, GENERATED from the migrations
styles/            globals.css + tokens/ copied verbatim from the design system
public/            fonts and the design system's PNG assets
supabase/
  migrations/      24 migrations, applied in filename order
  functions/       6 Edge Functions + _shared/
  seed.sql         reference data, plus optional dev accounts
  config.toml      CLI configuration
scripts/
  generate-types.mjs  regenerates lib/types/database.ts from the migrations
  local-db.sh      throwaway PostgreSQL cluster for the Phase 1 db tests
  supabase-shim.sql  local stand-in for the auth/storage schemas
  local-stack.sh   real GoTrue + PostgREST + Postgres, for the integration suite
  local-gateway.mjs  routes /auth/v1 and /rest/v1 onto those two services
  local-functions.sh runs a deployed Edge Function source locally under Deno
  e2e-env.sh       mints the local stack's keys for the Playwright run
tests/             Vitest suites, plus tests/e2e for Playwright
docs/
  PHASE1_HANDOFF.md  the backend report
  PHASE2_HANDOFF.md  the frontend report and the Phase 3 integration map
  PHASE3_HANDOFF.md  the integration report, its defects and open issues
  PHASE4_REPORT.md   the final QA report, the security checklist and the verdict — start here
  Orbit-Phase4-Final-QA-Report.pdf   the same report, typeset for reading or sharing
```

---

## Testing

```bash
bash scripts/local-stack.sh up     # postgres + gotrue + postgrest + gateway
npx vitest run                     # 836 tests

source scripts/e2e-env.sh
npx next build && npx next start -p 3100 &
npx playwright test                # 46 tests, two breakpoints
```

The local stack runs the real Supabase server components against the project's
own migrations, so the integration suite exercises real HTTP, real JWT
verification and real RLS. It is a test harness and never touches a hosted
project. `docs/PHASE3_HANDOFF.md` §4 sets out exactly what it does and does not
cover.

---

## Next: Phase 4 — final QA

`docs/PHASE3_HANDOFF.md` §5 lists the defects found and fixed, the four that
need a backend change and were reported rather than patched, and §6 the open
issues — the largest being that nothing has yet run against the hosted project
over HTTP from an environment with egress.
