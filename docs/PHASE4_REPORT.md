# Orbit — Phase 4 final QA report

**Verdict: ready with caveats.** The four defects Phase 3 deferred are resolved
or routed: three are fixed, tested red-then-green, and applied to the hosted
project; the fourth is a missing feature, not a bug, and is specified below
rather than invented. No security invariant was weakened, and two were
strengthened. The caveats are real and are listed in §7 — the most important is
that **two scheduled jobs have never been running in production**, including the
one that actually deletes accounts after their 30-day retention window.

---

## 0. What this environment could and could not reach

Phase 4 §0 requires attempting real network egress first and saying plainly what
happened. Here is what happened.

**Direct HTTPS to the hosted project is blocked, and this was re-tested at the
start of the phase rather than assumed.** Every attempt is refused by the
environment's egress proxy before any TLS handshake:

```
ekgonumghxigmyrzzpfx.supabase.co:443   connect_rejected — gateway answered 403 to CONNECT
api.supabase.com:443                   connect_rejected — gateway answered 403 to CONNECT
api.telegram.org:443                   connect_rejected — gateway answered 403 to CONNECT
```

(from `$HTTPS_PROXY/__agentproxy/status`, `recentRelayFailures`)

**But unlike Phase 3, the Supabase MCP channel was available**, and it reaches
the real project over a different transport than the blocked proxy. That changes
what this phase could verify, substantially. Everything in §2, §3 and §4 marked
*hosted* was executed against `ekgonumghxigmyrzzpfx` (PostgreSQL 17.6.1,
`ACTIVE_HEALTHY`, region ap-southeast-1) — the actual production database, not a
substitute.

What that channel is and is not:

| | available | not available |
|---|---|---|
| SQL against the real database | yes | — |
| Applying migrations to the real project | yes | — |
| Deploying Edge Functions to the real project | yes | — |
| Advisor/linter reports | yes | — |
| **HTTP through PostgREST / GoTrue as a real client** | — | no |
| **The Realtime WebSocket hop** | — | no |
| **The Storage upload HTTP path** | — | no |
| Outbound calls to Telegram / SMS / AI providers | — | no |

So the two gaps Phase 3 named — Realtime's WebSocket delivery and Storage's
upload round trip — are **still not closed**, because both are HTTP/WS paths and
that is exactly what the proxy refuses. Their *server-side configuration* is now
verified on the real project (§4), which is more than Phase 3 had, but the hop
itself still needs a human on a networked machine. Exact instructions are in §4.

Nothing in this report is inferred from a substitute where the real thing was
reachable, and nothing marked "verified" was verified by reasoning alone.

### One disclosure

While probing the RLS write boundary on the hosted project, an unqualified
`update public.wellness_entries set water_glasses = 999` ran as the seeded
student and changed one field of one seeded row. That was careless — the probe
should have been row-scoped and snapshotted first. It was detected immediately,
the original value was recovered from `supabase/seed.sql` (`water_glasses = 4`),
and the row now matches the seed exactly on all four metric columns
(`6.50 / 4 / 30 / 5200`). No other seeded data was modified at any point, and
both dev accounts are intact and unblocked. The permanent version of that probe
(`tests/integration/rls-write-probe.test.ts`) runs only against the local stack
and wraps every statement in a transaction that is always rolled back.

---

## 1. The four deferred defects

### Defect 1 — `/wellness` from Telegram could never log. **Fixed.**

`log_wellness(p_metric, p_amount, p_date)` resolved the acting user from
`auth.uid()` and raised `42501 not authenticated` when it was null.
`telegram-webhook` calls it through the service-role client, where `auth.uid()`
**is** null. So every `/wellness` command took the error branch and replied "I
could not log that just now." Every other bot command worked, because each
filters by an explicit `user_id`; only this one delegated identity to the
database.

Reproduced on the hosted project before fixing:

```
defect 1 log_wellness as service_role  ->  fails: not authenticated
```

