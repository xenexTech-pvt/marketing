// The asset library: rights states, filters, proof and archive, and what Studio, Approve and Readiness make of them.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp } from '../../test-app.ts';
import { withBrand } from '../../db/tenant.ts';
import { ValidationError } from '../../http/errors.ts';
import { loadEnv } from '../studio/env.ts';
import { attachProof, createAsset, getAsset, libraryAssets, listAssets, setArchived, updateAsset, usableAssets } from './assets.ts';
import { readiness } from './readiness.ts';

let t: TestDb;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

async function upload(brand: string, filename: string, status = 'ready'): Promise<string> {
  const [row] = await t.adminQuery<{ id: string }>(
    `insert into sources (tenant_id, brand_id, kind, uri, mime, checksum, object_key, trust, meta)
     values ($1, $2, 'upload', 'upload:x', 'image/png', 'x', $3, 'owner', $4) returning id`,
    [t.tenantId, brand, `tenant/${t.tenantId}/brand/${brand}/upload/${randomUUID()}.png`, JSON.stringify({ filename, status })],
  );
  return row!.id;
}
const make = async (brand: string, filename: string, i: Partial<Parameters<typeof createAsset>[2]> = {}) =>
  withBrand(brand, async (tx) => createAsset(tx, brand, { sourceId: await upload(brand, filename), kind: 'photo', ...i }));
const lib = (brand: string, f: Parameters<typeof libraryAssets>[2] = {}) => withBrand(brand, (tx) => libraryAssets(tx, brand, f));

