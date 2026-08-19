import { existsSync, mkdirSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ADMIN_PASSWORD, STUDENT_PASSWORD, makeWorld, markOnboarded, signIn, withDb, type E2EWorld } from './fixtures';

/**
 * §6.8's visual pass — every screen captured in a real browser at both
 * breakpoints, which is what closes Phase 2's open "not visually verified in a
 * real browser" item.
 *
 * The screenshots are artefacts for a human to look at; the assertions are what
 * a machine can check. Two things are asserted rather than eyeballed:
 *
 *   1. Nothing overflows horizontally. A layout that spills sideways on a 390px
 *      phone is the single most common responsive failure and it is invisible in
 *      jsdom, which has no layout engine at all — this is precisely the gap
 *      Phase 2 could not close.
 *   2. The two layouts are genuinely different, not merely both present in the
 *      markup. The mobile nav is a bottom bar and the desktop nav is a sidebar,
 *      so their bounding boxes are compared directly.
 */
const SHOTS = 'test-results/screenshots';

const STUDENT_ROUTES = [
  '/', '/signup', '/login', '/setup', '/dashboard', '/planner', '/routines',
  '/wellness', '/review', '/notifications', '/telegram', '/profile', '/legal',
];

const ADMIN_ROUTES = [
  '/admin/login', '/admin/dashboard', '/admin/analytics', '/admin/realtime',
  '/admin/insights', '/admin/users', '/admin/keys', '/admin/commands', '/admin/legal',
];

let world: E2EWorld;

function totp(secret: string, atMs = Date.now()): string {
  const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const char of secret.toUpperCase().replace(/=+$/, '')) {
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

test.beforeAll(() => {
  if (!existsSync(SHOTS)) mkdirSync(SHOTS, { recursive: true });
});

test.beforeEach(async () => {
  world = await makeWorld();
  await markOnboarded(world.studentId);

  // Enough real data that every screen has something to lay out. An empty
  // screen would make the visual pass a check of the empty states only.
  await withDb(async (db) => {
    await db.query(
      // completed_at is required alongside status 'done' by a CHECK constraint —
      // the same pairing completeTask() writes.
      `insert into public.tasks (user_id, title, task_date, scheduled_time, tag, priority, status, source, completed_at)
       values ($1,'Morning workout',current_date,'07:00','Wellness','Normal','done','manual', now()),
              ($1,'DBMS assignment',current_date,'11:00','Career','High','todo','manual', null),
              ($1,'Study group',current_date,'14:00','Career','Normal','todo','manual', null),
              ($1,'Read 20 pages',current_date,'20:00','Health','Low','todo','manual', null);`,
      [world.studentId],
    );
    await db.query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes,
                                    current_streak, best_streak, is_active)
       values ($1,'Morning workout','daily','07:00',30,12,21,true),
              ($1,'8 hrs sleep','daily','23:15',480,4,11,true);`,
      [world.studentId],
    );
    await db.query(
      `insert into public.wellness_entries (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       select $1, d::date, 6.5 + random(), 6, 25, 7200
         from generate_series(current_date - 6, current_date, interval '1 day') d;`,
      [world.studentId],
    );
    await db.query(
      `insert into public.notifications (user_id, type, title, body, read)
       values ($1,'task_missed','DBMS assignment is overdue','Scheduled 11:00 AM.',false),
              ($1,'system','Weekly review is ready','Consistency is up 9%.',true);`,
      [world.studentId],
    );
    await db.query(
      `insert into public.ai_reviews (user_id, kind, period_start, period_end, content)
       values ($1,'daily',current_date,current_date,'You finished 1 of 4 planned items so far today.');`,
      [world.studentId],
    );
    await db.query(
      `insert into public.activity_events (event_type, user_id, summary, detail)
       values ('task_completed',$1,'Task completed: Morning workout','source manual'),
              ('signup',null,'A student signed up',null);`,
      [world.studentId],
    );
  });
});

/** No element may extend past the viewport horizontally. */
async function expectNoHorizontalOverflow(
  page: import('@playwright/test').Page, route: string,
) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;

    // An element inside a scroll container is *supposed* to be wider than the
    // viewport — that is what the container is for. Only elements that push the
    // document itself sideways are defects, so anything with a scrollable
    // ancestor is excluded rather than reported as a false first offender.
    const insideScroller = (el: Element) => {
      let parent = el.parentElement;
      while (parent && parent !== document.body) {
        const overflowX = getComputedStyle(parent).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'hidden') return true;
        parent = parent.parentElement;
      }
      return false;
    };

    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      offenders: Array.from(document.querySelectorAll('body *'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > doc.clientWidth + 1 && !insideScroller(el);
        })
        .slice(0, 5)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${el.tagName.toLowerCase()}.${(el.className || '').toString().slice(0, 30)}` +
            `(right=${Math.round(r.right)})`;
        }),
    };
  });

  expect(
    overflow.scrollWidth,
    `${route} scrolls horizontally by ${overflow.scrollWidth - overflow.clientWidth}px; ` +
      `first offenders: ${overflow.offenders.join(', ') || '(none outside a scroll container)'}`,
  ).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