The fix adds `p_user_id`, honoured **only** for a genuine service-role caller.
That qualifier is the whole design. A freely-suppliable user id on a
`SECURITY DEFINER` function is a write primitive into any account, so:

- `is_service_role()` requires `current_setting('role')` **and**
  `auth.jwt() ->> 'role'` to *both* equal `service_role`. Requiring two
  independent signals makes it fail closed if either is missing or they
  disagree, and neither can be produced without the service-role key.
  (`current_user` is useless here — inside a `SECURITY DEFINER` body it becomes
  the function owner. That was established empirically, not assumed.)
- An ordinary signed-in caller that supplies `p_user_id` is **refused with
  42501, not silently ignored**. A caller that believes it wrote to another
  account must be told it did not.

The 3-argument overload is dropped rather than kept alongside: with a defaulted
fourth parameter the two are ambiguous and Postgres refuses the call outright.

Green, on the hosted project:

```
defect 1: service_role logs for named user       ->  water 0 -> 2
defect 1: authenticated naming another user      ->  refused: p_user_id may only
                                                     be supplied by a service-role caller
```

`telegram-webhook` was redeployed to the hosted project (now version 2) so the
deployed function and the deployed schema agree.

### Defect 2 — an admin could not revoke an API key. **Fixed.**

Phase 1 revoked every client grant on `admin_api_keys` so `encrypted_key` is
unreachable from any browser — correct — but shipped `add_api_key()` with no
matching revoke. The admin screen offered a Remove action with nothing behind
it. Phase 3 made it report the gap rather than half-work.

`revoke_api_key(uuid)` mirrors `add_api_key()` exactly: `SECURITY DEFINER`, gated
on `is_admin_session()` (which requires `aal2`), returning only redacted columns.
**The table grant stays revoked** — a test asserts the raw table is still
unreachable at any assurance level.

Phase 3's draft was reviewed against the deployed schema rather than applied
blind, per §1.2, and adjusted in two places: the manual `updated_at = now()` was
dropped because `admin_api_keys_set_updated_at` already owns that column, and
`#variable_conflict use_column` was added because the `returns table (id, name,
…)` OUT parameters shadow the table's own columns — the exact bug Phase 1 hit in
`process_parent_alerts`.

It revokes rather than deletes, so the call history stays as the audit trail. An
unknown id is a no-op returning no rows, not an error: the caller asked for a key
to be unusable and it already is.

### Defect 3 — a routine created today did not appear in today's planner. **Fixed, with the product question left open.**

Instances came only from the nightly `generate_routine_instances()`, which is
`service_role`-only and correctly so: it loops over *every* user's routines, so
letting one student invoke it would trigger work across all accounts.

`generate_my_routine_instances(date)` does for the caller exactly what the
nightly job does for everyone, scoped to `auth.uid()`, idempotent, refusing
blocked accounts, and bounded to ±1 day so one call cannot create unbounded rows.
**The platform-wide job's grant is unchanged**, and a test asserts it still
refuses an ordinary signed-in user.

**This is the one place a product decision was deliberately not made in code.**
Whether Orbit *should* show a routine on its creation day is a product question.
The fix makes the answer the screen has always implied achievable; the
alternative — say "starts tomorrow" in the UI and leave generation nightly — is
equally defensible and cheaper. That choice is yours; nothing in the migration
forecloses it.

### Defect 4 — Telegram pairing does not exist. **Not built. This is a feature, not a defect.**

Phase 4 §0 says to stop and flag anything that turns out to be a product
decision rather than an engineering fix. This is one, and it is not close.

What actually exists: `telegram_links` has `user_id`, `telegram_user_id`,
`telegram_username`, `connected_at`, `is_active`, `updated_at`. The data layer
has `getTelegramLink()` and `disconnectTelegram()`. **There is no connect path at
all** — no pairing-code column, no issuing RPC, no webhook branch, no UI
affordance. A link can only come into existence by someone inserting a row by
hand. The webhook's unlinked-account reply already tells users to "go to Profile
→ Telegram and follow the connect instructions there," and there are none.

