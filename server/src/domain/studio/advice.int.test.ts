import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { studioBrand } from '../../../test/fixtures/studio/setup.ts';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp } from '../../test-app.ts';
import { mockAi } from '../../ai/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { objectKey, putObject } from '../../storage/index.ts';
import { draftOf, studioReads } from '../approve/studio.ts';
import { enterFact, approvedFacts } from '../knowledge/index.ts';
import { editDraft, getDraft } from './drafts.ts';
import { getRun, startGenerate } from './runs.ts';

let t: TestDb;
let stop: () => Promise<void>;
const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
});
afterAll(async () => {
  await stop();
  await t.close();
});
afterEach(() => mockAi.reset());

const made = async (formats = ['image']) => {
  const s = await studioBrand(t, { formats });
  mockAi.queue({
    copies: [{ language: 'en', sentences: [{ text: 'A warm shawl.', claim: true, factIds: [s.price.id] }], hashtags: [], cta: 'Order today' }],
    slides: [{ headline: 'Pashmina', picture: 'Tea gardens at dawn' }],
  });
  const { runId } = await startGenerate(s.brand, s.itemIds, s.facts);
  for (let i = 0; i < 200; i++) {
    if ((await withBrand(s.brand, (tx) => getRun(tx, s.brand, runId))).state !== 'running') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const id = (await t.adminQuery(`select id from studio_drafts where brand_id = $1`, [s.brand]))[0]!.id as string;
  return { s, id };
};
const addPhoto = async (brand: string) => {
  const key = objectKey(t.tenantId, brand, 'upload', randomUUID(), 'png');
  await putObject(key, new Uint8Array([137, 80, 78, 71]), 'image/png');
  const [src] = await t.adminQuery(`insert into sources (tenant_id, brand_id, kind, uri, mime, checksum, object_key, trust, meta)
    values ($1, $2, 'upload', 'upload:x', 'image/png', 'x', $3, 'owner', '{"status":"ready"}') returning id`, [t.tenantId, brand, key]);
  const [a] = await t.adminQuery(`insert into assets (tenant_id, brand_id, source_id, kind, name, tags, rights) values ($1, $2, $3, 'photo', 'Tea garden', $4, $5) returning id`,
    [t.tenantId, brand, src.id, ['tea', 'dawn'], JSON.stringify({ licence: 'Owned by the brand' })]);
  return a.id as string;
};

describe('studio checks API', () => {
  it('the view lists claims and the caption limit; an unbacked claim blocks Ready until it is removed', async () => {
    const { s, id } = await made();
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, id, { copies: [{ language: 'en', sentences: [{ text: 'The best shawl.', claim: true, factIds: [s.price.id] }, { text: 'Warm.', claim: false, factIds: [] }], hashtags: [], cta: 'Order today' }] }, s.facts));
    const v = (await call('GET', `/brands/${s.brand}/studio/drafts/${id}`)).body;
    expect(v.captionLimit).toBe(2200);
    expect(v.claims).toContainEqual(expect.objectContaining({ kind: 'superlative', text: 'best', backed: false, where: 'caption en' }));
    expect(v.findings).toContainEqual(expect.objectContaining({ check: 'unbacked_claim', blocking: true }));
    expect((await call('POST', `/brands/${s.brand}/studio/drafts/${id}/ready`)).status).toBe(409);
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, id, { copies: [{ language: 'en', sentences: [{ text: 'A warm shawl.', claim: true, factIds: [s.price.id] }], hashtags: [], cta: 'Order today' }] }, s.facts));
    const w = (await call('GET', `/brands/${s.brand}/studio/drafts/${id}`)).body;
    expect(w.findings.filter((f: any) => f.check === 'unbacked_claim')).toEqual([]);
  });

  it('suggests alt text through the model, saves nothing, and a photo slide without it blocks Ready', async () => {
    const { s, id } = await made();
    const photo = await addPhoto(s.brand);
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, id, { slides: [{ headline: 'Pashmina', picture: 'Tea gardens at dawn', photoAssetId: photo }] }, s.facts));
    const base = `/brands/${s.brand}/studio/drafts/${id}`;
    expect((await call('GET', base)).body.findings).toContainEqual(expect.objectContaining({ check: 'missing_alt', blocking: true }));
    mockAi.queue({ alt: 'Tea gardens at dawn with low mist.' });
    const r = await call('POST', `${base}/alt/suggest`, { slide: 0 });
    expect(r).toMatchObject({ status: 200, body: { alt: 'Tea gardens at dawn with low mist.', cost: { npr: expect.any(String) } } });
    const sent = JSON.stringify(mockAi.calls[mockAi.calls.length - 1]!.parts);
    expect(sent).toContain('Tea garden'); // the asset name reaches the model
    expect((await call('GET', base)).body.content.slides[0].alt).toBeUndefined();
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, id, { slides: [{ headline: 'Pashmina', picture: 'Tea gardens at dawn', photoAssetId: photo, alt: r.body.alt }] }, s.facts));
    expect((await call('GET', base)).body.findings.filter((f: any) => f.check === 'missing_alt')).toEqual([]);
    expect((await call('POST', `${base}/alt/suggest`, { slide: 5 })).status).toBe(404);
    const plain = await made();
    expect((await call('POST', `/brands/${plain.s.brand}/studio/drafts/${plain.id}/alt/suggest`, { slide: 0 })).status).toBe(400);
  });

  it('the voice check is advice: skipped without voice rules, notes from the model with them, and never in findings', async () => {
    const { s, id } = await made();
    const base = `/brands/${s.brand}/studio/drafts/${id}/voice-check`;
    const none = await call('POST', base);
    expect(none.body).toMatchObject({ notes: [], cost: null, skipped: expect.stringContaining('voice rules') });
    expect(mockAi.calls).toHaveLength(1); // only the generation call
    await withBrand(s.brand, async (tx) => { await enterFact(tx, s.brand, { section: 'voice', field: 'channel_tone', value: 'Warm and plain, no exclamation marks', language: 'en' }); });
    mockAi.queue({ notes: [{ where: 'caption en', note: 'Reads cold; add a greeting.' }] });
    const r = await call('POST', base);
    expect(r.body).toMatchObject({ skipped: null, notes: [{ where: 'caption en', note: 'Reads cold; add a greeting.' }], cost: { npr: expect.any(String) } });
    expect(JSON.stringify(mockAi.calls.at(-1)!.parts)).toContain('Warm and plain');
    const facts = await withBrand(s.brand, (tx) => approvedFacts(tx, s.brand));
    expect((await withBrand(s.brand, (tx) => getDraft(tx, s.brand, id, facts))).findings.some((f) => f.message.includes('Reads cold'))).toBe(false);
  });

  it('Approve reads the same checks: a claim or a missing alt text on a version shows as blocking findings through approve/studio.ts', async () => {
    const { s, id } = await made();
    const photo = await addPhoto(s.brand);
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, id, {
      copies: [{ language: 'en', sentences: [{ text: 'The best shawl.', claim: true, factIds: [s.price.id] }], hashtags: [], cta: 'Order today' }],
      slides: [{ headline: 'Pashmina', photoAssetId: photo }],
    }, s.facts));
    const reads = await studioReads();
    const d = await withBrand(s.brand, (tx) => draftOf(reads, tx, s.brand, id, s.facts));
    expect(d!.findings.filter((f) => f.blocking).map((f) => f.check)).toEqual(expect.arrayContaining(['unbacked_claim', 'missing_alt']));
  });
});
