# Orbit — Phase 1 Handoff

**Phase 1 of 5** (Phase 0 Architecture → **Phase 1 Backend** → Phase 2 Frontend →
Phase 3 Integration → Phase 4 Final QA).

This document is written for a fresh session with no memory of the one that
produced it. It records what exists, what was actually verified, the decisions
taken where the design handoff was silent, and what Phase 2 needs to know.

---

## 1. Repository state before this phase

The repository was **completely empty** — no commits, no `package.json`, no
`supabase/` directory, no tests. The linked Supabase project existed but was
**bare**: zero tables in `public`, zero migrations, zero Edge Functions, zero
storage buckets. Nothing was reused, refactored or overwritten, because there
was nothing there.

---

## 2. What was built

### 2.1 Schema — 22 tables

The 20 tables from §3, plus two additions that §3 and §4 explicitly permit
(both justified in §5 below).

| Group | Tables |
|---|---|
| Identity | `profiles` |
| Planning | `tasks`, `routines`, `routine_instances`, `focus_sessions`, `goals` |
| Wellness | `wellness_goals`, `wellness_entries` |
| AI | `ai_reviews`, `ai_chat_messages` |
| Notifications | `notifications` |
| Parent Accountability | `parent_accountability_settings`, `parent_alerts` |
| Telegram | `telegram_links`, `telegram_command_logs` |
| Admin | `admin_slash_commands`, `admin_api_keys`, `user_reports`, `legal_documents`, `activity_events` |
| Added (documented) | `admin_login_attempts`, `session_events` |

Also: 21 enum types, 2 views (`wellness_scores`, `admin_api_keys_public`),
45+ functions, and 5 pg_cron jobs.

**No table stores admin KPIs.** Every dashboard figure is aggregated live from
the tables students write to, via `admin_platform_kpis()` — as §3 requires.

**Key relationships.** `auth.users` is the only source of identity;
`profiles.id` is both its primary key and a cascading foreign key to it. Every
owner-scoped table hangs off `profiles.id` with `ON DELETE CASCADE`, which is
what makes account deletion a single delete rather than a cleanup script.
`routine_instances` carries a denormalised `user_id` so its RLS policy is a
single-column comparison instead of a join, and links to `tasks` with
`ON DELETE SET NULL` so a deleted task does not erase streak history.

### 2.2 Row Level Security

RLS is enabled on **all 22 tables**; **69 policies**; **no table has RLS enabled
without a policy**. Three `SECURITY DEFINER` helpers (`is_admin`,
`is_blocked_uid`, `is_admin_session`) plus `can_write_own` express the rules
once rather than repeating subqueries across policies.

The thirteen owner-scoped tables get an identical four-policy shape, generated
in a loop in migration 1000 — deliberately, because hand-copying the same
policies thirteen times is how one table quietly ends up with a different
predicate.

### 2.3 Auth

- `handle_new_user()` on `auth.users` creates the profile, so one always exists
  even if the client never calls back.
- Admin role is granted **only** via `raw_app_meta_data.orbit_role`, which a
  browser cannot set. Verified: the same key in *user* metadata yields a student.
- A `BEFORE UPDATE` trigger blocks changes to `role`, `is_blocked`, `blocked_at`
  and `blocked_by` by anyone but an admin or a trusted server context.
- Admin 2FA: Supabase Auth TOTP, enforced at the **database** layer via the
  `aal2` requirement in `is_admin_session()`.
- Lockout: `admin_login_attempts` plus three RPCs. Five failures in 15 minutes
  locks the email for 15 minutes; at four failures the status reports one
  attempt remaining, matching the handoff copy.

### 2.4 Business logic

All in Postgres, per the architecture standard — no Edge Function does pure data
computation.

- `wellness_score(user, date)`: `Σ round(least(actual/goal, 1) × 25)`, clamped
  per metric, using the user's own goals with the schema defaults as fallback.
  The 8h / 8 / 30 / 8,000 figures appear **only** as column defaults; the
  function reads them out of the catalog.
- `generate_routine_instances(date)`: idempotent daily generation for `daily`,
  `weekdays` and `weekly` cadences.
- `resolve_routine_instance(id, status)`: the single entry point for done /
  skipped / do_later / rescheduled / missed, owning all streak arithmetic.
  "Skip Today" preserves the streak; only "missed" resets it.
- `sweep_missed(date)`: end-of-day cutoff, streak resets and notifications.
- Wellness risk: sleep 4+ days under 7h, water 4+ days under 8 glasses, score
  5+ days under 80 — evaluated most-specific-first.
- Parent escalation: arming trigger, `process_parent_alerts()` sweep,
  `mark_parent_alert_sent/failed()` with an atomic cap re-check.

### 2.5 Edge Functions — six, all deployed and ACTIVE

