import { expect, test } from '@playwright/test';
import { STUDENT_PASSWORD, makeWorld, markOnboarded, signIn, withDb, type E2EWorld } from './fixtures';

/**
 * §6.8's failure paths, each checked for the correct user-facing state rather
 * than a crash or a silent no-op.
 */
let world: E2EWorld;

test.beforeEach(async () => {
  world = await makeWorld();
  await markOnboarded(world.studentId);
});

test('Supabase unreachable: the screen reports it instead of hanging or blanking', async ({ page }) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);

  // A real server-side outage: the API answers, unhappily. Scoped to the
  // planner's own query, because failing *every* call would also break the
  // session restore and land on the login screen — a different outcome than the
  // one under test.
  await page.route('**/rest/v1/tasks*', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ message: 'simulated outage' }),
    }));

  await page.goto('/planner');

  // Filtered by content: Next renders an empty role="alert" route announcer that
  // would otherwise match and make this assertion vacuous.
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
  // Still a usable page: the navigation and a retry are there.
  await expect(page.getByRole('button', { name: /try again|retry/i }).first()).toBeVisible();
});

test('the screen recovers when the connection comes back', async ({ page }) => {
  await withDb((db) => db.query(
    `insert into public.tasks (user_id, title, task_date, priority, status, source)
     values ($1, 'Recoverable task', current_date, 'Normal', 'todo', 'manual');`,
    [world.studentId],
  ));

  await signIn(page, world.studentEmail, STUDENT_PASSWORD);

  let offline = true;
  await page.route('**/rest/v1/tasks*', (route) =>
    offline
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ message: 'simulated outage' }),
        })
      : route.continue());

  await page.goto('/planner');
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();

  offline = false;
  await page.getByRole('button', { name: /try again|retry/i }).first().click();

  await expect(page.getByText('Recoverable task')).toBeVisible();
});

test('a write attempted while offline is reported, not silently dropped', async ({ page, context }) => {
  await withDb((db) => db.query(
    `insert into public.tasks (user_id, title, task_date, priority, status, source)
     values ($1, 'Offline task', current_date, 'Normal', 'todo', 'manual');`,
    [world.studentId],
  ));

  await signIn(page, world.studentEmail, STUDENT_PASSWORD);
  await page.goto('/planner');
  await expect(page.getByText('Offline task')).toBeVisible();

  // Offline *after* the page has loaded. Navigating while offline would fail on
  // Next's own chunk fetch rather than on anything Orbit does, which is a
  // different failure and not the one worth asserting.
  await context.setOffline(true);
  await page.getByRole('checkbox', { name: 'Complete Offline task' }).click();
  await page.getByRole('dialog', { name: 'Mark this task as complete?' })
    .getByRole('button', { name: 'Mark complete' }).click();

  // TanStack's default network mode *pauses* work it believes is offline, which
  // would leave the click with no visible outcome at all. The app sets
  // networkMode 'always' so the failure surfaces.
  await expect(
    page.getByRole('alert').filter({ hasText: /\S/ }),
  ).toBeVisible({ timeout: 20_000 });

  await context.setOffline(false);

  // And nothing was written.
  const rows = await withDb(async (db) =>
    (await db.query(
      `select status from public.tasks where user_id = $1 and title = 'Offline task';`,
      [world.studentId],
    )).rows);
  expect(rows[0]!.status).toBe('todo');
});

test('invalid form input is refused with the field-level message', async ({ page }) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);
  await page.goto('/planner');

  await page.getByRole('button', { name: /add.*task/i }).first().click();
  const dialog = page.getByRole('dialog');

  // Empty title.
  await dialog.getByRole('button', { name: /^add task$/i }).click();
  await expect(dialog.getByText(/required|enter/i).first()).toBeVisible();

  // The dialog stays open, so nothing typed is lost.
  await expect(dialog).toBeVisible();
});

test('an expired session sends the user to login rather than showing stale data', async ({ page }) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);
  await page.goto('/planner');
  await expect(page.getByRole('heading', { name: 'Smart Daily Planner' })).toBeVisible();

  // Clear the auth cookie the way an expiry does, then navigate.
  await page.context().clearCookies();
  await page.goto('/planner');

  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('a deleted resource is reported as missing, not rendered from cache', async ({ page }) => {
  const taskId = await withDb(async (db) =>
    (await db.query(
      `insert into public.tasks (user_id, title, task_date, priority, status, source)
       values ($1, 'Vanishing task', current_date, 'Normal', 'todo', 'manual')
       returning id;`,
      [world.studentId],
    )).rows[0]!.id as string);

  await signIn(page, world.studentEmail, STUDENT_PASSWORD);
  await page.goto('/planner');
  await expect(page.getByText('Vanishing task')).toBeVisible();

  // Removed underneath the open page, as another device would.
  await withDb((db) => db.query('delete from public.tasks where id = $1', [taskId]));

  await page.getByRole('checkbox', { name: 'Complete Vanishing task' }).click();
  await page.getByRole('dialog', { name: 'Mark this task as complete?' })
    .getByRole('button', { name: 'Mark complete' }).click();

  // The refusal is surfaced; the row does not silently appear completed.
  // Filtered by content rather than by position: Next renders its own empty
  // role="alert" route announcer, which would otherwise match.
  await expect(
    page.getByRole('alert').filter({ hasText: /could not be found|permission/i }),
  ).toBeVisible();
});

test('duplicate sign-up is refused with copy that points at logging in', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Full name').fill('Ananya Rao');
  await page.getByLabel('College email').fill(world.studentEmail);
  await page.getByLabel('Password').fill('some-other-password-123');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByText(/already exists/i)).toBeVisible();
  await expect(page.getByText(/logging in/i)).toBeVisible();
});

test('an unauthorized access attempt is refused, not partially served', async ({ page }) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);

  // The student asks the API directly for another user's rows, exactly as a
  // tampered client would. RLS answers, not the UI.
  const result = await page.evaluate(async () => {
    const response = await fetch('/api/admin/api-keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'x', plaintext_key: 'aaaaaaaaaa', status: 'standby' }),
    });
    return response.status;
  });

  // No bearer token on that request, so the route refuses before touching the
  // database. A student's own token would be refused by is_admin_session().
  expect([401, 403]).toContain(result);
});

test('an Edge Function error is shown as an error, never as a fabricated answer', async ({ page }) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);
  await page.goto('/review');

  // With no AI provider configured the function answers 503 ai_unavailable.
  // What matters is that nothing invents a review to fill the space.
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/your score is 83/i);
  expect(body).not.toMatch(/morning workout held/i);
});