Building it is new feature work carrying at least five product decisions:

1. **Code format and lifetime.** Length, alphabet, TTL. A 6-character code with
   a 10-minute expiry is conventional but is a decision about how much friction
   is acceptable.
2. **Re-pairing semantics.** If a Telegram account is already linked to a
   different Orbit account, does the new pairing replace it, refuse it, or
   require the old one to disconnect first?
3. **Multiplicity.** May one Orbit account link several Telegram accounts, or
   one only? The table's shape currently permits several.
4. **Rate limiting.** Codes are guessable by construction, so issuance and
   redemption both need limits — and the limits are a product call about how
   aggressively to lock a student out.
5. **Whether `/start <code>` or an explicit `/connect <code>` is the entry
   point**, which affects the bot's onboarding copy.

The engineering shape, once those are settled, is small and is written out in §8
so it is ready to build rather than ready to re-litigate.

---

## 2. The cross-cutting audit (§3.4)

Defect 1 was not "`log_wellness` has a bug." It was an **interface mismatch**: a
function that resolves the acting user from `auth.uid()`, invoked from a context
that has no end-user JWT. Three contexts in Orbit have no end-user JWT — Edge
Functions using the service-role client, `pg_cron` jobs, and triggers fired by
either. So the audit asks: *is there another one?*

Every function in `public` was classified from the live catalog. Eleven read
`auth.uid()`. Every JWT-less call site was enumerated from the source:

| called from | function | reads `auth.uid()`? |
|---|---|---|
| pg_cron `orbit_generate_routine_instances` | `generate_routine_instances` | no |
| pg_cron `orbit_sweep_missed` | `sweep_missed` | no |
| pg_cron `orbit_goal_deadlines` | `check_goal_deadlines` | no |
| pg_cron `orbit_wellness_gaps` | `check_wellness_gaps` | no |
| pg_cron `orbit_parent_alert_scan` | `process_parent_alerts` | no |
| `send-parent-alert` | `mark_parent_alert_sent` / `_failed` | no |
| `push-telegram-brief`, `telegram-webhook` | `wellness_score` | no (takes `p_user_id`) |
| `_shared/ai.ts` | `decrypt_api_key` | no |
| `telegram-webhook` | `log_wellness` | **yes — this was defect 1** |

**`log_wellness` was the only instance.** That is a real finding, not an absence
of effort: every other function that runs without a JWT already took its subject
as a parameter.

Two adjacent surfaces were checked rather than assumed:

- **`guard_profile_privileged_columns`** is a trigger that reads `auth.uid()` and
  fires on any `profiles` UPDATE, including one from an Edge Function. It handles
  the null actor deliberately — a trusted server context is allowed through. The
  risk here is the opposite of defect 1 (allowing, not failing), so the test
  asserts the permissive branch is reachable *only* without a JWT: the function
  is granted to neither `anon` nor `authenticated`. All three Edge Function
  touches of `profiles` are SELECTs.
- **`anon`-executable functions.** Exactly two (`admin_login_status`,
  `record_admin_login_failure`, both needed before login), and neither reads
  `auth.uid()`.

`tests/integration/service-role-audit.test.ts` (28 tests) drives all of this off
the live catalog, so a function added later with the same defect fails this file
instead of shipping. It also asserts that the seven user-facing `auth.uid()`
RPCs fail closed for both an anonymous caller and a service-role caller naming
nobody.

---

## 3. Database and Supabase audit — hosted

Local and hosted were compared field by field, and after the Phase 4 migrations
they agree exactly:

| | hosted | local |
|---|---|---|
| tables in `public` | 22 | 22 |
| tables with RLS **disabled** | **0** | **0** |
| RLS policies (`public`) | 69 | 69 |
| storage policies | 4 | 4 |
| enums | 21 | 21 |
| functions | 49 | 49 |
| `log_wellness` signature | 4-arg | 4-arg |