| Slug | `verify_jwt` | Auth model |
|---|---|---|
| `generate-ai-review` | true | student/admin JWT |
| `ai-buddy-chat` | true | student JWT, ownership re-checked |
| `telegram-webhook` | false | Telegram shared secret, constant-time compare |
| `send-parent-alert` | false | cron secret **or** admin JWT |
| `push-telegram-brief` | false | cron secret |
| `purge-deleted-accounts` | false | cron secret |

Every input is validated with Zod. Error responses carry a stable code, a short
sentence and a request id — never a stack trace, a Postgres message or a
provider's response body.

### 2.6 Storage

One bucket, `avatars`: public read, 5MB limit, `image/*` only, writes pinned to
`<auth.uid()>/…`. No other bucket, because nothing else in the product is a user
upload.

---

## 3. What was verified, and how

### 3.1 Test suite — actually executed

Command: `npm test` (Vitest 2.1.9, against a real PostgreSQL 16 cluster built
from the shipped migration files).

```
 ✓ tests/db/business-logic.test.ts    (50 tests)
 ✓ tests/db/rls.test.ts              (137 tests)
 ✓ tests/db/failure-cases.test.ts     (32 tests)
 ✓ tests/db/auth.test.ts              (22 tests)
 ✓ tests/unit/edge-validation.test.ts (17 tests)
 ✓ tests/db/storage.test.ts           (11 tests)
 ✓ tests/unit/telegram-matching.test.ts (16 tests)

 Test Files  7 passed (7)
      Tests  285 passed (285)
   Duration  ~15s
```

`npx tsc --noEmit` exits 0.

### 3.2 Bugs the tests found, and the fixes

These were genuine defects in the first implementation, caught by running the
tests rather than by reading the code:

1. **Streak double-increment.** `resolve_routine_instance()` wrote the instance
   status *last*. Marking the linked task done fired
   `sync_routine_instance_from_task()`, which called back in, found the row
   still `pending`, passed the re-entrancy guard, and incremented the streak a
   second time — so one completion produced a streak of 2. Fixed by claiming the
   instance before doing any other work. Verified live on the hosted project:
   one completion now yields `current_streak = 1`.

2. **Order-dependent wellness risk.** The risk trigger anchored the "last N
   days" rules to the row being written, so a backfill written oldest-last
   evaluated a one-day run and missed a genuine four-night pattern entirely.
   Fixed to anchor at the user's latest logged day.

3. **All-NULL composite return.** `mark_parent_alert_failed()` returned a
   composite of NULL columns for an unknown alert id, which reads as a real row.
   Now returns NULL.

4. **Notification constraint violation.** `check_wellness_risk()` passed
   `('wellness_entry', null)`, violating the "both or neither" constraint on the
   polymorphic pointer. Caught before it reached the hosted project.

5. **Ambiguous column references.** `process_parent_alerts()` failed at runtime
   because its `RETURNS TABLE` columns shadowed table columns. Fixed with
   `#variable_conflict use_column` plus table aliases.

Three test *assertions* were also wrong and were corrected — RLS denies by
filtering to zero rows rather than raising; the `parent_alerts` refusal comes
from the table grant, not a policy; and several risk tests left other metrics at
0, which legitimately tripped other rules.

### 3.3 Security review

`get_advisors(type: security)` went from **84 findings to 38**, and every
remaining one is understood:

| Finding | Count | Status |
|---|---:|---|
| `function_search_path_mutable` | 8 → **0** | fixed; search_path pinned everywhere |
| `extension_in_public` (pg_net) | 1 → **0** | fixed; relocated to `extensions` |
| `anon_security_definer_function_executable` | 37 → **2** | the two login-lockout RPCs, which must work pre-session |
| `authenticated_security_definer_function_executable` | 37 → 21 | each is an intentional RPC that begins with its own auth check |
| `security_definer_view` | 1 | **accepted, documented** — see below |

**The hardening that mattered most.** PostgreSQL grants `EXECUTE` on every new
function to `PUBLIC`. Before migration 2000, that meant *every* function in the
schema — including `sweep_missed()`, `check_wellness_gaps()` and
`generate_routine_instances()` — was callable over `/rest/v1/rpc` by an
unauthenticated visitor. Each had internal checks, so this was not an open door,
but a signed-in student could have fired a platform-wide sweep that wrote
notifications into every other user's inbox. The default grant is now revoked
wholesale and re-issued in three deliberate tiers. Verified on the live project:
**2** functions are anon-callable (the lockout gate) and **0** of the sweeps are
reachable by `authenticated`.

**The accepted exception.** `admin_api_keys_public` is a `SECURITY DEFINER`
view, which the linter flags. It is safe for two independent reasons:
`encrypted_key` is not in the projection at all, and the view body carries its
own `where public.is_admin_session()` gate. A `security_invoker` view would
return nothing to anyone, because no client role holds any grant on the base
table — which is precisely the property that makes the raw secret unreachable.

