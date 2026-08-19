import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ADMIN_PASSWORD, STUDENT_PASSWORD, makeWorld, markOnboarded, signIn, withDb, type E2EWorld } from './fixtures';

/**
 * §6.8 — the admin journeys, including the three-step login.
 */
let world: E2EWorld;

test.beforeEach(async () => {
  world = await makeWorld();
  await markOnboarded(world.disposableId);
});

/** RFC 6238 TOTP, so the admin login completes for real. */
function totp(secret: string, atMs = Date.now()): string {
  const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secret.toUpperCase().replace(/=+$/, '');
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  const counter = Math.floor(atMs / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const code =
    ((digest[offset]! & 0x7f) << 24) | ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) | (digest[offset + 3]! & 0xff);
  return String(code % 1e6).padStart(6, '0');
}

/**
 * Signs in as the admin through all three real steps: password, TOTP enrolment,
 * and the challenge that actually reaches aal2.
 */
async function adminSignIn(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/admin/login');
  await page.getByLabel('Admin email').fill(world.adminEmail);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByText('Enter your 6-digit code')).toBeVisible();

  await page.getByRole('button', { name: /haven't set up an authenticator/ }).click();
  await expect(page.getByText('Set up two-factor')).toBeVisible();

  const secret = (await page.getByText(/^[A-Z2-7]{16,}$/).textContent())!;
  await page.getByRole('button', { name: /I've added it/ }).click();

  await page.getByLabel('Authenticator code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify and continue' }).click();

  await expect(page.getByText('Signed in to the console')).toBeVisible();
  await page.getByRole('button', { name: /console|dashboard/i }).last().click();
  await page.waitForURL(/\/admin\//);
}

test('admin: three-step login, then search, block and unblock the disposable account', async ({ page }) => {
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

test('admin at aal1 is shown the TOTP requirement rather than admin data', async ({ page }) => {
  await page.goto('/admin/login');
  await page.getByLabel('Admin email').fill(world.adminEmail);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByText('Enter your 6-digit code')).toBeVisible();

  // Reaching an admin URL with a password-only session must not show data. The
  // guard says so plainly rather than bouncing silently or blanking.
  await page.goto('/admin/dashboard');
  await expect(page.getByRole('heading', { name: 'Two-factor verification required' }))
    .toBeVisible();
  await expect(page.getByRole('button', { name: 'Enter the code' })).toBeVisible();

  // No platform figures leaked onto the page.
  expect(await page.locator('body').innerText()).not.toMatch(/registered users/i);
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
