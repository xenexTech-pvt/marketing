// Brand knowledge screen (S05): a fact that expires voids the approvals of the drafts that cite it, "used in" lists them,
// and re-verifying keeps them citing it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp } from '../../test-app.ts';
import { withBrand } from '../../db/tenant.ts';
import { approvedFacts, enterFact } from '../knowledge/index.ts';
import { destinations } from './decisions.ts';
import { validApproval, type Approval } from './index.ts';
import { routeStudio } from './routes.ts';
import { content, DEST, fakeDestinations, fakeStudio, fakeTenant, hashOf } from './studio.fake.ts';

let t: TestDb;
const studio = fakeStudio();
const real = routeStudio.reads;
beforeAll(async () => {
  Object.assign(destinations, fakeDestinations);
  t = await testDb();
  fakeTenant.id = t.tenantId;
  routeStudio.reads = async () => studio.reads;
});
afterAll(async () => {
  routeStudio.reads = real;
  await t.close();
});

const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};
const gate = (brand: string, draftId: string): Promise<Approval | null> =>
  withBrand(brand, async (tx) => validApproval(tx, brand, draftId, await approvedFacts(tx, brand), studio.reads));
const stateOf = async (brand: string, draftId: string) => (await call('GET', `/brands/${brand}/approve/queue/${draftId}`)).body.state;

async function setup() {
  const brand = await t.makeBrand();
  const until = new Date(Date.now() + 20 * 86_400_000).toISOString();
  const f = await withBrand(brand, (tx) => enterFact(tx, brand, { section: 'identity', field: 'trading_name', value: 'Thamel Shawls', language: 'en', expiresAt: until }));
  const cites = studio.put(brand, { factIds: [f.id], content: content('Thamel Shawls ships free in the Valley') });
  const other = studio.put(brand, { factIds: [] });
  return { brand, f, cites, other };
}