Verified by test: a student is refused the table (42501); **a fully verified
admin is also refused the ciphertext column**; the admin sees the redacted view
with no `encrypted_key` key present; the service role round-trips the secret.

### 3.4 Live verification on the hosted project

- 22 tables, 0 without RLS, 69 policies, 21 enums, 2 views, 5 cron jobs,
  `avatars` bucket present with 4 storage policies, Realtime enabled on
  `activity_events` — structurally identical to the locally tested database.
- Both dev accounts exist with `auth.identities` rows and correct roles; the
  admin role arrived through the `orbit_role` app-metadata path.
- Streak fix confirmed with a real completion, then rolled back.

---

## 4. Ambiguities resolved (§11), with reasoning

| Question | Decision | Why |
|---|---|---|
| Admin 2FA mechanism | Supabase Auth **TOTP**, and enforced in the database via an `aal2` requirement | The standard secure default for this stack, and no repo evidence suggested otherwise. Enforcing it only in the login screen would make it a UI convention: anyone with an admin password could call PostgREST directly with an `aal1` token. |
| Lockout implementation | `admin_login_attempts` table + three `SECURITY DEFINER` RPCs | §7 forbids Edge Functions beyond the six listed, and lockout state must survive across function instances. The RPCs answer identically for real and unknown emails, so they are not an enumeration oracle. |
| SMS/WhatsApp provider | **Twilio** Messages API | None named in the handoff. Most widely available, plain HTTP with basic auth, covers SMS and WhatsApp from one endpoint. Confined to a single `sendSms()` function — swapping vendor is one function. |
| AI provider | **None hardcoded.** Any OpenAI-compatible `/chat/completions` endpoint | The schema and functions must not bake in a vendor SDK. Provider is `AI_PROVIDER_BASE_URL` + `AI_PROVIDER_MODEL`; no vendor SDK is imported anywhere. |
| Scheduling mechanism | **pg_cron**, with `pg_net` for the two jobs that must leave the database | Every nightly job but two is pure computation over local tables; running them in Postgres keeps them transactional and removes a network hop that can half-fail. One place to look when asking "did last night run?". |
| Escalation sweep cadence | **Every 15 minutes**, not nightly | A grace period can be 30 minutes; a nightly scan would make that setting meaningless. |
| `session_events` table | **Added**, beyond the literal §3 list | §3 explicitly permits it with reasoning. "Average session length" is a headline admin KPI; approximating it at read time would be inventing a number. Cost is one small append-only table. |
| Wellness-risk precedence | Resolved **server-side**; one risk stored per day | The handoff shows one alert at a time. Deciding it once in the database means the dashboard, the Telegram bot and any future surface agree without re-implementing the ordering. |
| Sleep logging semantics | Sleep **replaces**, the other three **accumulate** | Sleep measures one night; water, exercise and steps are cumulative counters over a day. |

---

## 5. Deviations from the brief, stated plainly

1. **Two extra tables** (`admin_login_attempts`, `session_events`). Both are
   explicitly permitted by §4 and §3 respectively, and both are justified above.
   No other product-facing table was invented.
2. **Admin RLS requires `aal2`**, which is stricter than §5's table describes.
   This is a deliberate strengthening; the consequence for Phase 2 is spelled
   out in §7 below.
3. **Admins cannot read student rows.** §5's matrix says "owner only" for the
   thirteen owner-scoped tables, which is implemented literally: an admin
   reading `tasks` gets nothing. Admin dashboards use aggregate functions.
4. **`user_reports` DELETE is revoked at the grant layer**, not just left out of
   a policy, because §5's `FOR ALL` admin policy would otherwise permit it and
   §5 asks for history to be kept.
5. **Migrations 2100–2300 are convergence migrations.** The definitive
   definitions live in the original migrations; these exist so a database
   provisioned from an earlier revision reaches the same state on replay.

---

## 6. Test account credentials

Two development-only accounts exist on the linked project. **The passwords are
deliberately not written into this repository** — §12 requires a check for
committed secrets, and a committed password would fail it. They are delivered
separately in the Phase 1 completion message.

| Account | Email | Role |
|---|---|---|
| Student | `student.test@orbit.dev` | `student`, onboarded, with 30 days of routine history |
| Admin | `admin.test@orbit.dev` | `admin`, onboarded |

To reset either password:

```sql
update auth.users
set encrypted_password = extensions.crypt('<new-password>', extensions.gen_salt('bf'))
where email = 'student.test@orbit.dev';
```