describe('asset library', () => {
  it('stores a photo with its name, folder, tags and rights, and reports its rights state', async () => {
    const b = await t.makeBrand();
    const a = await make(b, 'IMG_0042.jpg', {
      name: 'Farm walk photo', folder: 'campaigns', tags: ['farm', ' Farm ', 'summer'],
      rights: { owner: 'Sita Rai', licence: 'Own work', territory: 'Nepal', channels: ['instagram'], paidUse: true, expiresAt: inDays(60) },
    });
    expect(a).toMatchObject({ name: 'Farm walk photo', folder: 'campaigns', tags: ['farm', 'summer'], licensed: true, archivedAt: null, proof: null });
    expect(a.rightsView).toMatchObject({ state: 'ok', blocked: false });
    const plain = await make(b, 'tin.png');
    expect(plain.name).toBe('tin.png'); // the file name until it is named
    expect(plain.rightsView).toMatchObject({ state: 'missing', blocked: true });
  });

  it('counts by state and folder, and filters by folder, state and search', async () => {
    const b = await t.makeBrand();
    await make(b, 'a.jpg', { name: 'Tin front', folder: 'product', tags: ['tin'], rights: { licence: 'Own work', owner: 'Studio Karki' } });
    await make(b, 'b.jpg', { name: 'Farm walk', folder: 'campaigns', rights: { licence: 'Licensed', expiresAt: inDays(10) } });
    await make(b, 'c.jpg', { name: 'Customer photo', folder: 'customer_content', rights: { licence: 'Consent', modelRelease: false } });
    await make(b, 'd.jpg', { name: 'Old stock', folder: 'licensed', rights: { licence: 'Stock', expiresAt: inDays(-3) } });
    await make(b, 'e.jpg', { name: 'No rights yet' });
    const all = await lib(b);
    expect(all.counts).toEqual({
      total: 5, archived: 0,
      byState: { ok: 1, expiring: 1, no_consent: 1, expired: 1, missing: 1 },
      byFolder: { product: 1, campaigns: 1, customer_content: 1, licensed: 1 },
    });
    expect((await lib(b, { state: 'expired' })).items.map((a) => a.name)).toEqual(['Old stock']);
    expect((await lib(b, { folder: 'product' })).items.map((a) => a.name)).toEqual(['Tin front']);
    // The counts cover the whole library, whatever is filtered.
    expect((await lib(b, { state: 'expired' })).counts.total).toBe(5);
    expect((await lib(b, { q: 'karki' })).items.map((a) => a.name)).toEqual(['Tin front']); // owner
    expect((await lib(b, { q: 'TIN' })).items.map((a) => a.name)).toEqual(['Tin front']);
    expect((await lib(b, { q: 'e.jpg' })).items.map((a) => a.name)).toEqual(['No rights yet']); // file name
    expect((await lib(b, { q: 'nothing like it' })).items).toEqual([]);
  });

  it('finds a name typed with look-alike or accented letters', async () => {
    const b = await t.makeBrand();
    await make(b, 'x.jpg', { name: 'Café Thamel', rights: { licence: 'Own work' } });
    await make(b, 'y.jpg', { name: 'Gift box', rights: { licence: 'Own work' } });
    expect((await lib(b, { q: 'cafe' })).items.map((a) => a.name)).toEqual(['Café Thamel']);
    expect((await lib(b, { q: 'gіft' })).items.map((a) => a.name)).toEqual(['Gift box']); // Cyrillic і
  });

  it('records a consent proof, which clears the consent block, and refuses proof that is not a finished upload', async () => {
    const b = await t.makeBrand();
    const a = await make(b, 'anita.jpg', { name: 'Customer photo, Anita', rights: { licence: 'Customer consent', modelRelease: false } });
    expect(a.rightsView.state).toBe('no_consent');
    const proof = await upload(b, 'consent.pdf');
    const done = await withBrand(b, (tx) => attachProof(tx, b, a.id, proof));
    expect(done.proof).toMatchObject({ id: proof });
    expect(done.rights.modelRelease).toBe(true);
    expect(done.rightsView.state).toBe('ok');
    await expect(withBrand(b, (tx) => attachProof(tx, b, a.id, a.sourceId))).rejects.toThrow(ValidationError);
    await expect(withBrand(b, async (tx) => attachProof(tx, b, a.id, await upload(b, 'half.pdf', 'pending')))).rejects.toThrow(/completed upload/);
  });

  it('keeps rights it should not change when a proof is attached to a licensed asset', async () => {
    const b = await t.makeBrand();
    const a = await make(b, 'tin.jpg', { rights: { licence: 'Own work', owner: 'Us' } });
    const done = await withBrand(b, async (tx) => attachProof(tx, b, a.id, await upload(b, 'licence.pdf')));
    expect(done.rights).toEqual({ licence: 'Own work', owner: 'Us' });
  });

  it('archives and restores: out of the lists and out of use, still on record', async () => {
    const b = await t.makeBrand();
    const a = await make(b, 'tin.jpg', { name: 'Tin', rights: { licence: 'Own work' } });
    expect([...(await withBrand(b, (tx) => usableAssets(tx, b))).keys()]).toEqual([a.id]);
    const archived = await withBrand(b, (tx) => setArchived(tx, b, a.id, true));
    expect(archived.archivedAt).not.toBeNull();
    expect(await withBrand(b, (tx) => listAssets(tx, b))).toEqual([]);
    expect((await withBrand(b, (tx) => listAssets(tx, b, { archived: 'all' }))).map((x) => x.id)).toEqual([a.id]);
    expect((await withBrand(b, (tx) => usableAssets(tx, b))).size).toBe(0);
    expect((await lib(b)).counts).toMatchObject({ total: 0, archived: 1 });
    expect((await lib(b, { archived: 'only' })).items.map((x) => x.id)).toEqual([a.id]);
    // Studio still knows the id (a draft may cite it) but will not use it.
    const env = await withBrand(b, (tx) => loadEnv(tx, b));
    expect(env.assetIds.has(a.id)).toBe(true);
    expect(env.usable.has(a.id)).toBe(false);
    expect((await withBrand(b, (tx) => getAsset(tx, b, a.id))).archivedAt).not.toBeNull();
    await withBrand(b, (tx) => setArchived(tx, b, a.id, false));
    expect([...(await withBrand(b, (tx) => usableAssets(tx, b))).keys()]).toEqual([a.id]);
  });

  it('lets Studio pick a licensed photo and refuses an expired, unlicensed or unconsented one', async () => {
    const b = await t.makeBrand();
    const good = await make(b, 'a.jpg', { rights: { licence: 'Own work', expiresAt: inDays(90) } });
    const soon = await make(b, 'b.jpg', { rights: { licence: 'Own work', expiresAt: inDays(5) } });
    const lapsed = await make(b, 'c.jpg', { rights: { licence: 'Own work', expiresAt: inDays(-1) } });
    const none = await make(b, 'd.jpg');
    const people = await make(b, 'e.jpg', { rights: { licence: 'Own work', modelRelease: false } });
    const env = await withBrand(b, (tx) => loadEnv(tx, b));
    expect([...env.usable.keys()].sort()).toEqual([good.id, soon.id].sort());
    for (const a of [lapsed, none, people]) expect(env.usable.has(a.id)).toBe(false);
  });

  it('stops using an asset the moment its licence ends, so approvals that cite it lapse', async () => {
    const b = await t.makeBrand();
    const a = await make(b, 'a.jpg', { rights: { licence: 'Own work', expiresAt: inDays(20) } });
    const until = (await withBrand(b, (tx) => usableAssets(tx, b))).get(a.id);
    expect(until?.toISOString()).toBe(a.rightsView.expiresAt);
    await withBrand(b, (tx) => updateAsset(tx, b, a.id, { rights: { licence: 'Own work', expiresAt: inDays(-1) } }));
    expect((await withBrand(b, (tx) => usableAssets(tx, b))).has(a.id)).toBe(false);
  });

  it('leaves archived assets out of readiness', async () => {
    const b = await t.makeBrand();
    const a = await make(b, 'logo.png', { kind: 'logo' });
    const gates = async () => (await withBrand(b, (tx) => readiness(tx, b))).gates.map((g) => g.label);
    expect((await gates()).some((g) => /licence of logo\.png/.test(g))).toBe(true);
    await withBrand(b, (tx) => setArchived(tx, b, a.id, true));
    expect((await gates()).some((g) => /licence of logo\.png/.test(g))).toBe(false);
  });
});