Every table carries CHECK constraints (5–19 each), foreign keys, and indexes.

**The RLS write boundary was probed directly on the hosted project**, because
every table grants INSERT/UPDATE/DELETE to `authenticated` (Supabase's default),
which means RLS is the *only* thing between a signed-in student and a write. A
student was refused, or filtered to zero rows, on: rewriting or deleting the
legal documents, disabling a slash command, forging or rewriting activity events,
erasing the Telegram command log, touching API keys, clearing the admin lockout
record, escalating their own role, and blocking another user. They could write
their own rows, and exactly their own.

That probe is now permanent as `tests/integration/rls-write-probe.test.ts`, and
it measures **affected rows rather than caught exceptions** — see §6 for why that
distinction caught a false positive in this very audit.

**Migration-history drift (repository finding).** The hosted migration history
and `supabase/migrations/` do not line up for the Phase 3 analytics change. The
repo has one file, `20260819100000_admin_engagement_timeseries.sql`; hosted has
two entries at different versions (`20260819053518`, `20260819053733` — the
second an in-place amendment folded into the single repo file). The **deployed
function body matches the repo's final version exactly**, so there is no
behavioural drift, but `supabase db push` would treat the repo file as new. It is
`create or replace`, so applying it is harmless and idempotent. Worth
reconciling, not urgent.

### Advisors

`get_advisors` was run on the hosted project for both security and performance.

- **1 ERROR — `security_definer_view` on `admin_api_keys_public`.** This is a
  reviewed and documented exception, not a new finding: Phase 1's migration 2000
  carries the reasoning. The view is definer *by design* — the base table has no
  client grants at all, so a `security_invoker` view would return nothing to
  anyone. It omits `encrypted_key` entirely and carries its own
  `where is_admin_session()`. Verified empirically on hosted: a student at aal1
  and an admin at aal1 both see zero rows, and the base table is refused even at
  aal2. `anon` cannot even evaluate the view — it holds no EXECUTE on
  `is_admin_session()`, so it fails closed with a hard permission error before
  the WHERE clause is reached.
- **~20 WARN — `SECURITY DEFINER` functions executable by `authenticated`.**
  Expected and correct: each one's *own* `is_admin_session()` check is the
  authorization boundary, exactly as for every other admin RPC. A non-admin
  reaches the function and is refused with 42501.
- **1 WARN — leaked-password protection disabled.** Actionable; see §7.
- **17 WARN — `auth_rls_initplan`.** Policies call `auth.uid()` per row instead
  of `(select auth.uid())`. This is a genuine scale concern and a pre-existing
  one. It is **not** fixed here: it would mean rewriting ~17 policies, and
  rewriting working RLS to chase a performance lint is exactly the kind of change
  Phase 4 §0 says not to make. Recommended as scheduled work with the RLS suite
  as its safety net.
- **10 INFO — unindexed foreign keys**, 14 INFO unused indexes. Low priority; the
  unused ones are unused because the project has almost no traffic yet.

### Edge Functions — hosted

All six deployed and `ACTIVE`. `verify_jwt` is correct per function:
`generate-ai-review` and `ai-buddy-chat` require a JWT; `telegram-webhook`,
`send-parent-alert`, `push-telegram-brief` and `purge-deleted-accounts` do not,
because each authenticates with its own shared secret (Telegram's
`X-Telegram-Bot-Api-Secret-Token`, or `x-orbit-cron-secret`) — which the local
suite proves is enforced, including rejection of a wrong secret.

---

## 4. Realtime and Storage — what is verified, and exactly how to close the rest

### Realtime

Verified **on the hosted project**:

- the `supabase_realtime` publication exists and contains **exactly**
  `public.activity_events` and nothing else;
- `wal_level = logical`.

Verified on the local stack (Phase 3, re-run here): an INSERT really is emitted
on the logical replication slot — the payload Realtime would relay — and a
`wellness_entries` insert is not; `subscribeActivity` opens `realtime:activity`
with a binding of exactly
`{ event: 'INSERT', schema: 'public', table: 'activity_events' }`, returns a
working unsubscribe, and degrades to a dead feed rather than taking the admin
screen down when no server is present; and the authorization that Realtime
re-checks (`activity_events_select_admin`) admits an aal2 admin and refuses a
student, an aal1 admin and anon.

**Still not verified: the WebSocket hop itself** — a browser holding an open
channel and receiving a push. Realtime is a separate Elixir service reached over
`wss://`, and this environment refuses that connection.

To close it, on any machine with network access:

```bash
export NEXT_PUBLIC_SUPABASE_URL=https://ekgonumghxigmyrzzpfx.supabase.co
export NEXT_PUBLIC_SUPABASE_ANON_KEY=<the project's anon key>

# 1. Sign in as admin.test@orbit.dev and complete TOTP so the JWT carries aal2.
# 2. Open /admin/realtime and leave it open.
# 3. In a second window, cause an activity event — complete a task as
#    student.test@orbit.dev, or:
#      insert into public.activity_events (event_type, summary)
#      values ('manual_check', 'realtime probe');
# 4. The row must appear in the open feed with no reload.
# 5. Repeat signed in as the student: the same insert must NOT appear.
```

Step 5 is the one that matters. Step 4 failing means delivery is broken; step 5
*succeeding* would mean Realtime is bypassing RLS, which is far worse.

### Storage

Verified **on the hosted project**: the `avatars` bucket exists, is public, caps
uploads at 5 MB, and restricts MIME types to `image/png, image/jpeg, image/webp,
image/gif`. All four policies are present, and the write policies are scoped to
`(storage.foldername(name))[1] = auth.uid()::text` **and** `not
is_blocked_uid(auth.uid())` — so a user can only write inside their own folder,
and a blocked user cannot write at all. Read is deliberately public bucket-wide.

**Still not verified: the upload round trip** — `uploadAvatar`'s HTTP path. The
client-side type and size checks are unit-tested and the policies are proven at
the database level, but no byte has travelled to the Storage API from here.

To close it:

```bash
# Signed in as student.test@orbit.dev, from the app's /profile screen:
# 1. Upload a small PNG. It must succeed and the avatar must change.
# 2. Upload a 6 MB file. It must be refused (bucket limit), with a message.
# 3. Upload a .txt renamed to .png. It must be refused (MIME check).
# 4. Then, with the student's own access token, attempt to write outside
#    their folder — this must fail with a policy violation:
curl -X POST \
  "https://ekgonumghxigmyrzzpfx.supabase.co/storage/v1/object/avatars/<OTHER_USER_ID>/x.png" \
  -H "Authorization: Bearer <student access token>" \
  -H "Content-Type: image/png" --data-binary @small.png
```

Step 4 is the security-relevant one.

### `session_events` on a real unload

Unchanged from Phase 3 and still open: the open/close/idle logic is tested
directly and the `avg session` KPI is asserted against measured rows, but the
`pagehide` handler's `fetch(keepalive)` is not exercised, because no test can
reliably kill a document and then observe the request. Closing it needs a manual
check: open the app, close the tab, then confirm a `session_events` row with a
non-null `ended_at` appeared.

---

## 5. Security checklist

| # | Check | Result |
|---|---|---|
| 1 | RLS enabled on every table in `public` (hosted) | **PASS** — 22/22, 0 without |
| 2 | RLS never weakened by Phase 4 | **PASS** — 69 policies before and after; no policy altered or dropped |
| 3 | Service-role key absent from all client-reachable code | **PASS** — read in exactly one place, `supabase/functions/_shared/supabase.ts` |
| 4 | Service-role key absent from the production bundle | **PASS** — `.next/static` scanned; also clean for encryption key, Telegram token, cron secret, SMS token, AI key |
| 5 | Only `NEXT_PUBLIC_SUPABASE_URL` / `_ANON_KEY` reach the browser | **PASS** |
| 6 | Ordinary user cannot write admin-owned tables | **PASS** — probed on hosted and locked in by `rls-write-probe.test.ts` |
| 7 | Ordinary user cannot escalate their own role | **PASS** — refused loudly by the privileged-column guard |
| 8 | API-key ciphertext unreachable from any client role | **PASS** — refused at aal1 and aal2; redacted view never projects `encrypted_key` |
| 9 | New `revoke_api_key` does not widen that | **PASS** — returns six redacted columns; table grant unchanged |
| 10 | New `p_user_id` cannot be abused by a normal caller | **PASS** — 42501 on hosted and locally; victim row unchanged |
| 11 | Platform-wide routine generator still service-role only | **PASS** — asserted explicitly |
| 12 | No Phase 4 function granted to `anon` | **PASS** — grantees are `authenticated, postgres, service_role` |
| 13 | Admin surfaces require `aal2`, not just the admin role | **PASS** — aal1 admin sees zero rows |
| 14 | Admin login lockout enforced | **PASS** (Phase 1 suite, re-run) |
| 15 | Scheduled Edge Functions not publicly callable | **PASS** — wrong/absent cron secret rejected |
| 16 | Telegram webhook rejects wrong/absent secret | **PASS** |
| 17 | Secrets absent from the entire git history | **PASS** — all commits scanned for JWTs, `sb_secret_`/`sbp_`, `sk-`, `AIza`, `ghp_`, bot-token shapes |
| 18 | No real credentials tracked | **PASS** — only `.env.example`, placeholders throughout; `.gitignore` covers `.env*` |
| 19 | Edge Functions return dull errors, detail only to logs | **PASS** |
| 20 | Every form validated with Zod before submit | **PASS** (Phase 2 suite, re-run) |
| 21 | Blocked accounts lose write access immediately | **PASS** — enforced by RLS, not only the login screen |
| 22 | Blocked accounts lose the bot too | **PASS** |
| 23 | Production dependency vulnerabilities | **PARTIAL** — critical cleared by the Next 14.2.35 bump; **2 HIGH remain** (`next`, `postcss`), fixed only in Next 16 |
| 24 | Leaked-password protection (HaveIBeenPwned) | **FAIL — disabled.** One toggle in Auth settings; recommended before real users |
| 25 | Storage writes scoped to the owner's folder | **PASS** — verified on hosted |
| 26 | Realtime publication limited to `activity_events` | **PASS** — verified on hosted |

Two checks are not green: **#24** (a settings toggle) and **#23** (needs a major
version upgrade). Neither is a code defect in Orbit.

