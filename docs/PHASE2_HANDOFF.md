# Orbit — Phase 2 Handoff

**Phase 2 of 5** (Phase 0 Architecture → Phase 1 Backend ✅ → **Phase 2 Frontend** →
Phase 3 Integration → Phase 4 Final QA).

Written for a fresh session with no memory of this one. It records what exists,
what was actually verified, the decisions taken where the brief left room, and —
most importantly for Phase 3 — the exact map from every data-layer function to
the Supabase call that replaces it.

---

## 1. Repository state before this phase

Phase 1's backend, complete and untouched by this phase: 24 migrations, 6
deployed Edge Functions, 22 tables, 69 RLS policies, and 285 passing database
tests. There was no frontend, no `app/`, no components, and no React.

**Nothing in `supabase/` was modified.** No migration was added or edited, no RLS
policy changed, no Edge Function touched — verified by `git status --porcelain
supabase/`, which reports no modified and no added files. None of Phase 1's test
files (`tests/db/`, `tests/unit/`, `tests/helpers/`) changed either.

Three shared files did change, all of them build infrastructure rather than
backend: `package.json` (frontend dependencies), `vitest.config.ts` (a second
`jsdom` environment alongside the existing Node one, so `npm test` still runs
both suites in one pass) and `tests/setup.ts` (DOM matchers and fixture reset,
guarded so the Node-environment database suites are unaffected).

---

## 2. What was built

### 2.1 Stack

Next.js 14 (App Router) + React 18 + TypeScript strict, Vitest + React Testing
Library + `vitest-axe`, Zod, `lucide-react@0.462.0`. No TanStack Query and no
Playwright — both are explicitly Phase 3.

### 2.2 Design system — adapted, not rebuilt

The token files (`colors`, `typography`, `spacing`, `elevation`, `motion`,
`fonts`, `base`) are **copied verbatim** from
`design_files/_ds/orbit-design-system-…/tokens/` into `styles/tokens/` and
imported by `styles/globals.css`. The single edit is `fonts.css`, whose relative
`url("../assets/fonts/…")` paths were repointed at Next's `/public` root; nothing
else was retyped or approximated. A test asserts the stylesheet contains **zero
hex literals**, so a bypassed token fails the build rather than passing review.

All nine TTFs, the four wellness PNGs, the Buddy mascot, the five KPI badges and
both logo crops are used directly from `public/assets/`. No 3D render was
redrawn as SVG or recoloured, and none is used below 40px.

The React sources in `components/core|data|app` were ported to TypeScript from
the shipped design-system source rather than reimplemented. Three additions
beyond the originals, all required by §5: a `loading` state on `Button`
(spinner + `aria-busy`), a required `label` on `IconButton` (the original made
it optional, which yields unusable icon-only controls), and accessible
names/descriptions throughout.

### 2.3 Screens — 22, each with five states and two layouts

| User flow (13) | Admin flow (9) |
|---|---|
| Landing, Sign up, Login, Guided setup | Admin login (3-step + lockout + TOTP enrolment) |
| Progress Dashboard, Smart Daily Planner | Dashboard, Analytics |
| Routine Tracker, Wellness Center | Real-Time Data, Active Users & Insights |
| AI Review, Notifications, Telegram | Manage Users, API Keys |
| Profile, Terms & Privacy | Slash Commands, Terms & Privacy editor |

Every screen delegates its loading/empty/error/success states to
`components/states`, which reads the copy table in `components/states/copy.ts` —
transcribed from the design prototype's own `COPY` map so the wording is the
handoff's, not a paraphrase.

### 2.4 The data layer — the seam Phase 3 replaces

`lib/data/*` is the only place any screen gets data. Each module opens with a
`PHASE 3 MAP` comment naming the exact RPC, table or view its functions become.
Bodies read and write an in-memory fixture store seeded with the handoff's own
example content (Ananya Rao, the six sample tasks, the four routines with their
streak positions, seven days of wellness). Mutations are real: completing a task
moves it and advances the progress bar, because both read the same store.

`lib/types/database.ts` is **generated** by `node scripts/generate-types.mjs`
from `supabase/migrations/*.sql` — 21 enums and 22 row types straight from the
migrations, so Phase 3's swap is a type-level match rather than a hand-kept copy.

---

## 3. What was verified, and how

### 3.1 Test suite — actually executed

Command: `npm test` (Vitest 2.1.9). The Phase 1 database suites run in Node
against a real PostgreSQL cluster built from the shipped migrations; the Phase 2
UI suites run in jsdom.

