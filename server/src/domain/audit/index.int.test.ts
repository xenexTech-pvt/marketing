import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { auditEvents } from '../../db/schema/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { audit, listAudit, verifyAuditChain, verifyBrandChain } from './index.ts';

let t: TestDb;
let brand: string;
beforeAll(async () => {
  t = await testDb();
  brand = await t.makeBrand();
});
afterAll(() => t.close());

const chain = () =>
  withBrand(brand, (tx) =>
    tx.select().from(auditEvents).where(eq(auditEvents.brandId, brand)).orderBy(asc(auditEvents.seq)),
  );

describe('audit', () => {
  it('chains each row to the one before, so changing an old row breaks the chain', async () => {
    for (const action of ['create', 'update', 'archive']) {
      await withBrand(brand, (tx) =>
        audit(tx, { brandId: brand, actor: 'operator', action, objectType: 'brand', objectId: brand, result: 'ok' }),
      );
    }
    const rows = await chain();
    expect(rows).toHaveLength(3);
    expect(rows[0]!.prevHash).toBeNull();
    expect(rows[1]!.prevHash).toBe(rows[0]!.hash);
    expect(verifyAuditChain(rows)).toBe(true);

    await t.adminQuery(`update audit_events set action = 'tampered' where id = $1`, [rows[0]!.id]);
    expect(verifyAuditChain(await chain())).toBe(false);
  });

  it('verifies the brand chain whole, names the first changed row, and filters the list', async () => {
    const other = await t.makeBrand();
    await withBrand(other, async (tx) => {
      await audit(tx, { brandId: other, actor: 'alice', action: 'draft.approve', objectType: 'draft', objectId: 'd1', result: 'ok' });
      await audit(tx, { brandId: other, actor: 'bob', action: 'draft.approve', objectType: 'draft', objectId: 'd2', result: 'denied', reason: 'no grant' });
      await audit(tx, { brandId: other, actor: 'alice', action: 'channel_connect', objectType: 'channel', objectId: 'c1', result: 'failed' });
    });
    expect(await withBrand(other, (tx) => verifyBrandChain(tx, other))).toEqual({ ok: true, checked: 3, brokenAt: null });

    const list = (f: Parameters<typeof listAudit>[3]) => withBrand(other, (tx) => listAudit(tx, other, 200, f));
    expect((await list({ actor: 'alice' })).map((e) => e.action)).toEqual(['channel_connect', 'draft.approve']);
    expect(await list({ action: 'APPROVE' })).toHaveLength(2);
    expect(await list({ action: 'channel_' })).toHaveLength(1);
    expect(await list({ action: '_' })).toHaveLength(1); // the underscore is text, not "any one character"
    expect((await list({ result: 'denied' }))[0]!.reason).toBe('no grant');
    const today = new Date().toISOString().slice(0, 10);
    expect(await list({ from: today, to: today })).toHaveLength(3);
    expect(await list({ to: '2000-01-01' })).toHaveLength(0);
    expect(await list({ from: '2999-01-01' })).toHaveLength(0);

    const [second] = await t.adminQuery<{ id: string }>(
      `select id from audit_events where brand_id = $1 order by seq offset 1 limit 1`, [other]);
    await t.adminQuery(`update audit_events set reason = 'edited' where id = $1`, [second!.id]);
    expect(await withBrand(other, (tx) => verifyBrandChain(tx, other))).toEqual({ ok: false, checked: 3, brokenAt: second!.id });
  });
});
