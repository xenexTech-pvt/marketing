import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { withBrand } from '../../db/tenant.ts';
import { getSettings, setPaused, setSettings } from './settings.ts';

let t: TestDb;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

const set = (brand: string, s: unknown) => withBrand(brand, (tx) => setSettings(tx, brand, s as never));

describe('publish settings', () => {
  it('returns defaults, then what was saved, with an audit event', async () => {
    const a = await t.makeBrand();
    expect(await withBrand(a, (tx) => getSettings(tx, a))).toEqual({ windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false });
    expect(await set(a, { windowStart: 0, windowEnd: 24, maxAttempts: 5 })).toEqual({ windowStart: 0, windowEnd: 24, maxAttempts: 5, minSpacingMinutes: 60, quietDays: [], paused: false });
    expect(await t.adminQuery(`select 1 from audit_events where brand_id = $1 and action = 'publish.settings.set'`, [a])).toHaveLength(1);
  });

  it('refuses a window whose start is not before its end, and maxAttempts outside 1 to 5', async () => {
    const a = await t.makeBrand();
    await expect(set(a, { windowStart: 9, windowEnd: 9, maxAttempts: 3 })).rejects.toThrow(/start before it ends/);
    await expect(set(a, { windowStart: 21, windowEnd: 7, maxAttempts: 3 })).rejects.toThrow(/start before it ends/);
    for (const [s, e] of [[-1, 5], [7, 25], [7.5, 9]]) await expect(set(a, { windowStart: s, windowEnd: e, maxAttempts: 3 })).rejects.toThrow(/windowStart/);
    for (const n of [0, 6, 2.5]) await expect(set(a, { windowStart: 7, windowEnd: 21, maxAttempts: n })).rejects.toThrow(/maxAttempts/);
    expect(await withBrand(a, (tx) => getSettings(tx, a))).toEqual({ windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false });
  });

  it("hides brand B's channels, jobs and settings inside withBrand(A)", async () => {
    const a = await t.makeBrand();
    const b = await t.makeBrand();
    await set(b, { windowStart: 1, windowEnd: 2, maxAttempts: 1 });
    const [ch] = await t.adminQuery(`insert into channels (tenant_id, brand_id, platform, account_name) values ($1, $2, 'x', '@b') returning id`, [t.tenantId, b]);
    await t.adminQuery(
      `insert into publish_jobs (tenant_id, brand_id, draft_id, draft_version, payload_hash, channel_id, scheduled_at, idempotency_key)
       values ($1, $2, uuidv7(), 1, 'h', $3, now(), 'k-b')`,
      [t.tenantId, b, ch.id],
    );
    const seen = await withBrand(a, async (tx) => ({
      settings: await getSettings(tx, a),
      channels: (await tx.execute(sql`select * from channels`)).rows,
      jobs: (await tx.execute(sql`select * from publish_jobs`)).rows,
    }));
    expect(seen).toEqual({ settings: { windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false }, channels: [], jobs: [] });
    // And brand A cannot write a row into brand B.
    await expect(
      withBrand(a, (tx) => tx.execute(sql`insert into channels (brand_id, platform, account_name) values (${b}, 'x', '@sneaky')`)),
    ).rejects.toThrow();
  });

  it('saves spacing and quiet days, keeps what a caller leaves out, and refuses bad values', async () => {
    const a = await t.makeBrand();
    expect(await set(a, { windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 30, quietDays: [6, 0, 6] })).toMatchObject({ minSpacingMinutes: 30, quietDays: [0, 6] });
    expect(await set(a, { windowStart: 8, windowEnd: 20, maxAttempts: 3 })).toMatchObject({ windowStart: 8, minSpacingMinutes: 30, quietDays: [0, 6] });
    await expect(set(a, { windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: -1 })).rejects.toThrow(/minSpacingMinutes/);
    await expect(set(a, { windowStart: 7, windowEnd: 21, maxAttempts: 3, quietDays: [7] })).rejects.toThrow(/quietDays/);
    await expect(set(a, { windowStart: 7, windowEnd: 21, maxAttempts: 3, quietDays: [0, 1, 2, 3, 4, 5, 6] })).rejects.toThrow(/Pause all/);
  });

  it('pauses and resumes with an audit row each, and leaves the other settings alone', async () => {
    const a = await t.makeBrand();
    await set(a, { windowStart: 9, windowEnd: 18, maxAttempts: 2 });
    expect(await withBrand(a, (tx) => setPaused(tx, a, true))).toMatchObject({ paused: true, windowStart: 9 });
    expect(await set(a, { windowStart: 9, windowEnd: 18, maxAttempts: 2 })).toMatchObject({ paused: true });
    expect(await withBrand(a, (tx) => setPaused(tx, a, false))).toMatchObject({ paused: false });
    expect(await t.adminQuery(`select action from audit_events where brand_id = $1 and action in ('publish.pause', 'publish.resume') order by created_at`, [a])).toEqual([{ action: 'publish.pause' }, { action: 'publish.resume' }]);
  });
});
