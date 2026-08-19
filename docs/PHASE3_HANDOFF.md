# Orbit — Phase 3 handoff

Frontend and Supabase, integrated. Every screen now reads and writes through the
real API: real Auth, real HTTP, real RLS, real Postgres. The fixture layer is
gone.

This document is written for whoever runs **Phase 4 — Final QA**. It records
what was integrated, what was actually verified and with what output, the
judgement calls behind the ambiguous parts, and — at length, because it matters
most — what this build environment could *not* verify and what is still broken.

---

## 1. What changed

### The data layer (§2)

Every function in `lib/data/*` now calls the Supabase API named in the Phase 3
integration map. Signatures, return shapes and callers are unchanged; that
constraint is what kept this an integration rather than a rewrite.

| Module | Now backed by |
|---|---|
| `auth.ts` | `signUp` / `signInWithPassword` / `mfa.enroll` / `mfa.challengeAndVerify`, plus the three `admin_login_*` RPCs |
| `tasks.ts` | `from('tasks')` CRUD; `getNextBestTask` still ranks client-side |
| `routines.ts` | `from('routines')`, `from('routine_instances')`, and `rpc('resolve_routine_instance')` as the single transition entry point |
| `wellness.ts` | `rpc('log_wellness')`, `rpc('wellness_score')`, the `wellness_scores` view, `from('wellness_goals')` |
| `profile.ts` | `from('profiles')`, `from('goals')`, `from('parent_accountability_settings')`, `storage.from('avatars')`, the two deletion RPCs |
| `notifications.ts` | `from('notifications')`, `from('parent_alerts')` (read-only) |
| `reviews.ts` | `from('ai_reviews')`, `from('ai_chat_messages')`, `functions.invoke('generate-ai-review')`, `functions.invoke('ai-buddy-chat')` |
| `telegram.ts` | `from('telegram_links')`, poll-only |
| `legal.ts` | `from('legal_documents')`, `rpc('publish_legal_document')` |
| `admin.ts` | the aggregate RPCs, the redacted `admin_api_keys_public` view, a real `postgres_changes` subscription, and the new analytics RPC |

`BUDDY_REPLIES` is deleted outright, with no fallback: an unconfigured AI
provider must look unavailable rather than answer from a script.

### Clients (§3)

`@supabase/ssr` with a browser/server split, plus `middleware.ts` refreshing the
session on every request and mirroring rotated cookies onto both the response
*and* the request being rendered — without the second write, the render after a
token rotation sees a signed-out user.

The server client uses the **anon key**. The point of a server client is cookie
access, not elevated privilege; RLS applies exactly as it does in the browser.

### State (§5)

TanStack Query replaces `use-fixture-data.ts`. `loading` is `isPending`, not
`isFetching`, so a refetch after a mutation keeps data on screen instead of
flashing a skeleton — the bug Phase 2 fixed by hand, now expressed in the
library's own vocabulary. Query keys in `lib/state/queries.ts` mirror the
data-layer modules so invalidation is targeted rather than a blanket refetch.

`networkMode` is set to `'always'`. The library default *pauses* a query it
believes is offline instead of failing it, which leaves a screen on its skeleton
with no error and nothing to click.

### Removed / gated

`store.ts`, `ids.ts`, `latency.ts`, `use-fixture-data.ts` and the fixture
credentials are deleted. The `?state=` switcher is ignored when
`NODE_ENV === 'production'`, and `ScreenStateSwitcher` renders nothing there.

---

## 2. The one sanctioned backend addition (§4)

`supabase/migrations/20260819100000_admin_engagement_timeseries.sql` — the only
file under `supabase/` this phase touched.

```sql
admin_engagement_timeseries(p_start_date date, p_end_date date)
returns table (day date, interactions bigint, ai_requests bigint,
               active_users bigint, registered bigint)
```

**Why it exists.** The Analytics and Active-Users-&-Insights screens plot a
per-day series and `admin_platform_kpis()` returns only point-in-time figures.
There was no way to draw those charts from real data.

**What each series counts**, chosen to match the KPI card sitting beside it
rather than freely — a chart and a card that disagree are worse than either
alone:

- `interactions` — `count(*)` of `activity_events` that day. Same definition as
  `interactions_today`.
- `ai_requests` — `activity_events` with `event_type = 'ai_review_generated'`.
  Same definition as `ai_requests_today`. Buddy chat messages are **not**
  counted, because Phase 1 writes no activity event for them and inventing a
  different denominator here would make the series disagree with the card.
