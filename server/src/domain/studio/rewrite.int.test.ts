import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { studioBrand } from '../../../test/fixtures/studio/setup.ts';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp } from '../../test-app.ts';
import { mockAi } from '../../ai/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { copiesOf } from '../publish/fit.ts';
import { getRun, startGenerate } from './runs.ts';

let t: TestDb;
let stop: () => Promise<void>;
const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
const settle = async (brand: string, runId: string) => {
  for (let i = 0; i < 200; i++) {
    if ((await withBrand(brand, (tx) => getRun(tx, brand, runId))).state !== 'running') return;
    await new Promise((x) => setTimeout(x, 50));
  }
  throw new Error('run did not finish');
};

beforeAll(async () => { t = await testDb(); stop = await launchTestWorkflows(t); });
afterAll(async () => { await stop(); await t.close(); });
afterEach(() => mockAi.reset());

async function draftOf() {
  const s = await studioBrand(t, { formats: ['image'], languages: ['en', 'ne'] });
  mockAi.queue({ copies: [{ language: 'en', sentences: [{ text: 'A warm shawl at NPR 4,000.', claim: true, factIds: [s.price.id] }, { text: 'Made in Nepal.', claim: false }], hashtags: ['shawl'], cta: 'Order today' }], slides: [{ headline: 'Pashmina' }] });
  await settle(s.brand, (await startGenerate(s.brand, s.itemIds, s.facts)).runId);
  const id = (await t.adminQuery(`select id from studio_drafts where brand_id = $1`, [s.brand]))[0]!.id as string;
  return { s, id, base: `/brands/${s.brand}/studio/drafts/${id}` };
}