---

## 6. Test results

| suite | Phase 3 | Phase 4 | delta |
|---|---|---|---|
| Vitest | 778 passed | **836 passed, 0 failed** (25 files) | +58 |
| Playwright | 46 passed | **46 passed, 0 failed** (both breakpoints) | — |

The +58 are the new evidence: 16 in `defect-fixes.test.ts` (the red-then-green
proof for defects 1–3), 28 in `service-role-audit.test.ts` (§3.4), and 14 in
`rls-write-probe.test.ts` (§3). Five Phase 3 tests asserted the broken behaviour
and were **updated in place, not deleted**:

- `edge-functions.test.ts` — "BUG: /wellness cannot log…" now asserts the
  glasses actually go up through the real webhook, plus a companion asserting the
  fix opened no hole.
- `admin.test.ts` — "reports revocation as unavailable" now asserts the key is
  revoked and the row survives as an audit trail.
- `data-layer.test.ts` — "starts with no occurrences until the nightly job runs"
  now asserts today's occurrence appears immediately; "refuses that generator to
  an ordinary user" was kept and strengthened, since it now also proves Phase 4
  did not widen that grant.
- `e2e/student.spec.ts` — a **fifth** test asserted the old behaviour, and it
  was found by the Playwright run rather than by reading code. See below.

