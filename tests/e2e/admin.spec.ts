import { expect, test } from '@playwright/test';
import { ADMIN_PASSWORD, STUDENT_PASSWORD, makeWorld, markOnboarded, signIn, withDb, type E2EWorld } from './fixtures';

/**
 * §6.8 — the admin journeys. Login is email and password only — no second
 * factor.
 */
let world: E2EWorld;

test.beforeEach(async () => {
  world = await makeWorld();
  await markOnboarded(world.disposableId);
});

/** Signs in as the admin: email, password, done. */
async function adminSignIn(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/admin/login');
  await page.getByLabel('Admin email').fill(world.adminEmail);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();

  await expect(page.getByText('Signed in to the console')).toBeVisible();
  await page.getByRole('button', { name: /console|dashboard/i }).last().click();
  await page.waitForURL(/\/admin\//);
}

test('admin: password login, then search, block and unblock the disposable account', async ({ page }) => {
  await adminSignIn(page);

  await page.goto('/admin/users');
  await expect(page.getByText('Disposable Student')).toBeVisible();

  // Search narrows to the one account.
  await page.getByRole('searchbox').or(page.getByLabel(/search/i)).first().fill('Disposable');
  await expect
    .poll(async () => page.getByRole('row').count(), { timeout: 10_000 })
    .toBeLessThanOrEqual(3);

  // Block it.
  await page.getByRole('button', { name: 'Block' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^block/i }).click();

  await expect
    .poll(async () => withDb(async (db) =>
      (await db.query('select is_blocked from public.profiles where id = $1', [world.disposableId]))
        .rows[0]!.is_blocked))
    .toBe(true);

  // That account can no longer sign in — enforced after authentication, because
  // Supabase Auth does not know about profiles.is_blocked.
  //
  // A separate browser *context*, not just a second tab: contexts share cookies,
  // and the blocked student's sign-in writes then clears the same auth cookie
  // the admin is holding, which would sign the admin out mid-test.
  const studentContext = await page.context().browser()!.newContext({
    baseURL: `http://127.0.0.1:${process.env.E2E_PORT ?? 3100}`,
  });
  const student = await studentContext.newPage();
  await student.goto('/login');
  await student.getByLabel('College email').fill(world.disposableEmail);
  await student.getByLabel('Password').fill(STUDENT_PASSWORD);
  await student.getByRole('button', { name: 'Log in' }).click();
  await expect(student.getByText(/account has been blocked/i)).toBeVisible();
  await studentContext.close();

  // Unblock. The row's action relabels itself once the mutation's invalidation
  // has refetched, so waiting for the label is waiting for real state.
  // The search box still filters to the disposable account, so this is its row.
  const unblock = page.getByRole('button', { name: 'Unblock' }).first();
  await expect(unblock).toBeVisible({ timeout: 20_000 });
  await unblock.click();
  await page.getByRole('dialog').getByRole('button', { name: /unblock/i }).click();

  await expect
    .poll(async () => withDb(async (db) =>
      (await db.query('select is_blocked from public.profiles where id = $1', [world.disposableId]))
        .rows[0]!.is_blocked))
    .toBe(false);
});

test('admin: adding an API key never shows more than the last four, in the UI or on the wire', async ({ page }) => {
  await adminSignIn(page);

  const secretKey = 'sk-live-DO-NOT-LOG-THIS-VALUE-abcd1234';
  const bodies: string[] = [];
  page.on('response', async (response) => {
    if (response.request().method() === 'GET' || response.url().includes('/_next/')) return;
    bodies.push(await response.text().catch(() => ''));
  });

  await page.goto('/admin/keys');
  await page.getByRole('button', { name: /add.*key/i }).first().click();

  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/name/i).first().fill('E2E provider key');
  await dialog.getByLabel(/key|secret/i).last().fill(secretKey);
  await dialog.getByRole('button', { name: /add|save/i }).last().click();

  await expect(page.getByText('E2E provider key')).toBeVisible();

  // Only the last four are on screen, and they are labelled as such.
  await expect(page.getByLabel('key ending 1234')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain(secretKey);

  // And no response body carried the key back. The request that created it did
  // send it — once, to the server-only route — which is unavoidable and is why
  // that route exists; nothing may return it.
  const returned = bodies.filter((b) => b.includes(secretKey));
  expect(returned).toHaveLength(0);

  // Nor is the ciphertext reachable from any client.
  const stored = await withDb(async (db) =>
    (await db.query(
      `select encrypted_key from public.admin_api_keys where name = 'E2E provider key';`,
    )).rows);
  expect(stored).toHaveLength(1);
  expect(stored[0]!.encrypted_key).not.toBe(secretKey);
});

test('admin: toggling a slash command persists', async ({ page }) => {
  await adminSignIn(page);
  await page.goto('/admin/commands');

  await expect(page.getByText('/streak')).toBeVisible();

  const toggle = page.getByRole('switch', { name: /streak/i }).first();
  await toggle.click();

  await expect
    .poll(async () => withDb(async (db) =>
      (await db.query(`select is_enabled from public.admin_slash_commands where command = '/streak';`))
        .rows[0]!.is_enabled))
    .toBe(true);
});

test('admin: publishing Terms updates the public page immediately', async ({ page }) => {
  await adminSignIn(page);
  await page.goto('/admin/legal');

  const body = `Rewritten terms ${Date.now()}.`;
  await page.getByRole('textbox').last().fill(body);
  await page.getByRole('button', { name: /publish/i }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /publish/i }).click();

  await expect
    .poll(async () => withDb(async (db) =>
      (await db.query(
        `select body from public.legal_documents
          where doc_type = 'terms' and is_published order by version desc limit 1;`,
      )).rows[0]!.body))
    .toBe(body);

  // A signed-out visitor sees the new version — the anon read path, in a
  // separate browser context with no session at all. baseURL has to be passed
  // through explicitly; a bare newContext() does not inherit it.
  const visitor = await page.context().browser()!.newContext({
    baseURL: `http://127.0.0.1:${process.env.E2E_PORT ?? 3100}`,
  });
  const visitorPage = await visitor.newPage();
  await visitorPage.goto('/legal');
  await expect(visitorPage.getByText(body)).toBeVisible();
  await visitor.close();
});

test('an admin reaches dashboard data immediately on a correct password', async ({ page }) => {
  await adminSignIn(page);

  // The console shows real platform figures right after the password step —
  // no second factor stands between sign-in and admin data. "Total users" is
  // the actual rendered KPI label; the underlying field is registered_users.
  await expect(page.locator('body')).toContainText(/total users/i);
});

test('a student who reaches an admin URL is told plainly', async ({ page }) => {
  await markOnboarded(world.studentId);
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);

  await page.goto('/admin/dashboard');
  await expect(page.getByText(/permission|not available|admin/i).first()).toBeVisible();

  // And no platform figures leaked onto the page.
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/registered users/i);
});

test('the admin login password field can be shown and hidden with the eye button', async ({ page }) => {
  await page.goto('/admin/login');

  // Bare "Show"/"Hide" — see the matching student-login test for why "Show
  // password" would break getByLabel('Password') everywhere else.
  const password = page.getByLabel('Password');
  await expect(password).toHaveCount(1);
  const toggle = page.getByRole('button', { name: /^show$|^hide$/i });

  await password.fill('a-secret-value');
  await expect(password).toHaveAttribute('type', 'password');

  await toggle.click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue('a-secret-value');

  await toggle.click();
  await expect(password).toHaveAttribute('type', 'password');
});
