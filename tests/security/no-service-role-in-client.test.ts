import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Final security audit — closes a gap the audit found rather than assumed.
 *
 * `lib/supabase/browser.ts` has claimed since Phase 3 that "this is enforced
 * mechanically rather than by convention" by a test at exactly this path. That
 * test did not exist — the invariant held only because nobody had broken it
 * yet, not because anything would fail if someone did. This is that test.
 *
 * The rule: `SUPABASE_SERVICE_ROLE_KEY` bypasses Row Level Security entirely,
 * so it may be *read* only from code that never ships to a browser — the Edge
 * Functions (which run server-side, not through Next.js at all). Prose in this
 * repo already names the variable in comments explaining why a given file does
 * NOT use it (`lib/supabase/browser.ts`, the admin API-keys route), so the
 * check below matches an actual environment read — `process.env.…` — rather
 * than the bare identifier, which would flag those comments as false positives
 * and teach the next person to ignore this test.
 */
const ROOTS = ['app', 'components', 'lib'];
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs']);
const FORBIDDEN = /process\.env(?:\.SUPABASE_SERVICE_ROLE_KEY|\[['"]SUPABASE_SERVICE_ROLE_KEY['"]\])/;

// This file's own explanation of the rule necessarily contains the string.
const SELF = path.resolve(__dirname, 'no-service-role-in-client.test.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry))) {
      out.push(full);
    }
  }
  return out;
}

describe('service-role key never reaches client-reachable source', () => {
  it('is absent from every file under app/, components/ and lib/', () => {
    const repoRoot = path.resolve(__dirname, '..', '..');
    const offenders: string[] = [];

    for (const root of ROOTS) {
      const dir = path.join(repoRoot, root);
      if (!existsSync(dir)) continue;
      for (const file of walk(dir)) {
        if (path.resolve(file) === SELF) continue;
        const text = readFileSync(file, 'utf8');
        if (FORBIDDEN.test(text)) offenders.push(path.relative(repoRoot, file));
      }
    }

    expect(offenders, 'no client-reachable file may read process.env.SUPABASE_SERVICE_ROLE_KEY').toEqual([]);
  });

  it('is absent from the production client bundle, when one has been built', () => {
    // Best-effort: this repo's own build is not run as part of every test pass
    // (it takes minutes), so this check activates only when `.next` already
    // exists — e.g. after `next build` in CI or a local verification pass. When
    // it does exist, this is the check that actually matters: NEXT_PUBLIC_*
    // values are inlined into these files at build time, so this is the one
    // place a leak would be real rather than theoretical.
    const staticDir = path.resolve(__dirname, '..', '..', '.next', 'static');
    if (!existsSync(staticDir)) return;

    // The compiled bundle never contains `process.env.…` syntax — Next.js
    // inlines NEXT_PUBLIC_* values and leaves everything else as `undefined`
    // at build time — so a leak here would not match the source-level regex
    // above. This checks for the bare identifier instead: there is no
    // legitimate reason compiled client JavaScript would contain this string
    // at all, inert or otherwise.
    const offenders: string[] = [];
    for (const file of walk(staticDir)) {
      const text = readFileSync(file, 'utf8');
      if (text.includes('SUPABASE_SERVICE_ROLE_KEY')) offenders.push(file);
    }
    expect(offenders, 'SUPABASE_SERVICE_ROLE_KEY must never appear in the built client bundle').toEqual([]);
  });
});