### The defect-3 fix changes onboarding, visibly

The sign-up journey failed on both breakpoints after the fix, at this line:

```ts
await page.goto('/planner');
await expect(page.getByText('Nothing planned for today')).toBeVisible();
```

Guided setup asks a new student for their first routine ("Morning workout",
07:00, daily) at step 2 of 3. Before Phase 4, creating that routine produced
nothing until the next night — so the very next screen a new user saw told them
they had **nothing planned for today**, moments after they had said what their
morning routine was. That is what the test was pinning in place.

With the fix the occurrence is generated immediately, the planner opens with
"Morning workout" already on it, and the counters read 2 rather than 1. The test
now asserts that. This is the most user-visible improvement in the phase and it
is worth knowing it changes onboarding, not just a data-layer call.

### On the Playwright numbers

The first two Playwright runs of this phase reported 15 and then 5 failures.
Neither was a product regression and both were mine:

1. The first run was started without `source scripts/e2e-env.sh`, so the app
   booted with an empty `NEXT_PUBLIC_SUPABASE_ANON_KEY` and every screen failed
   to reach Supabase. Every test failed for the same reason.
2. That aborted run left accounts behind, so the next run's admin journey matched
   two "Disposable Student" rows and tripped Playwright's strict mode. Re-running
   the same file against a clean database passed 6/6 immediately.