- `active_users` — `count(distinct user_id)`. NULL `user_id` (system events such
  as the escalation sweep) is excluded by `count(distinct)`, which is right: a
  cron job is not an active user.
- `registered` — cumulative count of **student** profiles created on or before
  that day. Students only, because `registered_users` counts students only.
  Cumulative because the screen plots total growth; the per-day figure is
  recoverable as the first difference, the cumulative one is not.

**The date spine is generated**, so a day with no activity plots as a real zero
instead of vanishing and making the line appear to skip. That is why this cannot
be a plain `group by`.

**Authorization** is `is_admin_session()` — the same helper every other Phase 1
admin function uses, requiring the JWT's `aal` claim to be `aal2`. No parallel
check, no new privilege tier, no policy relaxed.

**Grants** required two revokes, not one. `revoke ... from public` clears the
PUBLIC default, but the hosted project carries a `pg_default_acl` granting
EXECUTE on every new function in `public` to `anon` explicitly, and that survives
a PUBLIC revoke. `anon` is named and removed. Final grants match
`admin_platform_kpis()` exactly: `{postgres, authenticated, service_role}`.

**Verified on the real hosted project** (`ekgonumghxigmyrzzpfx`) through the
Supabase MCP channel, which is not subject to the egress policy that blocks the
project's HTTPS host:

| scenario | outcome | sqlstate | detail |
|---|---|---|---|
| anon, no JWT | DENIED | 42501 | permission denied for function |
| student, aal1 | DENIED | 42501 | admin privileges required |
| student, aal2 | DENIED | 42501 | admin privileges required |
| admin, aal1 | DENIED | 42501 | admin privileges required |
| **admin, aal2** | **ALLOWED** | — | 30 rows |

Note that anon is refused by the *grant* while the other three are refused by
`is_admin_session()` — two independent layers.

Range guards, same project:

| input | outcome | sqlstate |
|---|---|---|
| reversed range | REJECTED | 22023 |
| 400-day range | REJECTED | 22023 |
| null start | REJECTED | 22023 |
| 366-day range | ALLOWED (366 rows) | — |
| single day | ALLOWED (1 row) | — |

Aggregation was verified against seeded rows on the same project and the probe
rows then deleted (`probe_rows_remaining: 0`). Empty days rendered as real
zeros; `registered` was monotonic; every series matched its KPI counterpart.

**Advisors.** The new function appears in the security advisors under
`authenticated_security_definer_function_executable` — the identical WARN
already carried by `admin_platform_kpis`, `admin_search_users`,
`admin_set_user_blocked`, `admin_slash_command_usage` and every other Phase 1
admin RPC. That is the expected shape: the function is reachable by any
signed-in caller and refuses everyone who is not an aal2 admin, which is the
design. It introduced **no new advisory category**. One pre-existing WARN worth
Phase 4's attention and unrelated to this phase: `auth_leaked_password_protection`
is disabled on the project.

---

## 3. One server-only route handler

`app/api/admin/api-keys/route.ts`, added deliberately and documented here because
§3 asks for exactly that justification.

`add_api_key(...)` takes the symmetric encryption key as an argument. Calling it
from the browser would require shipping `ORBIT_ENCRYPTION_KEY` into the client
bundle and putting it in the body of an outbound request — the ciphertext and its
key travelling the same wire, which defeats the encryption entirely.

**It does not use the service-role key and elevates nothing.** It builds an
anon-key client carrying the *caller's own* access token, so `is_admin_session()`
evaluates that admin's real session and real `aal` claim. An aal1 admin, a
student, or an unauthenticated caller is refused by the database exactly as they
would be calling directly. The route's only privilege is knowing a secret the
browser must not.

---

## 4. What was verified, and with what

### 4.1 The test substrate, stated plainly

**The hosted Supabase project is unreachable from this build environment.** The
organisation's egress policy answers `CONNECT ekgonumghxigmyrzzpfx.supabase.co:443`
with 403:

```
$ curl https://ekgonumghxigmyrzzpfx.supabase.co/rest/v1/
curl: (56) CONNECT tunnel failed, response 403

"recentRelayFailures": [
  { "kind": "connect_rejected",
    "detail": "gateway answered 403 to CONNECT (policy denial or upstream failure)",
    "host": "ekgonumghxigmyrzzpfx.supabase.co:443" }
]
```

