import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { mockAi } from '../../ai/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { approveFact, enterFact } from '../knowledge/index.ts';
import { fetchGuard } from '../sources/fetch.ts';
import { createApp } from '../../test-app.ts';

const PROOF = 'We deliver to Pokhara in 3 to 5 days';
const HOME = `<!doctype html><html><head><title>Pahad Tea, hand-picked Ilam tea</title><meta name="viewport" content="width=device-width">
<meta name="description" content="Hand-picked Ilam tea from the hills, packed in Kathmandu and delivered to your door across Nepal every week."></head>
<body><h1>Pahad Tea</h1><p>${PROOF}.</p><img src="/a.jpg"><a href="/about">About</a> <a href="/missing">Old page</a></body></html>`;
const ABOUT = `<html><head><meta name="viewport" content="width=device-width"></head><body><h1>About</h1><a href="/gone">A page that no longer exists</a></body></html>`;

let t: TestDb;
let stop: () => Promise<void>;
let server: Server;
let brand: string;
let factId: string;
const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) };
};

beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
  server = createServer((req, res) => {
    const html = (b: string) => res.writeHead(200, { 'content-type': 'text/html' }).end(b);
    if (req.url === '/') return html(HOME);
    if (req.url === '/about') return html(ABOUT);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  fetchGuard.resolve = async () => [{ address: '127.0.0.1', family: 4 }];
  fetchGuard.isBlocked = () => false;
  fetchGuard.minIntervalMs = 0;
  brand = await t.makeBrand();
  const site = `http://pahad.example:${(server.address() as AddressInfo).port}/`;
  expect((await call('PATCH', `/brands/${brand}`, { website: site })).status).toBe(200);
  factId = await withBrand(brand, async (tx) => {
    const f = await enterFact(tx, brand, { section: 'positioning', field: 'proof', value: PROOF, language: 'en' });
    await approveFact(tx, brand, f.id);
    return f.id;
  });
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await stop();
  await t.close();
});
afterEach(() => mockAi.reset());

describe('SEO and GEO', () => {
  it('audits the site, plans topics from approved facts, checks the facts on the site, logs an answer and sends a brief to Studio', async () => {
    const p = `/brands/${brand}/seo`;
    // Nothing is audited, planned or checked yet; volumes are unknown, not invented.
    const first = (await call('GET', p)).body;
    expect(first).toMatchObject({ audit: null, topics: [], volumeSource: null, stale: false });

    // The audit: free, capped, one at a time.
    const started = await call('POST', `${p}/audits`);
    expect(started.status).toBe(201);
    expect((await call('POST', `${p}/audits`)).status).toBe(409);
    let run = started.body;
    for (let i = 0; i < 100 && run.state === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      run = (await call('GET', `${p}/audits/${started.body.id}`)).body;
    }
    expect(run.state).toBe('completed');
    expect(run.estimate).toEqual({ usd: '0.0000', npr: '0.00' });
    expect(run.pages.map((x: any) => [x.url.replace(/^.*:\d+/, ''), x.status])).toEqual([['/', 200], ['/about', 200], ['/missing', 404]]);
    const kinds = run.issues.map((i: any) => `${i.kind}${i.url}`);
    expect(kinds).toEqual(expect.arrayContaining(['page_error/missing', 'title_missing/about', 'alt_missing/', 'broken_link:/gone/about', 'structured_data_missing/', 'sitemap_missing/']));
    expect(run.issues[0].severity).toBe('high');
    expect(run.brokenLinks).toHaveLength(1);
    expect(run.counts).toMatchObject({ pages: 3, brokenLinks: 1 });
    expect(run.pages[0]).toMatchObject({ images: 1, imagesWithoutAlt: 1 });

    // Topics: a topic resting on an approved fact is kept with its score parts; one that cites nothing approved is dropped.
    const topic = { intent: 'transactional', rationale: 'The site says it delivers to Pokhara', opportunity: null, relevance: 5, feasibility: 4, conversion: 4, effort: 'M' };
    mockAi.queue({ topics: [{ ...topic, topic: 'ilam tea delivery pokhara', factIds: [factId] }, { ...topic, topic: 'best tea in the world', factIds: ['not-a-fact'] }] });
    const made = await call('POST', `${p}/topics/generate`);
    expect(made.status).toBe(200);
    expect(made.body.map((x: any) => x.topic)).toEqual(['ilam tea delivery pokhara']);
    expect(made.body[0]).toMatchObject({ searchVolume: null, score: { relevance: 5, intent: 5, feasibility: 4, conversion: 4, evidence: 1, effort: 'M' } });
    expect(made.body[0].score.score).toBe(Math.round(((5 * 5 * 4 * 4 * 1) / 3125 * 10 / 1.5) * 10) / 10);
    expect(mockAi.calls[0]!.tools).toBeUndefined();

    // GEO check: a quote the page really holds counts; one it does not hold does not.
    mockAi.queue({ items: [{ factId, found: 'yes', pageId: 'p1', quote: PROOF }] });
    expect((await call('POST', `${p}/geo/check`)).body.items[0]).toMatchObject({ found: 'yes', quote: PROOF });
    mockAi.queue({ items: [{ factId, found: 'yes', pageId: 'p1', quote: 'We deliver to Pokhara in 1 day for free' }] });
    expect((await call('POST', `${p}/geo/check`)).body.items[0]).toMatchObject({ found: 'no', quote: null, url: null });

    // The manual log: kept as text, with the shares counted apart.
    const logged = await call('POST', `${p}/answers`, { engine: 'Engine A', prompt: 'Where to buy Ilam tea?', answer: '<b>Pahad Tea</b>', mentioned: true, citedUrls: [`http://pahad.example/x`, 'javascript:alert(1)'], accurate: 'no', answeredOn: '2026-12-14' });
    expect(logged.status).toBe(201);
    expect(logged.body.citedUrls).toEqual(['http://pahad.example/x']);

    // A brief from the topic goes to Studio as a website draft, once.
    mockAi.queue({ title: 'Ilam tea delivered to Pokhara', audience: 'Home buyers in Pokhara', sections: [{ heading: 'How delivery works', points: ['Delivery takes 3 to 5 days'] }, { heading: 'Ordering', points: ['Order online'] }] });
    const brief = await call('POST', `${p}/topics/${made.body[0].id}/brief`);
    expect(brief.status).toBe(201);
    expect((await call('POST', `${p}/topics/${made.body[0].id}/brief`)).status).toBe(409);
    const sent = await call('POST', `${p}/briefs/${brief.body.id}/studio`);
    expect(sent.status).toBe(200);
    expect((await call('POST', `${p}/briefs/${brief.body.id}/studio`)).status).toBe(409);
    const draft = await call('GET', `/brands/${brand}/studio/drafts/${sent.body.draftId}`);
    expect(draft.status).toBe(200);
    expect(draft.body).toMatchObject({ channel: 'website', planItem: null, draft: { kind: 'post', status: 'draft', planItemId: null } });

    const after = (await call('GET', p)).body;
    expect(after.topics[0].brief).toMatchObject({ id: brief.body.id, draftId: sent.body.draftId });
    expect(after.geo.shares).toEqual({ answers: 1, mentioned: 1, cited: 0, judged: 1, accurate: 0 });
    expect(after.geo.check.items[0].found).toBe('no');
  }, 60_000);
});