**The admin account has no TOTP factor enrolled yet.** Because
`is_admin_session()` requires `aal2`, admin screens will return nothing until
one is. Enrol it from Phase 2's admin login screen with
`supabase.auth.mfa.enroll({ factorType: 'totp' })`, which returns a QR code and
secret to scan; do not commit the resulting secret anywhere.

---

## 7. What Phase 2 needs to know

**Auth flow.**
- Student sign-up: `supabase.auth.signUp({ email, password, options: { data: { full_name } } })`.
  The profile is created by trigger — do not insert one from the client.
- Guided setup writes `college`, `course_and_year`, the first routine, goals and
  optional parent settings, then sets `profiles.onboarded_at`. A null
  `onboarded_at` means route to setup, not to the dashboard.
- Login failure copy must not reveal which field was wrong.
- After sign-in, read your own `profiles` row; if `is_blocked` is true, sign out.
- **Admin login is a three-step flow**: `signInWithPassword`, then
  `mfa.challengeAndVerify()`, and only then will admin data load. Call
  `admin_login_status(email)` before the attempt and
  `record_admin_login_failure(email, stage)` after a failure;
  `clear_admin_login_failures(email)` on success.

**Reading data.** Direct `supabase.from(...)` queries for all ordinary CRUD —
RLS scopes them to the signed-in user automatically. Do not add an API layer.

**Useful RPCs already built:**

| RPC | Use |
|---|---|
| `wellness_score(user, date)` | the dashboard ring |
| `log_wellness(metric, amount, date?)` | logging (upsert-safe) |
| `resolve_routine_instance(id, status)` | Do Later / Reschedule / Skip Today / complete |
| `request_account_deletion()` / `cancel_account_deletion()` | profile deletion flow |
| `admin_platform_kpis()` | the whole admin dashboard |
| `admin_search_users(query, limit)` | Manage Users |
| `admin_set_user_blocked(user, bool)` | block/unblock |
| `admin_slash_command_usage()` | Slash Commands screen |
| `publish_legal_document(type, body)` | Terms/Privacy CMS |
| `add_api_key(name, provider, key, encryption_key, status)` | API Keys screen |

**Views:** `wellness_scores` (per-day score and per-metric points),
`admin_api_keys_public` (redacted key list — never query `admin_api_keys`).

**Realtime:** subscribe to `activity_events` for the admin live feed. RLS still
applies per subscriber, so only verified admins receive anything.

**Not yet built, and correctly Phase 2/3 work:** every screen; TanStack Query;
form validation; the "What Should I Do Now?" and "Your One Thing Today"
presentation logic (the data they need exists); Telegram connect/disconnect UI
(`telegram_links` is ready).

---

## 8. Open issues

1. **Edge Functions are deployed but not invoked end to end.** The build
   environment's egress policy blocks `*.supabase.co:443`, so no HTTP call could
   be made from here. They compile and bundle (the deploy proves that), their
   input validation and matching logic are unit-tested, and the database
   functions they call are integration-tested. What has *not* been executed is a
   real request against a live URL. Phase 3 should do that first.
2. **No AI provider key is configured**, so `generate-ai-review` and
   `ai-buddy-chat` will return `503 ai_unavailable` until one is added.
3. **No Telegram bot token or webhook secret**, so the webhook returns 401.
   Register it with `setWebhook` including `secret_token` once configured.
4. **No SMS provider credentials**, so `send-parent-alert` marks alerts `failed`
   with "sms provider is not configured" — deliberately never `sent`.
5. **`app.settings.functions_url` / `cron_secret` are unset**, so the two
   HTTP-invoked cron jobs are not scheduled. The other five are.
6. **Admin TOTP is not enrolled** on the seeded admin account (see §6).
7. **Legal copy is placeholder** and marked as such pending legal review.
8. The local test harness uses PostgreSQL **16** while Supabase runs **17**.
   Nothing in the schema depends on a 17-only feature, and every migration was
   also applied to the real 17 project, but the two are not bit-identical.

---

## 9. Completion checklist

- [x] Repository inspected; prior state documented (empty repo, bare project)
- [x] All §3 tables exist via migrations, reproducible from a clean database
      (verified by full rebuild before every test run)
- [x] All §5 RLS policies implemented and enabled (22/22 tables, 69 policies)
- [x] Auth implemented per §4, including TOTP enforcement and lockout
- [x] Business logic implemented and exercised by real completion / miss /
      streak / escalation scenarios
- [x] Edge Functions implemented and deployed; input validation and failure
      paths tested — see open issue 1 for the limit
- [x] Storage bucket and policies implemented and tested
- [x] Seed data and dev accounts created, locally and on the hosted project
- [x] Tests actually executed: **285 passed, 0 failed**, 5 real bugs found and
      fixed
- [x] No secret committed; `.env.example` and `.gitignore` correct
- [x] README updated

**Phase 1 is complete.** No frontend was built, and no Phase 2 work was started.