Docker's registry is refused the same way, so `supabase start` is not available
either. This is the same class of limitation Phase 1 hit and reported.

So §6's integration tests run against a **local Supabase-compatible stack** built
from the real server components (`scripts/local-stack.sh`):

- **GoTrue**, compiled from `supabase/auth` at `v2.170.0` with the Go toolchain
  present in the image. It runs its own migrations and owns the `auth` schema —
  16 tables — so `handle_new_user()` fires on a genuine `auth.users` insert.
- **PostgREST 12.2.3**, the release binary, serving the `public` schema.
- **PostgreSQL 16** with all 25 project migrations applied, in filename order,
  from the same files that ship to the hosted project.
- A ~60-line path-rewriting gateway (`scripts/local-gateway.mjs`) mapping
  `/auth/v1/*` and `/rest/v1/*` onto the two services, as a hosted project's edge
  does. It forwards the Authorization header untouched and adds CORS headers,
  which is the one place it imitates the hosted edge rather than forwarding.

Nothing is simulated: real HTTP, real JWT verification, real RLS, real Postgres.
The `anon` and `service_role` "API keys" are ordinary JWTs signed with the
stack's secret, which is exactly what they are on a hosted project.

**What the local stack is not:** it has no Storage API, no Realtime server, and
no Edge Function runtime. Sections 4.5 and 4.6 below say precisely what that
limits.

### 4.2 Full regression (§6.9)

```
$ npx vitest run

 Test Files  22 passed (22)
      Tests  778 passed (778)
   Duration  284.02s
```

| suite | tests | what it covers |
|---|---|---|
| `tests/db/rls.test.ts` | 137 | Phase 1 |
| `tests/db/business-logic.test.ts` | 50 | Phase 1 |
| `tests/db/failure-cases.test.ts` | 32 | Phase 1 |
| `tests/db/auth.test.ts` | 22 | Phase 1 |
| `tests/db/storage.test.ts` | 11 | Phase 1 |
| `tests/unit/edge-validation.test.ts` | 17 | Phase 1 |
| `tests/unit/telegram-matching.test.ts` | 16 | Phase 1 |
| `tests/ui/screens.test.tsx` | 111 | 22 screens × 5 states |
| `tests/ui/schemas.test.ts` | 80 | every Zod schema |
| `tests/ui/components.test.tsx` | 70 | the component library |
| `tests/a11y/axe.test.tsx` | 23 | axe over all 22 screens |
| `tests/ui/flows.test.tsx` | 20 | the named interactions |
| `tests/a11y/keyboard.test.tsx` | 14 | keyboard and focus |
| `tests/ui/responsive.test.tsx` | 12 | markup at both breakpoints |
| `tests/ui/routing.test.tsx` | 11 | guards and 404s |
| `tests/ui/rls-boundary.test.tsx` | 11 | **§6.3**, new |
| `tests/integration/data-layer.test.ts` | 50 | **§6.1**, new |
| `tests/integration/edge-functions.test.ts` | 28 | **§6.5**, new |
| `tests/integration/admin.test.ts` | 27 | **§6.1 admin + §6.6**, new |
| `tests/integration/auth.test.ts` | 24 | **§6.2 + §6.7**, new |
| `tests/integration/realtime.test.ts` | 10 | **§6.4**, new |
| `tests/integration/seed.check.test.ts` | 2 | harness self-check |

Phase 2's 341 UI tests now render the same screens against the local stack with
the same seeded content. **No assertion was weakened to make that work** — the
rows moved from a JavaScript object into a database, and `flows.test.tsx` now
reads streaks and wellness figures back from Postgres rather than from the object
that used to pretend to compute them.

```
$ npx tsc --noEmit      # clean
$ npx next lint         # ✔ No ESLint warnings or errors
$ npx next build        # clean
```

### 4.3 Playwright (§6.8)

```
$ npx playwright test
  46 passed (2.6m)
```

23 tests × 2 breakpoints (390×844 and 1440×900), real Chromium, real
`next start`, real stack.

- `student.spec.ts` (5) — sign up → guided setup → planner → create a task →
  complete it → log out; routine Skip Today preserving the streak; a missed
  occurrence resetting it; wellness scoring 100 from the server; the AI
  unavailable path.
