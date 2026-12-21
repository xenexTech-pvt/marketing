import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp as realApp } from '../../app.ts';
import { withBrand } from '../../db/tenant.ts';
import { createApp } from '../../test-app.ts';
import { audienceSegments, approvedFacts, enterFact, findOrCreateSubject, proposeFacts, readiness } from './index.ts';

let t: TestDb;
const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

describe('products with prices and audience segments', () => {
  it('a product has no price until one is approved; the price is the only one a draft may cite', async () => {
    const brand = await t.makeBrand();
    const P = `/brands/${brand}/knowledge`;
    const made = await call('POST', `${P}/products`, { name: 'Green tea', sku: 'GT-250', language: 'en' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: 'Green tea', sku: 'GT-250', state: 'unknown', price: null, rivals: [] });

    // A price found on a page waits for approval: shown, never citable.
    const [row] = await t.adminQuery<{ id: string }>(
      `insert into sources (tenant_id, brand_id, kind, uri, mime, checksum, object_key, text, trust)
       values ($1, $2, 'page', 'https://tea.example/', 'text/html', 'x', 'k', 'Green tea costs NPR 4500', 'brand_site') returning id`,
      [t.tenantId, brand],
    );
    await withBrand(brand, (tx) =>
      proposeFacts(tx, brand, randomUUID(), [
        { section: 'products', subjectName: 'Green tea', field: 'price', value: 4500, unit: 'NPR', language: 'en', origin: 'stated', sourceId: row!.id, quote: 'Green tea costs NPR 4500', confidence: 0.9 },
      ], [row!.id]),
    );
    const waiting = (await call('GET', `${P}/products`)).body[0];
    expect(waiting).toMatchObject({ state: 'unverified', price: { value: 4500, citable: false, source: { uri: 'https://tea.example/' } } });
    expect((await withBrand(brand, (tx) => approvedFacts(tx, brand, { section: 'products' }))).some((f) => f.field === 'price')).toBe(false);

    // The owner sets it: approved, with an end date, and it can now be cited.
    const set = await call('PUT', `${P}/products/${made.body.id}/price`, { value: 4400, unit: 'NPR', language: 'en', expiresAt: '2099-01-01T00:00:00Z' });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ state: 'verified', price: { value: 4400, unit: 'NPR', citable: true, origin: 'owner', expiresAt: '2099-01-01T00:00:00.000Z' } });
    expect((await withBrand(brand, (tx) => approvedFacts(tx, brand, { section: 'products' }))).find((f) => f.field === 'price')?.value).toBe(4400);
    expect((await call('PUT', `${P}/products/${randomUUID()}/price`, { value: 1, unit: 'NPR', language: 'en' })).status).toBe(404);
  });

  it('only an Approver or Owner may set a price, through either route', async () => {
    const brand = await t.makeBrand();
    const as = (role: 'editor' | 'approver') =>
      realApp(async () => ({ tenantId: t.tenantId, userId: role, email: `${role}@example.test`, name: role, isOwner: false, brandRoles: { [brand]: role } }));
    const send = (a: ReturnType<typeof realApp>, method: string, path: string, body: unknown) =>
      a.request(`/api/brands/${brand}/knowledge${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const editor = as('editor');
    const product = await (await send(editor, 'POST', '/products', { name: 'Shawl', language: 'en' })).json() as { id: string };
    expect((await send(editor, 'PUT', `/products/${product.id}/price`, { value: 100, unit: 'NPR', language: 'en' })).status).toBe(403);
    expect((await send(editor, 'POST', '/facts', { section: 'products', subjectId: product.id, field: 'price', value: 100, unit: 'NPR', language: 'en' })).status).toBe(403);
    expect((await send(as('approver'), 'PUT', `/products/${product.id}/price`, { value: 100, unit: 'NPR', language: 'en' })).status).toBe(200);
    expect((await send(editor, 'POST', '/facts', { section: 'products', subjectId: product.id, field: 'price', value: 120, unit: 'NPR', language: 'en' })).status).toBe(403);
  });

  it('segments reach Plan only once approved, and readiness says what blocks each stage', async () => {
    const brand = await t.makeBrand();
    const P = `/brands/${brand}/knowledge`;
    const before = await call('GET', `${P}/readiness`);
    const drafting = before.body.stages.find((s: any) => s.key === 'drafting');
    expect(drafting.blocked).toBe(true);
    expect(drafting.reasons[0].fixPath).toContain(`/app/b/${brand}/brand/review?section=products`);
    expect(before.body.stages.map((s: any) => s.key)).toEqual(['drafting', 'approving', 'publishing']);

    const seg = await withBrand(brand, (tx) => findOrCreateSubject(tx, brand, 'segment', 'Gift buyers'));
    expect((await call('GET', `${P}/segments`)).body).toEqual({ items: [], waiting: 0 });
    const enter = (field: string, value: string | string[]) =>
      withBrand(brand, (tx) => enterFact(tx, brand, { section: 'audience', subjectId: seg.id, field, value, language: 'en' }));
    await enter('description', 'People buying tea as a gift');
    await enter('pains', 'Cannot tell which tea is fresh');
    await enter('channels', ['Facebook']);
    const list = (await call('GET', `${P}/segments`)).body;
    expect(list.items).toEqual([expect.objectContaining({ name: 'Gift buyers', description: 'People buying tea as a gift', pains: ['Cannot tell which tea is fresh'], channels: ['Facebook'] })]);
    expect((await withBrand(brand, (tx) => audienceSegments(tx, brand))).items).toHaveLength(1);
    expect((await withBrand(brand, (tx) => readiness(tx, brand))).stages).toHaveLength(3);
  });
});