test('every student screen renders and fits its viewport', async ({ page }, testInfo) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);

  for (const route of STUDENT_ROUTES) {
    await page.goto(route);
    await page.waitForLoadState('networkidle');

    // Something rendered — not a blank page or an error boundary.
    await expect(page.locator('body')).not.toHaveText(/Something went wrong/i);
    expect((await page.locator('body').innerText()).trim().length).toBeGreaterThan(20);

    await expectNoHorizontalOverflow(page, route);

    const name = route === '/' ? 'landing' : route.replace(/\//g, '-').slice(1);
    await page.screenshot({
      path: `${SHOTS}/${testInfo.project.name}-${name}.png`,
      fullPage: true,
    });
  }
});

test('every admin screen renders and fits its viewport', async ({ page }, testInfo) => {
  // Reach aal2 for real, or every admin screen shows the TOTP prompt instead.
  await page.goto('/admin/login');
  await page.getByLabel('Admin email').fill(world.adminEmail);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /haven't set up an authenticator/ }).click();
  const secret = (await page.getByText(/^[A-Z2-7]{16,}$/).textContent())!;
  await page.getByRole('button', { name: /I've added it/ }).click();
  await page.getByLabel('Authenticator code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify and continue' }).click();
  await expect(page.getByText('Signed in to the console')).toBeVisible();

  for (const route of ADMIN_ROUTES) {
    await page.goto(route);
    await page.waitForLoadState('networkidle');

    await expect(page.locator('body')).not.toHaveText(/Something went wrong/i);
    await expectNoHorizontalOverflow(page, route);

    const name = route.replace(/\//g, '-').slice(1);
    await page.screenshot({
      path: `${SHOTS}/${testInfo.project.name}-${name}.png`,
      fullPage: true,
    });
  }
});

test('the two breakpoints are genuinely different layouts', async ({ page }, testInfo) => {
  await signIn(page, world.studentEmail, STUDENT_PASSWORD);
  await page.goto('/dashboard');

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav).toBeVisible();

  const box = (await nav.boundingBox())!;
  const viewport = page.viewportSize()!;

  if (testInfo.project.name === 'mobile') {
    // A bottom bar: full width, short, and sitting at the bottom of the screen.
    expect(box.width).toBeGreaterThan(viewport.width * 0.9);
    expect(box.height).toBeLessThan(viewport.height * 0.25);
    expect(box.y).toBeGreaterThan(viewport.height * 0.6);
  } else {
    // A sidebar: narrow, tall, and pinned to the left.
    expect(box.width).toBeLessThan(viewport.width * 0.35);
    expect(box.height).toBeGreaterThan(viewport.height * 0.5);
    expect(box.x).toBeLessThan(viewport.width * 0.1);
  }
});