describe('asset library routes', () => {
  it('serves the library with filters, attaches proof, archives and restores', async () => {
    const b = await t.makeBrand();
    const P = `/brands/${b}/knowledge`;
    const created = await call('POST', `${P}/assets`, {
      sourceId: await upload(b, 'anita.jpg'), kind: 'photo', name: 'Customer photo, Anita', folder: 'customer_content', tags: ['customer'],
      rights: { owner: 'Anita T.', licence: 'Consent given by message', modelRelease: false, channels: ['instagram'], paidUse: false },
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body.rightsView).toMatchObject({ state: 'no_consent', blocked: true });

    let list = await call('GET', `${P}/library?state=no_consent&folder=customer_content&q=anita`);
    expect(list.body.items.map((a: any) => a.id)).toEqual([id]);
    expect(list.body.counts.byState).toEqual({ no_consent: 1 });

    const proof = await call('POST', `${P}/assets/${id}/proof`, { sourceId: await upload(b, 'consent.pdf') });
    expect(proof.status).toBe(200);
    expect(proof.body).toMatchObject({ rightsView: { state: 'ok' }, proof: { filename: 'consent.pdf' } });

    expect((await call('POST', `${P}/assets/${id}/archive`)).body.archivedAt).toEqual(expect.any(String));
    expect((await call('GET', `${P}/assets`)).body).toEqual([]);
    expect((await call('GET', `${P}/library?archived=only`)).body.items).toHaveLength(1);
    expect((await call('POST', `${P}/assets/${id}/restore`)).body.archivedAt).toBeNull();
    expect((await call('GET', `${P}/assets`)).body).toHaveLength(1);
  });

  it('answers 400 for a bad filter or a bad body, and 404 for an unknown asset', async () => {
    const b = await t.makeBrand();
    const P = `/brands/${b}/knowledge`;
    for (const [m, path, body] of [
      ['GET', `${P}/library?state=lost`, undefined], ['GET', `${P}/library?folder=junk`, undefined], ['GET', `${P}/library?archived=maybe`, undefined],
      ['POST', `${P}/assets`, { sourceId: await upload(b, 'a.jpg'), kind: 'photo', folder: 'junk' }],
      ['POST', `${P}/assets/${randomUUID()}/proof`, {}],
    ] as const) expect([m, path, (await call(m, path, body)).status]).toEqual([m, path, 400]);
    for (const [m, path, body] of [
      ['POST', `${P}/assets/${randomUUID()}/archive`, undefined], ['POST', `${P}/assets/${randomUUID()}/restore`, undefined],
      ['POST', `${P}/assets/${randomUUID()}/proof`, { sourceId: randomUUID() }],
    ] as const) expect([m, path, (await call(m, path, body)).status]).toEqual([m, path, 404]);
  });
});