```
 ✓ tests/db/rls.test.ts             (137)  Phase 1
 ✓ tests/ui/screens.test.tsx        (111)  22 screens × 5 states
 ✓ tests/ui/schemas.test.ts          (80)  every Zod schema
 ✓ tests/ui/components.test.tsx      (70)  every component, every state
 ✓ tests/db/business-logic.test.ts   (50)  Phase 1
 ✓ tests/db/failure-cases.test.ts    (32)  Phase 1
 ✓ tests/a11y/axe.test.tsx           (23)  axe scan, all 22 screens
 ✓ tests/db/auth.test.ts             (22)  Phase 1
 ✓ tests/ui/flows.test.tsx           (20)  interaction / flow
 ✓ tests/unit/edge-validation.test.ts(17)  Phase 1
 ✓ tests/unit/telegram-matching.test.ts(16) Phase 1
 ✓ tests/a11y/keyboard.test.tsx      (14)  keyboard-only modals
 ✓ tests/ui/responsive.test.tsx      (12)  both layouts + token discipline
 ✓ tests/ui/routing.test.tsx         (11)  protected routes
 ✓ tests/db/storage.test.ts          (11)  Phase 1

 Test Files  15 passed (15)
      Tests  626 passed (626)
   Duration  ~75s
```

**626 passed, 0 failed.** 285 are Phase 1's, carried forward and still green;
**341 are new in Phase 2**.

`npx tsc --noEmit` exits 0. `npx next lint` reports "No ESLint warnings or
errors". `npx next build` compiles all 25 routes.

### 3.2 Bugs the tests found, and the fixes

Four genuine defects, each caught by running the suite rather than reading code:

1. **The focus trap leaked.** `Modal` filtered focusable elements with
   `el.offsetParent !== null`, which is *always* null in jsdom — collapsing the
   trap to a single element so Tab escaped the dialog. It would also have
   misbehaved in any real browser for an element inside a `position: fixed`
   ancestor. Replaced with a `hidden`/`aria-hidden` check.

2. **Every save flashed a skeleton.** `useFixtureData` set `loading = true` on
   *every* refetch, so each mutation unmounted the whole screen and remounted
   it — visibly blanking the page and silently discarding local form state. The
   Parent Accountability toggle was the symptom: turning it off then on again
   did nothing, because the second click landed on a node that had been
   remounted underneath it. Now only the first load shows a loading state, which
   is the `isPending`/`isFetching` split TanStack Query makes in Phase 3.

3. **Required fields had polluted accessible names.** `Field` rendered the `*`
   inside `<label>`, so the field's accessible name was "Admin email *" and a
   screen reader announced the asterisk as part of the name. Moved outside the
   label; the visual cue is unchanged.

4. **A hex literal bypassed the tokens.** One `#fff` in `globals.css`. Caught by
   the token-discipline test, replaced with `var(--text-on-accent)`.

Six test *assertions* were also wrong and were corrected: an ambiguous LineChart
query (the series name legitimately appears twice — legend and accessible
table), a placeholder used as if it were text, DOM-ancestry traversal instead of
asserting rendered state, unscoped queries where several routines offer the same
recovery buttons, and a miscounted lockout sequence (five failures lock; the
*fourth* produces "one attempt left").

### 3.3 Accessibility

`vitest-axe` scans the **default state of all 22 screens**: **zero critical and
zero serious violations**. No moderate finding was accepted-and-waived — none
was reported at that level either. Beyond the automated scan:

- Every modal is openable, tabbable and closable by keyboard alone, with focus
  moved in on open and restored to the trigger on close. Eight dialogs are tested
  individually (add task, create routine, Build My Routine, logout, block user,
  remove key, delete command, publish document).