describe('studio: variants, rewrite actions and the brief panel', () => {
  it('keeps a per-channel variant with its own limits, posts it on that channel, and reads the brief panel', async () => {
    const { s, id, base } = await draftOf();
    const view = await call('GET', base);
    expect(view.body.limits).toEqual([{ channel: 'instagram', captionLimit: 2200, hashtagLimit: 30 }]);
    expect(view.body.brief.item).toMatchObject({ idea: 'Idea 0', cta: 'Visit us' });
    const ok = await call('PATCH', base, { variants: [{ channel: 'instagram', language: 'en', sentences: [{ text: 'Warm shawls, NPR 4,000.', claim: true, factIds: [s.price.id] }], hashtags: ['shawl', 'nepal'], cta: 'Shop now' }] });
    expect(ok.status).toBe(200);
    expect(ok.body.version.version).toBe(2);
    expect(ok.body.content.variants).toHaveLength(1);
    expect(ok.body.claims.some((c: any) => c.where === 'caption en @instagram' && c.kind === 'price' && c.backed)).toBe(true);
    // The variant is what the channel posts; the master stays for the rest.
    const content = ok.body.content;
    expect(copiesOf(content, 'instagram')[0]).toMatchObject({ caption: 'Warm shawls, NPR 4,000.', cta: 'Shop now' });
    expect(copiesOf(content, 'facebook')[0]).toMatchObject({ caption: 'A warm shawl at NPR 4,000. Made in Nepal.', cta: 'Order today' });
    // A variant is judged on its own limits: a caption over Instagram's 2200 characters blocks.
    const long = await call('PATCH', base, { variants: [{ channel: 'instagram', language: 'en', sentences: ['a', 'b', 'c'].map((x) => ({ text: x.repeat(800), claim: false, factIds: [] })), hashtags: [], cta: 'Shop now' }] });
    expect(long.body.findings.some((f: any) => f.check === 'too_long' && f.where === 'caption en @instagram')).toBe(true);
    // A channel the draft does not go to, and a language the brand lacks, are refused.
    expect((await call('PATCH', base, { variants: [{ channel: 'x', language: 'en', sentences: [], hashtags: [], cta: 'a' }] })).status).toBe(400);
    expect((await call('PATCH', base, { variants: [{ channel: 'instagram', language: 'fr', sentences: [], hashtags: [], cta: 'a' }] })).status).toBe(400);
    // A claim with no fact is left out of a variant as of the master.
    const claim = await call('PATCH', base, { variants: [{ channel: 'instagram', language: 'en', sentences: [{ text: 'The best shawl.', claim: true, factIds: [] }, { text: 'Warm.', claim: false, factIds: [] }], hashtags: [], cta: 'Shop' }] });
    expect(claim.body.content.variants[0].sentences.map((x: any) => x.text)).toEqual(['Warm.']);
    expect(claim.body.leftOut.some((l: any) => l.where === '@instagram')).toBe(true);
  });

  it('on an own post proposes no number or claim that neither the person nor a fact stated, however the model labels it', async () => {
    const { id, base } = await draftOf();
    await t.adminQuery(`update studio_drafts set kind = 'own', plan_item_id = null where id = $1`, [id]);
    const ask = (text: string) => {
      mockAi.queue({ sentences: [{ text, claim: false, factIds: [] }], hashtags: [], cta: 'Order today' });
      return call('POST', `${base}/rewrite`, { action: 'warmer', language: 'en' });
    };
    const invented = await ask('A warm shawl, now 50% off.');
    expect(invented.status).toBe(400);
    expect(invented.body.error.message).toContain('50');
    expect((await ask('The best shawl, at NPR 4,000.')).status).toBe(400);
    expect((await ask('A cosy shawl at NPR 4,000, made in Nepal.')).status).toBe(200); // the person's own number stays
  });

  it('makes a priced proposal for each action, saves nothing, and keeps the claim rules', async () => {
    const { s, id, base } = await draftOf();
    mockAi.queue({ sentences: [{ text: 'Warm shawls, NPR 4,000.', claim: true, factIds: [s.price.id] }, { text: 'The best in the world.', claim: true, factIds: [] }], hashtags: ['shawl'], cta: 'Order today' });
    const shorter = await call('POST', `${base}/rewrite`, { action: 'shorter', language: 'en' });
    expect(shorter.status).toBe(200);
    expect(shorter.body).toMatchObject({ action: 'shorter', baseVersion: 1, channel: null, captionLimit: 2200 });
    expect(shorter.body.proposal.sentences.map((x: any) => x.text)).toEqual(['Warm shawls, NPR 4,000.']);
    expect(shorter.body.leftOut).toHaveLength(1);
    expect(Number(shorter.body.cost.npr)).toBeGreaterThan(0);
    expect(mockAi.calls).toHaveLength(2);
    expect(mockAi.calls[1]!.system).toContain('Shorter');
    // Nothing was saved.
    expect((await call('GET', base)).body.version.version).toBe(1);

    mockAi.queue({ sentences: [{ text: 'नेपालमा बनेको ऊनी शाल।', claim: false }], hashtags: [], cta: 'अहिले अर्डर गर्नुहोस्' });
    const tr = await call('POST', `${base}/rewrite`, { action: 'translate', language: 'ne' });
    expect(tr.body).toMatchObject({ language: 'ne', before: null, proposal: { language: 'ne', cta: 'अहिले अर्डर गर्नुहोस्' } });
    expect(mockAi.calls[2]!.system).toContain('native writer');
    // Accepting is an ordinary edit on the version the proposal was made from.
    const accepted = await call('PATCH', base, { copies: [tr.body.proposal], baseVersion: tr.body.baseVersion });
    expect(accepted.status).toBe(200);
    expect(accepted.body.content.copies.map((c: any) => c.language)).toEqual(['en', 'ne']);
    // A rewrite on a version that is no longer current is refused, and so are bad targets.
    expect((await call('POST', `${base}/rewrite`, { action: 'warmer', language: 'en', baseVersion: 1 })).status).toBe(409);
    expect((await call('POST', `${base}/rewrite`, { action: 'warmer', language: 'fr' })).status).toBe(400);
    expect((await call('POST', `${base}/rewrite`, { action: 'warmer', language: 'en', channel: 'x' })).status).toBe(400);
    expect(id).toBeTruthy();
  });
});