Only after removing both did the real failure show up — the sign-up journey
above, which was a genuine consequence of the defect-3 fix. Recording this
because "5 failed" appearing in a log and being waved off as flake is exactly how
a real regression gets shipped; each of these was run down to a cause.

The suite was run before and after the dependency bump and was 822/822 both
times; the final run, once `rls-write-probe.test.ts` was added, is 836/836.
Playwright is 46/46 across both breakpoints.

`tsc --noEmit` clean, `next lint` clean, `next build` clean across all 22 routes.

### A note on how one finding was reached

The hosted write probe first reported that a student could rewrite and delete the
legal documents. That was **wrong, and it was my test that was wrong.** An UPDATE
or DELETE that RLS filters to zero rows raises no error — it succeeds having
changed nothing — so "no exception" cannot distinguish a protected table from an
unprotected one. Re-run measuring affected rows, every one of those statements
touched 0 rows, and the documents were confirmed byte-identical afterwards. The
permanent test measures row counts for exactly this reason, and asserts the
positive cases too, so it cannot pass by RLS denying everything.

---

## 7. Caveats — what is not ready

Ordered by how much they matter.

1. **Two scheduled jobs have never run in production.** `pg_cron` on hosted has
   five jobs, not seven. `orbit_push_telegram_brief` and
   `orbit_purge_deleted_accounts` were never scheduled, because the migration
   requires `app.settings.functions_url` and `app.settings.cron_secret` and
   **both are unset on the hosted project** (confirmed). The migration handles
   this gracefully with a notice, which is why it went unnoticed.

   The second one matters beyond convenience: `purge-deleted-accounts` is what
   actually erases an account after its 30-day retention window. Until it is
   scheduled, **"delete my account" marks the row and nothing ever removes it.**
   That is a data-retention commitment the product is not currently keeping.
   There are no pending deletions today (0 rows), so nothing has been missed yet.

   To fix, as the database owner:
   ```sql
   alter database postgres set app.settings.functions_url =
     'https://ekgonumghxigmyrzzpfx.supabase.co/functions/v1';
   alter database postgres set app.settings.cron_secret = '<the ORBIT_CRON_SECRET value>';
   -- then re-run supabase/migrations/20260818091900_scheduled_jobs.sql
   -- and confirm: select jobname from cron.job;  -- expect 7
   ```
   The other five **are** running: `routine_instances` for 2026-08-19 and
   2026-08-20 exist for a routine created on 08-18, which only the nightly job
   could have produced. That is positive evidence cron works, not an assumption.