- `admin.spec.ts` (6) — three-step login with a genuine TOTP challenge; search,
  block and unblock the disposable account and confirm it can no longer sign in;
  API-key redaction; slash-command toggling; publishing Terms and seeing it on
  the public page; aal1 and student refusals.
- `failure-paths.spec.ts` (9) — server outage, recovery, an offline write, invalid
  input, expired session, deleted resource, duplicate sign-up, unauthorized
  access, an Edge Function error never becoming a fabricated answer.
- `visual.spec.ts` (3 × 2) — 44 screenshots in `test-results/screenshots/`, all
  22 screens at both breakpoints, plus two machine-checkable assertions: no
  screen scrolls horizontally, and the two layouts are genuinely different
  (compared by the nav's measured bounding box, not by markup presence).

Chromium only. There is no WebKit or Firefox binary in this image and the
environment forbids downloading one.

### 4.4 Edge Functions (§6.5) — all six invoked

Phase 1 could not invoke these at all. They are invoked here by running the
**same source files** under Deno against the local stack
(`scripts/local-functions.sh`, `tests/integration/functions.ts`).

One difference, stated because it matters when reading the results: `jsr.io` and
`deno.land` are also blocked in this environment, so an import map resolves
`jsr:@supabase/supabase-js@2` and the pinned zod to the equivalent npm packages
already in `node_modules`. **The function source is byte-for-byte what is
deployed**; the library copies come from a different registry.

| function | verified |
|---|---|
| `telegram-webhook` | missing/wrong secret → 401; correct secret → 200 + `telegram_command_logs` row; unlinked account → `no_match`; `/done` marks the same task row the planner reads; blocked account → `denied`; a disabled command does not act |
| `generate-ai-review` | no session → 401; invalid kind → 400; **503 `ai_unavailable` with no provider key — the expected, passing result**; another user's id → 403 |
| `ai-buddy-chat` | no session → 401; empty message → 400; another user's review → 403/404; **503 `ai_unavailable`, and the student's message is still stored** |
| `send-parent-alert` | bare POST → 400 (body validated first); no/wrong cron secret → 401; **502 `provider_failed` with the alert marked `failed` and `failure_reason` "sms provider is not configured" — the expected result.** 502 rather than 200 is what tells the sweep to retry |
| `push-telegram-brief` | not publicly callable; runs for the cron caller; sends nothing when nothing is linked |
| `purge-deleted-accounts` | not publicly callable; leaves an account inside its 30 days alone; purges one past it; **both seeded accounts untouched** |

Per §0, `purge-deleted-accounts` was never pointed at
`student.test@orbit.dev` or `admin.test@orbit.dev`. A disposable account is
created per test for it, and a test asserts the seeded accounts survive.

### 4.5 Realtime (§6.4) — partially verified, stated plainly

**Supabase Realtime is a separate Elixir service. It is not in the local stack
and the hosted project is unreachable, so the WebSocket hop itself — a browser
holding an open channel and receiving a push — was NOT exercised.** That is the
single largest gap in this phase and it is listed again in §6.

Everything Realtime depends on *was* verified, at the layer where it lives:

1. **The publication.** `activity_events` is in `supabase_realtime` and nothing
   else is. The tests decode the logical replication slot directly and prove an
   INSERT really is emitted on it — the payload Realtime would relay — and that
   a `wellness_entries` insert is not. A publication that exists but emits
   nothing is the quiet failure mode, and that is the one this catches.
   (`wal_level = logical` is now part of the stack setup for this reason.)
2. **The authorization.** Realtime has no permission model of its own; it
   re-checks the subscriber's JWT against the table's RLS before pushing. So
   "admin receives, student does not" is decided by `activity_events_select_admin`,
   and that is asserted with real sessions: aal2 admin reads the feed; student,
   aal1 admin and anon get nothing.
3. **The client wiring.** `subscribeActivity` is asserted to open
   `realtime:activity` with a binding of exactly
   `{ event: 'INSERT', schema: 'public', table: 'activity_events' }`, to return a
   working unsubscribe, and — with no Realtime server present — to degrade to a
   dead feed rather than taking the admin screen down.

### 4.6 Also not verified here

- **Storage.** The local stack has no Storage API, so `uploadAvatar`'s HTTP path
  is unexercised. Phase 1's 11 storage tests still verify the bucket policies at
  the database level, and the client-side type and size checks are unit-tested,
  but the upload round trip is not.
- **`session_events` on a real unload.** The open/close/idle logic is tested
  directly (§6.7) against a disposable account, and the `avg session` KPI is
  asserted to reflect measured rows. The `pagehide` handler's `fetch(keepalive)`
  is not exercised — no test can reliably kill a document and then observe the
  request.
- **The hosted project's Edge Function URLs, secrets and deployed revisions.**
  What ran here was the source, locally.

---

## 5. Defects found, and what happened to each

Ten real defects surfaced. Six are fixed; four are reported and unfixed, with
reasons.

### Fixed

1. **`reviews.ts` misread the Edge Function error shape.** It expected
   `{ error: string }`; the functions return `{ error: { code, message } }`. The
   `ai_unavailable` branch therefore never matched and users saw a generic
   message instead of the real one.
2. **`createRoutine` called a function it could never call.** It invoked
   `generate_routine_instances` to bring today's occurrence forward and swallowed
   the `42501`. That function is granted to `service_role` only — it loops over
   *every* user's routines — so the call always failed silently. Removed; the
   resulting gap is item 3 in §6.
3. **A refused write was invisible.** A screen that awaited a data-layer call
   without catching produced an unhandled promise rejection when RLS refused it.
   The row correctly did not change and no success message appeared — but the
   user saw nothing at all, and the only trace was a console error. "Silently
   does nothing" is the failure mode an RLS denial is *most* likely to produce.
   `lib/state/use-action.ts` now wraps every mutation handler and surfaces the
   refusal as an assertive toast.
4. **Every hard navigation bounced to the login screen.** `RouteGuard` treated
   the moment before the auth cookie had been read as "signed out", so a reload
   lost the page the user was on. It now holds while restoring.
5. **The empty planner could not add a task.** The modals were children of
   `ScreenStates`, which renders the empty state *instead of* its children — so
   the primary call to action on the screen every new account starts on did
   nothing. Modals moved out on six screens; a regression test guards it.
6. **Terms & Privacy was unreachable signed out**, and **five mobile layout
   defects** (landing CTAs, routines header, profile avatar row, the admin bottom
   nav, and the admin tables' scroll container). Details in the part-4 commit.
   The tables one is worth knowing: the scroll container measured correctly and
   still let the page scroll, because the table's absolutely-positioned
   `sr-only` caption resolved against the page rather than the scroller.
   `position: relative` on the wrapper makes it the containing block.

### Reported and not fixed

Each of these needs a backend change, and Phase 3 sanctions exactly one.

1. **`/wellness` from Telegram has never been able to log anything.**
   `log_wellness(p_metric, p_amount, p_date)` resolves the user from `auth.uid()`
   and raises `42501 not authenticated` when it is null. `telegram-webhook` calls
   it through the **service-role** client, where `auth.uid()` IS null. So the RPC
   always fails and the bot replies "I could not log that just now." Every other
   command works because they filter by an explicit `user_id`; only this one
   delegates identity to the database. Found by invoking the function for the
   first time, which is what §6.5 exists for.
   *Fix:* add `p_user_id uuid default null` to `log_wellness` and use
   `coalesce(p_user_id, auth.uid())` with an admin-or-self check, or have the
   webhook perform the upsert itself. Two tests assert the current behaviour and
   the direct cause, so they will fail loudly when it is fixed — update them.

2. **Revoking an API key is impossible.** The §2 map specifies
   `from('admin_api_keys').update({ status: 'revoked' })`, and that path does not
   exist: Phase 1's `revoke all on public.admin_api_keys from anon, authenticated`
   removed every client grant so `encrypted_key` is unreachable, and it shipped
   `add_api_key()` with no matching revoke. Three ways to close it, one right:
   widening the grant would expose the ciphertext; doing the UPDATE from a server
   route with the service-role key would bypass the database's own authorization,
   which §0 forbids; **a `revoke_api_key(uuid)` SECURITY DEFINER RPC gated on
   `is_admin_session()`, mirroring `add_api_key()`, is correct.** That is a second
   backend change, so `removeApiKey` reports the gap accurately instead of
   half-working. Ready to apply:

   ```sql
   create or replace function public.revoke_api_key(p_id uuid)
   returns table (id uuid, name text, provider text, last_four text,
                  status public.api_key_status, updated_at timestamptz)
   language plpgsql security definer set search_path = public, pg_temp as $$
   begin
     if not public.is_admin_session() then
       raise exception 'admin privileges required' using errcode = '42501';
     end if;
     return query
       update public.admin_api_keys k set status = 'revoked', updated_at = now()
        where k.id = p_id
        returning k.id, k.name, k.provider, k.last_four, k.status, k.updated_at;
   end; $$;
   revoke all on function public.revoke_api_key(uuid) from public;
   revoke all on function public.revoke_api_key(uuid) from anon;
   grant execute on function public.revoke_api_key(uuid) to authenticated, service_role;
   ```

3. **A routine created today does not appear in today's planner.** Instances come
   from the nightly `generate_routine_instances()` job, which is `service_role`
   only for good reason. Phase 2's fixture created the first instance immediately
   and hid this. *Fix:* either a per-user `generate_routine_instances_for_me()`
   gated on `auth.uid()`, or accept it as the product's behaviour and say so on
   the screen. This is a product decision, not just a bug.

4. **Telegram pairing does not exist.** `telegram-webhook` tells an unrecognised
   account to "follow the connect instructions" in the app, and there is no
   code-issuing table or RPC for those instructions to point at. Phase 2 invented
   a fixture pairing code; §2 says pairing belongs in the webhook and forbids a
   client-side flow, so the client-side flow was removed and the screen now shows
   the real instructions and polls. **The feature cannot currently be completed
   end to end.**

---

## 6. Open issues for Phase 4

1. **Nothing has run against the hosted project over HTTP.** Everything in §4
   ran against a local stack built from the real components. The first thing
   Phase 4 should do from an environment with egress is re-run
   `tests/integration/` and `tests/e2e/` against `ekgonumghxigmyrzzpfx` by
   pointing `ORBIT_STACK_URL`/`NEXT_PUBLIC_SUPABASE_URL` at it. The suites need
   no changes; they only need seeded accounts and a reachable host.
2. **Realtime's WebSocket hop is unverified** (§4.5).
3. **Storage upload is unverified** (§4.6).
4. The four unfixed defects in §5.
5. **The Telegram transcript is illustrative, not live.** Kept deliberately: the
   screen's job before connecting is to explain what connecting gets you, and a
   list of command names does that far worse than showing the replies. The text
   is copied from the deployed webhook's own strings and the UI labels it "An
   example conversation, not a live feed." Phase 4 should confirm that framing is
   acceptable, or remove it.
6. **Only Chromium.** No WebKit or Firefox binary is available here.

---

## 7. Running it

### The app

```bash
cp .env.example .env.local      # fill in URL + anon key
npm run dev
```

### The local stack and the full suite

```bash
bash scripts/local-stack.sh up     # postgres + gotrue + postgrest + gateway
npx vitest run                     # 778 tests
```

`scripts/local-stack.sh down` stops the services. The stack is a **test harness
only** and never touches the hosted project.

### Playwright

```bash
source scripts/e2e-env.sh          # mints local anon/service keys
npx next build
npx next start -p 3100 &
npx playwright test                # 46 tests, both breakpoints
```

Screenshots land in `test-results/screenshots/`.

### Environment

`.env.example` is unchanged from Phase 1 and still complete. Two additions for
the test harness only, neither required to run the app:

| variable | purpose |
|---|---|
| `ORBIT_STACK_URL` | the local stack's gateway (default `http://127.0.0.1:54321`) |
| `ORBIT_STACK_DB_URL` | the local cluster (default `postgres://postgres@127.0.0.1:55432/orbit_stack`) |

`ORBIT_ENCRYPTION_KEY` is now needed by the **server** as well as the Edge
Functions, because the API-key route handler reads it (§3). It must never reach
the browser; there is no `NEXT_PUBLIC_` form of it and there must not be.

### Security invariants, still holding

- `SUPABASE_SERVICE_ROLE_KEY` is imported by nothing on the client path and by
  nothing in `app/`, `components/` or `lib/`.
- No RLS policy was weakened, disabled or bypassed. The only `supabase/` change
  is the analytics RPC, and it uses the existing `is_admin_session()` helper.
- `student.test@orbit.dev` and `admin.test@orbit.dev` are intact and were never
  passed to the deletion flow. Confirmed on the hosted project at the end of
  this phase:

  | check | value |
  |---|---|
  | seeded auth users | 2 |
  | seeded profiles | 2 |
  | profiles with a pending deletion | 0 |
  | leftover verification rows | 0 |
  | analytics RPC present | 1 |