describe('marking a fact expired', () => {
  it('voids the approval of every draft that cites it and no other, and the gate refuses them at once', async () => {
    const { brand, f, cites, other } = await setup();
    for (const d of [cites, other]) expect((await call('POST', `/brands/${brand}/approve/queue/${d.id}/approve`, { payloadHash: hashOf(d), ...DEST })).status).toBe(200);
    expect(await gate(brand, cites.id)).not.toBeNull();

    const r = await call('POST', `/brands/${brand}/knowledge/facts/${f.id}/expire`, { reason: 'The offer ended' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('expired');
    expect(r.body.id).toBe(f.id);

    expect(await gate(brand, cites.id)).toBeNull();
    expect(await stateOf(brand, cites.id)).toBe('invalid');
    expect((await call('GET', `/brands/${brand}/approve/queue/${cites.id}`)).body.stateReason).toBe('A cited fact is no longer approved');
    expect(await gate(brand, other.id)).not.toBeNull();
    expect(await stateOf(brand, other.id)).toBe('approved');
    // and it cannot be approved again while the fact is out
    expect((await call('POST', `/brands/${brand}/approve/queue/${cites.id}/approve`, { payloadHash: hashOf(cites), ...DEST })).status).toBe(409);
  });

  it('refuses a fact that is not approved or already expired, and writes an audit event', async () => {
    const { brand, f } = await setup();
    expect((await call('POST', `/brands/${brand}/knowledge/facts/${f.id}/expire`)).status).toBe(200);
    expect((await call('POST', `/brands/${brand}/knowledge/facts/${f.id}/expire`)).status).toBe(409);
    const changes = (await call('GET', `/brands/${brand}/knowledge/facts/changes`)).body;
    expect(changes.map((c: any) => c.action)).toEqual(expect.arrayContaining(['fact.expire', 'fact.create']));
    expect(changes[0]).toMatchObject({ action: 'fact.expire', label: 'Trading name' });
  });
});

describe('used in', () => {
  it('lists the drafts citing the fact with their approval state, whether or not the fact is approved today', async () => {
    const { brand, f, cites } = await setup();
    await call('POST', `/brands/${brand}/approve/queue/${cites.id}/approve`, { payloadHash: hashOf(cites), ...DEST });
    let u = (await call('GET', `/brands/${brand}/approve/facts/${f.id}/usage`)).body;
    expect(u.drafts.map((d: any) => [d.draftId, d.state])).toEqual([[cites.id, 'approved']]);
    await call('POST', `/brands/${brand}/knowledge/facts/${f.id}/expire`);
    u = (await call('GET', `/brands/${brand}/approve/facts/${f.id}/usage`)).body;
    expect(u.drafts.map((d: any) => [d.draftId, d.state, d.stateReason])).toEqual([[cites.id, 'invalid', 'A cited fact is no longer approved']]);
  });

  it('answers 404 for a fact id of another brand', async () => {
    const { f } = await setup();
    const other = await t.makeBrand();
    expect((await call('GET', `/brands/${other}/approve/facts/${f.id}/usage`)).status).toBe(404);
  });
});

describe('re-verify and extend', () => {
  it('needs the verifier and a future date, names the verifier, and keeps the id so drafts still cite it', async () => {
    const { brand, f, cites } = await setup();
    await call('POST', `/brands/${brand}/knowledge/facts/${f.id}/expire`);
    const url = `/brands/${brand}/knowledge/facts/${f.id}/reverify`;
    const future = new Date(Date.now() + 90 * 86_400_000).toISOString();
    expect((await call('POST', url, { verifier: '  ', confirmed: true, expiresAt: future })).status).toBe(400);
    expect((await call('POST', url, { verifier: 'R. Adhikari', confirmed: false, expiresAt: future })).status).toBe(400);
    expect((await call('POST', url, { verifier: 'R. Adhikari', confirmed: true, expiresAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);

    const r = await call('POST', url, { verifier: 'R. Adhikari', confirmed: true, expiresAt: future });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: f.id, status: 'approved', verifiedBy: 'R. Adhikari', expiresAt: future });
    // the draft cites it again; it needs a fresh approval, since the old one ended with the old fact date
    expect(cites.factIds).toContain(f.id);
    expect((await call('POST', `/brands/${brand}/approve/queue/${cites.id}/approve`, { payloadHash: hashOf(cites), ...DEST })).status).toBe(200);
    expect(await gate(brand, cites.id)).not.toBeNull();
    const changes = (await call('GET', `/brands/${brand}/knowledge/facts/changes`)).body;
    expect(changes[0]).toMatchObject({ action: 'fact.reverify', reason: 'confirmed by R. Adhikari' });
  });
});

describe('counts and the expiring filter', () => {
  it('counts each state, expiring soon among the approved, and filters on it', async () => {
    const brand = await t.makeBrand();
    const day = 86_400_000;
    const mk = (field: string, days: number | null) =>
      withBrand(brand, (tx) => enterFact(tx, brand, { section: 'identity', field, value: `v-${field}`, language: 'en', expiresAt: days === null ? null : new Date(Date.now() + days * day).toISOString() }));
    const soon = await mk('trading_name', 5);
    await mk('legal_name', 200);
    await mk('owner', null);
    const gone = await mk('industry', 40);
    await call('POST', `/brands/${brand}/knowledge/facts/${gone.id}/expire`);
    const c = (await call('GET', `/brands/${brand}/knowledge/facts/counts`)).body;
    expect(c).toMatchObject({ all: 4, approved: 3, expired: 1, expiringSoon: 1, conflicting: 0, unverified: 0 });
    const list = (await call('GET', `/brands/${brand}/knowledge/facts?expiring=true`)).body;
    expect(list.items.map((x: any) => x.id)).toEqual([soon.id]);
    expect((await call('GET', `/brands/${brand}/knowledge/facts?status=expired`)).body.items.map((x: any) => x.id)).toEqual([gone.id]);
  });
});
