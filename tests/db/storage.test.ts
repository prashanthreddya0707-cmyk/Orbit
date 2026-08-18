import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asAnon, asUser, closeDb, createUser, db, expectDenied,
  expectNoRowsAffected, rebuildSchema, truncateAll, uuid,
} from '../helpers/db';

// §8 / §13 — the avatars bucket. The property that matters is that the write
// policies pin the first path segment to the caller's own id, so one student
// cannot write into (or delete out of) another's folder.

const OWNER = uuid(1);
const INTRUDER = uuid(2);
const BLOCKED = uuid(3);

const upload = (userId: string, path: string) => (c: { query: Function }) =>
  c.query(
    `insert into storage.objects (bucket_id, name, owner) values ('avatars', $1, $2)`,
    [path, userId],
  );

beforeAll(async () => {
  rebuildSchema();
  await truncateAll();
  await db().query(`delete from storage.objects`);
  await createUser({ id: OWNER, email: 'owner@orbit.dev', fullName: 'Owner' });
  await createUser({ id: INTRUDER, email: 'intruder@orbit.dev', fullName: 'Intruder' });
  await createUser({ id: BLOCKED, email: 'blocked@orbit.dev', fullName: 'Blocked', blocked: true });
}, 120_000);

afterAll(closeDb);

describe('bucket configuration', () => {
  it('exists, is public-read, and is limited to images under 5MB', async () => {
    const { rows } = await db().query(
      `select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'`);
    expect(rows).toHaveLength(1);
    expect(rows[0].public).toBe(true);
    expect(Number(rows[0].file_size_limit)).toBe(5 * 1024 * 1024);
    expect(rows[0].allowed_mime_types).toContain('image/png');
    expect(rows[0].allowed_mime_types.every((m: string) => m.startsWith('image/'))).toBe(true);
  });

  it('is the only bucket — nothing else belongs in object storage', async () => {
    const { rows } = await db().query(`select id from storage.buckets`);
    expect(rows.map((r) => r.id)).toEqual(['avatars']);
  });
});

describe('write access is scoped to the caller’s own folder', () => {
  it('lets a student upload under their own id', async () => {
    await asUser(OWNER, async (c) => {
      const result = await upload(OWNER, `${OWNER}/avatar.png`)(c);
      expect(result.rowCount).toBe(1);
    });
  });

  // The core of §8: a hidden upload button is not security.
  it('refuses an upload into another student’s folder', async () => {
    const err = await expectDenied(
      asUser(INTRUDER, (c) => upload(INTRUDER, `${OWNER}/stolen.png`)(c)),
    );
    expect(err.code).toBe('42501');
  });

  it('refuses an upload at the bucket root, which belongs to nobody', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) => upload(OWNER, 'loose-file.png')(c)),
    );
    expect(err.code).toBe('42501');
  });

  it('refuses an upload from an unauthenticated visitor', async () => {
    const err = await expectDenied(
      asAnon((c) => upload(OWNER, `${OWNER}/anon.png`)(c)),
    );
    expect(err.code).toBe('42501');
  });

  it('refuses an upload from a blocked account', async () => {
    const err = await expectDenied(
      asUser(BLOCKED, (c) => upload(BLOCKED, `${BLOCKED}/blocked.png`)(c)),
    );
    expect(err.code).toBe('42501');
  });
});

describe('read access', () => {
  beforeAll(async () => {
    await db().query(
      `insert into storage.objects (bucket_id, name, owner) values ('avatars', $1, $2)
       on conflict do nothing`, [`${OWNER}/public-avatar.png`, OWNER]);
  });

  it('is public, because profile photos are shown in the UI', async () => {
    const n = await asAnon(async (c) =>
      (await c.query(`select count(*)::int as n from storage.objects where bucket_id = 'avatars'`)).rows[0].n);
    expect(n).toBeGreaterThan(0);
  });
});

describe('delete and update are scoped the same way', () => {
  it('refuses one student deleting another’s avatar', async () => {
    await asUser(INTRUDER, async (c) => {
      await expectNoRowsAffected(
        c.query(`delete from storage.objects where name = $1`, [`${OWNER}/public-avatar.png`]),
      );
    });
    const { rows } = await db().query(
      `select count(*)::int as n from storage.objects where name = $1`, [`${OWNER}/public-avatar.png`]);
    expect(rows[0].n).toBe(1);
  });

  it('refuses one student renaming another’s avatar into their own folder', async () => {
    await asUser(INTRUDER, async (c) => {
      await expectNoRowsAffected(
        c.query(`update storage.objects set name = $1 where name = $2`,
          [`${INTRUDER}/taken.png`, `${OWNER}/public-avatar.png`]),
      );
    });
  });

  it('lets the owner delete their own avatar', async () => {
    await asUser(OWNER, async (c) => {
      const result = await c.query(
        `delete from storage.objects where name = $1`, [`${OWNER}/public-avatar.png`]);
      expect(result.rowCount).toBe(1);
    });
  });
});