2. **Realtime's WebSocket hop and Storage's upload path are unverified.** §4 has
   exact steps. Neither can be closed from here.

3. **No AI provider key is configured on the hosted project.** `admin_api_keys`
   has 0 rows, so `generate-ai-review` and `ai-buddy-chat` will answer
   `503 ai_unavailable` in production. That is the correct, tested behaviour for
   a missing key — but it means the AI features are off until a key is added
   through the admin UI.

4. **Two HIGH dependency advisories remain** against `next` and `postcss`, fixed
   only in Next 16. The critical ones were cleared by the 14.2.18 → 14.2.35 patch
   bump (verified: tsc, lint, build and 822/822 all clean afterwards). The Next 16
   upgrade is a major and is not a Phase 4 change.

5. **Leaked-password protection is disabled.** One toggle.

6. **The `auth_rls_initplan` performance pattern** affects 17 policies. Real at
   scale, deliberately untouched.

7. **Telegram pairing does not exist** (§1 defect 4, spec in §8).

8. **Chromium only.** No WebKit or Firefox binary is available in this
   environment, so cross-browser rendering is unverified — carried forward from
   Phase 3 unchanged.

9. **The seeded dev accounts still exist on the hosted project**
   (`student.test@orbit.dev`, `admin.test@orbit.dev`) with known passwords in the
   test harness. They must be removed or have their passwords rotated before real
   users arrive. They were deliberately preserved this phase, per §0.

10. **Migration-history drift** on the analytics migration (§3). Cosmetic.

---

## 8. Telegram pairing — the spec, ready to build

Offered so the decision is about product, not plumbing. **Not implemented.**

**Schema.** A new table rather than columns on `telegram_links`, because a code
exists before a link does:

```sql
create table public.telegram_pairing_codes (
  code        text primary key,           -- short, uppercase, no ambiguous chars
  user_id     uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  consumed_at timestamptz
);
create index on public.telegram_pairing_codes (user_id) where consumed_at is null;
```

**Issuing** — `request_telegram_pairing_code()`, `SECURITY DEFINER`, gated on
`auth.uid()`, refusing blocked accounts. Invalidates the caller's outstanding
unconsumed codes, then issues one. Rate-limit on `created_at` (decision 4).

**Redeeming** — a `/connect <code>` branch in `telegram-webhook`. This runs as
service_role, so per §2 it **must take the code as a parameter and must not read
`auth.uid()`** — the same discipline defect 1 taught. It should be a single
`SECURITY DEFINER` function that atomically checks the code is unconsumed and
unexpired, marks it consumed, and upserts `telegram_links`. Failures must be
indistinguishable to the caller ("that code isn't valid") so the endpoint cannot
be used to enumerate codes.

**UI** — `/telegram` shows the code, its countdown, and a regenerate action;
after linking it shows the connected account and the existing disconnect.

**Tests to require**, mirroring what Phase 4 added elsewhere: an expired code is
refused; a consumed code cannot be reused; another user's code cannot be
redeemed; a blocked account cannot request one; a service-role caller cannot
forge a link without a valid code; and the rate limit actually triggers.

Also outstanding from Phase 3 §6.5: the `/telegram` screen shows an illustrative
transcript, labelled "An example conversation, not a live feed." Phase 4 leaves
that framing in place and re-flags it for a product call.

---

## 9. Changes applied to the hosted project

For the record, since these were production changes:

| change | result |
|---|---|
| migration `phase4_service_role_context` | applied — `20260820045852` |
| migration `phase4_revoke_api_key` | applied — `20260820045915` |
| migration `phase4_generate_my_routine_instances` | applied — `20260820045937` |
| `telegram-webhook` redeployed | version 1 → 2, `verify_jwt: false` preserved |
| seeded accounts | untouched; both intact and unblocked |
| seeded data | one wellness field changed and restored (§0); nothing else |

Hosted and local schemas agree exactly afterwards (§3).