- Every inline error is tied to its field with `aria-describedby`.
- Every icon-only control has an accessible name (enforced by the type, not by
  review — `IconButton`'s `label` is required).
- The heatmap, charts and progress indicators carry text equivalents, so none of
  them is colour-only.
- A skip link targets `#main-content`; `prefers-reduced-motion` is respected.

### 3.4 Responsive

Two genuinely separate layouts: the 264px sidebar is `display: none` below
900px and a bottom nav appears; multi-column grids collapse to one column;
modals become bottom sheets; touch targets are ≥48px.

**Honest limit:** jsdom evaluates neither media queries nor layout. The suite
verifies that both navigations exist in the markup (so a phone user is never
left without navigation), that the current page is marked in both, and that the
stylesheet actually carries the breakpoint rules. **Visual confirmation at
390×844 in a real browser has not been done** — that needs Playwright, which
arrives in Phase 3. See open issue 1.

---

## 4. Ambiguities resolved (§9), with reasoning

| Question | Decision | Why |
|---|---|---|
| "What Should I Do Now?" tie-breaking | Open tasks only → highest priority → earliest scheduled time (**an overdue task still counts**) → untimed tasks last → creation order | The brief gives priority-then-deadline and stops. Something already late is more urgent than something not yet due, which is why overdue sorts first rather than being excluded. Untimed tasks go last because they can be done any time. Creation order makes the answer stable instead of arbitrary. Implemented in `lib/data/tasks.ts` so the Planner and a future Telegram brief would agree with the Dashboard. |
| "Today's Outlook" peak window and advice | 30 min per open task for the estimate; the peak window is the **two-hour band holding the most still-open High/Normal work** (High weighted ×2); advice hardens above a weight of 3 | The handoff shows example output, not a formula. Two hours is long enough to be a real block and short enough to be actionable. Low-priority work is excluded because the card is about the block worth protecting. `computeOutlook` in `DashboardScreen.tsx` is exported so it is testable in isolation. |
| Forcing a screen state | React context seeded from a **`?state=` URL parameter**, plus a dev-only floating switcher | A URL parameter makes any state shareable and survives a refresh. The context means tests drive it exactly as a human does rather than through a test-only backdoor. Critically, the provider also pushes the value into the fixture layer, so a forced `loading` genuinely leaves promises unsettled and a forced `error` genuinely rejects — the screens are not faking spinners. |
| TOTP enrolment QR | **Generated placeholder**, not a static image | Derived deterministically from the `otpauth://` URI, so it is visibly a placeholder in dev and cannot be mistaken for a scannable code. Phase 3 drops in the real SVG from `mfa.enroll()` without touching the layout. The base32 secret is also shown as text, because not every authenticator scans. |
| "What's Affecting You Today?" | Names the metric furthest below its goal **by proportion** and connects it to the second furthest | The handoff shows prose, not a rule. Proportion rather than absolute gap, so 2 glasses short of 8 outranks 800 steps short of 8,000. The card explains one thing rather than listing four. |
| Wellness default goals | **8 h / 8 glasses / 30 min / 8,000 steps** | The design README says 60 min and 10,000 steps in one place, but its own on-screen empty-state copy says "8 hrs, 8 cups, 30 min and 8,000 steps" and the shipped database column defaults agree with that. The database wins, since Phase 3 reads these values from it. |
| Wellness score rounding | `Math.round`, matching Postgres `round()` | Both round halves away from zero, so 7,200 of 8,000 steps scores **23**, not 22. The design prototype's hand-written AI copy says 22 and totals 82; the fixture review text was adjusted to 83 so the screen is not internally inconsistent with its own score ring. The backend formula is authoritative. |
| Bottom nav contents | The **first five** destinations; the rest stay reachable from the top bar | Nine sidebar links do not fit a phone. Five is the ceiling for comfortable thumb reach, and nothing becomes unreachable. |

---

## 5. Deviations from the brief, stated plainly

1. **Screens are plain React components** in `components/screens/`, with thin
   Next.js route pages in `app/` that supply navigation callbacks. This keeps
   the screens testable without mocking `next/navigation` and keeps routing
   decisions in one place (`RouteGuard`). Route pages are 8–14 lines each.
2. **`RouteGuard` takes an `onRedirect` callback** rather than importing the
   router, for the same reason.
3. **Admin route protection models `aal2`**, not just "is an admin". Phase 1's
   `is_admin_session()` requires the JWT's `aal` claim to be `aal2`, so an admin
   who has passed only the password step would read zero rows. The UI routes
   them to the TOTP challenge instead of showing an empty dashboard.
4. **The fixture AI review text quotes a wellness score of 83**, not the
   prototype's 82 — see the rounding row above.

---

## 6. Phase 3 integration map

Every function below keeps its **signature, return shape and callers**; only the
body changes. The `PHASE 3 MAP` comment at the top of each module is the
authoritative copy of this table.

### `lib/data/auth.ts`
| Function | Becomes |
|---|---|
| `signUp` | `supabase.auth.signUp({ email, password, options: { data: { full_name } } })` — the profile row comes from the `handle_new_user()` trigger; **never insert one** |
| `signIn` | `supabase.auth.signInWithPassword(…)`, then read `profiles.is_blocked` and `signOut()` if true |
| `adminSignIn` | `supabase.auth.signInWithPassword(…)` → reaches `aal1` |
| `adminEnrolTotp` | `supabase.auth.mfa.enroll({ factorType: 'totp' })` |
| `adminVerifyTotp` | `supabase.auth.mfa.challengeAndVerify({ factorId, code })` → reaches `aal2` |
| `getAdminLoginStatus` / `recordAdminLoginFailure` / `clearAdminLoginFailures` | `supabase.rpc('admin_login_status' \| 'record_admin_login_failure' \| 'clear_admin_login_failures')` |

### `lib/data/tasks.ts`
`listTasks` → `from('tasks').select().eq('task_date', date)` · `createTask` →
`.insert()` · `updateTask`/`completeTask`/`uncompleteTask`/`rescheduleTask`/
`moveTaskToTomorrow` → `.update().eq('id', id)` · `deleteTask` → `.delete()` ·
`getNextBestTask` stays client-side (it ranks rows already fetched).

### `lib/data/routines.ts`
`listRoutines`/`createRoutine`/`updateRoutine`/`deleteRoutine` → `from('routines')`
CRUD · `listRoutineInstances`/`getRoutineHistory` → `from('routine_instances')` ·
**`resolveRoutineInstance` → `rpc('resolve_routine_instance', { p_instance_id, p_status })`** —
one call for complete / Do Later / Reschedule / Skip Today, matching the single
backend entry point.

### `lib/data/wellness.ts`
`getWellnessEntry` → `from('wellness_entries')` · **`logWellness` →
`rpc('log_wellness', { p_metric, p_amount, p_date })`** (upsert-safe) ·
`getWellnessScore` → `rpc('wellness_score')` · `listWellnessScores` →
`from('wellness_scores')` (the view) · `getWellnessGoals`/`updateWellnessGoals` →
`from('wellness_goals')` · `getWellnessRisk`, `getWellnessInsight`,
`getOneThingToday` stay client-side.

### `lib/data/profile.ts`
`getProfile`/`updateProfile`/`completeOnboarding` → `from('profiles')`
(**never send `role` or `is_blocked`** — a database trigger rejects them) ·
`requestAccountDeletion`/`cancelAccountDeletion` → the matching RPCs ·
`listGoals`/`createGoal`/`updateGoal`/`deleteGoal` → `from('goals')` ·
`getParentSettings`/`updateParentSettings` → `from('parent_accountability_settings')` ·
`uploadAvatar` → `supabase.storage.from('avatars').upload(\`${user.id}/${file.name}\`, file)`
then `profiles.update({ avatar_url })`. The 5MB and `image/*` checks already
mirror the bucket's real constraints.

### `lib/data/notifications.ts`, `reviews.ts`, `telegram.ts`, `legal.ts`
`listNotifications`/`markRead`/`markAllRead` → `from('notifications')` ·
`listParentAlerts` → `from('parent_alerts')` (**read-only for the student**) ·
`getReview` → `from('ai_reviews')`, `generateReview` →
`functions.invoke('generate-ai-review')` · `listChat` → `from('ai_chat_messages')`,
**`sendChatMessage` → `functions.invoke('ai-buddy-chat', { body: { review_id, message } })`**
and `BUDDY_REPLIES` is deleted · `getTelegramLink` → `from('telegram_links')`
(the pairing itself happens in the `telegram-webhook` function; the client only
polls) · `getPublishedDocument`/`listVersions` → `from('legal_documents')`,
`publishDocument` → `rpc('publish_legal_document')`.

### `lib/data/admin.ts` — all of it aggregate RPCs, not table reads
`getPlatformKpis` → `rpc('admin_platform_kpis')` · `searchUsers` →
`rpc('admin_search_users')` · `setUserBlocked` → `rpc('admin_set_user_blocked')` ·
**`listApiKeys` → `from('admin_api_keys_public')`** (the redacted view; the table
has no client grant) · `addApiKey` → `rpc('add_api_key')`, which returns the
redacted row · `listSlashCommands` → `rpc('admin_slash_command_usage')` (usage is
derived) · **`subscribeActivity` →
`supabase.channel('activity').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity_events' }, cb)`** —
already shaped as a subscription returning an unsubscribe function, so only the
body changes.

`getAnalytics` has **no backend counterpart yet** — see open issue 3.

### Also for Phase 3
- Replace `lib/state/use-fixture-data.ts` with TanStack Query. The three-field
  result (`data`/`loading`/`error`) plus `reload` maps onto `useQuery`, and the
  first-load-only loading behaviour is `isPending` vs `isFetching`.
- Delete `lib/data/store.ts`, `lib/data/ids.ts`, `lib/data/latency.ts` and the
  fixture credentials in `auth.ts`. Keep `lib/data/wellness-score.ts` — it
  mirrors the database function and is used for optimistic display.
- The `?state=` switcher and `ScreenStateSwitcher` should be gated behind
  `NODE_ENV !== 'production'` before any public deploy.

---

## 7. Open issues

1. **No real-browser verification.** jsdom cannot evaluate media queries or
   layout, so the mobile layout is verified structurally (both navs present,
   breakpoint rules present in the stylesheet) rather than visually. Phase 3's
   Playwright work should screenshot every screen at 390×844 and at desktop
   width before Phase 4 sign-off.
2. **No visual-regression baseline.** Pixel-closeness to the prototype was
   achieved by using its tokens and porting its components, not by diffing
   renders. Worth adding once a browser is in the loop.
3. **`getAnalytics()` has no backend counterpart.** The Analytics and Insights
   charts are fixture-only. Phase 1 provides `admin_platform_kpis()` for point-
   in-time figures but nothing time-series. Phase 3 needs either a new
   admin-only aggregate RPC over `activity_events` or a documented decision to
   compute the series client-side from a raw `activity_events` query. **This is
   the one place a Phase 2 screen assumes a capability Phase 1 does not
   provide** — flagged here per §1.5 of the brief.
4. **Session state is in-memory.** There is no persistence across a hard reload
   because there is no real auth yet; Supabase's session handling replaces this
   wholesale in Phase 3.
5. **`session_events` is never written.** Phase 1 added the table so "avg
   session" is measured rather than estimated, and the admin screen reads the
   figure — but nothing opens or closes a session row yet. Phase 3 should write
   one on app focus and close it on unload/idle.
6. **The Telegram transcript is presentational.** It mirrors what the deployed
   webhook replies but is not driven by it; there is no Phase 3 counterpart to
   swap, only a decision about whether to keep it.
7. **Legal copy is still placeholder**, carried forward from Phase 1.

---

## 8. File inventory

```
app/                          25 routes (13 user, 9 admin, landing, 404, error)
components/
  core/      Button IconButton Card Chip Badge Field Toggle Modal
             ConfirmDialog Tabs TabPanel Menu
  data/      StatCard ProgressRing ProgressBar LineChart Sparkline Heatmap
  app/       AppShell NavItem StudentPage AdminPage RouteGuard ErrorBoundary
             TaskItem ScheduleRow StatRow SectionHeader BuddyPanel UpsellCard
  states/    LoadingState EmptyState ErrorState SuccessState ScreenStates
             + copy.ts (the handoff's own state copy)
  screens/   13 user + 9 admin
lib/
  data/      auth tasks routines wellness profile notifications reviews
             telegram legal admin + store, ids, latency, wellness-score
  schemas/   every Zod schema
  state/     session, toast, screen-state, use-fixture-data
  types/     database.ts (GENERATED from the migrations)
  utils/     date
styles/      globals.css + tokens/ (copied verbatim from the design system)
public/      9 fonts, 13 PNGs
scripts/     generate-types.mjs, local-db.sh, supabase-shim.sql
tests/       ui/ (5 files), a11y/ (2), db/ (5, Phase 1), unit/ (2, Phase 1)
```

---

## 9. Completion checklist

- [x] Repository inspected; **Phase 1 backend untouched** (no file under `supabase/` and no Phase 1 test changed; only shared build infra)
- [x] All 22 screens built, each with all 5 states, both breakpoints
- [x] Design system source adapted and in use; **tokens copied verbatim, not re-guessed** (enforced by a zero-hex-literal test)
- [x] Fixture data layer built with signatures matching the real RPC/table shapes; every screen genuinely interactive against it
- [x] Component/screen/app-level completeness: routing, guards, 404, error boundaries, toasts, confirmation dialogs, permission-denied and not-found states
- [x] Responsive and accessibility requirements implemented — with the real-browser limit stated in open issue 1
- [x] Every form has a matching, tested Zod schema
- [x] Tests actually executed: **626 passed, 0 failed** (341 new), with 4 real bugs found and fixed
- [x] `tsc --noEmit` clean; `next lint` clean; `next build` compiles 25 routes
- [x] **No live Supabase call anywhere in frontend code** — verified by grep: zero imports of `@supabase/supabase-js`, zero `fetch`/`XHR`/`WebSocket`, zero `process.env` reads outside the data-layer stub boundary; every `supabase.*` string in `app/`, `components/` and `lib/` is inside a `PHASE 3 MAP` comment

**Phase 2 is complete.** No Supabase integration was implemented and no Phase 3
work was started.
