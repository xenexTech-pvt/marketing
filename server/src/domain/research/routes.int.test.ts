import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp } from '../../test-app.ts';
import { withBrand } from '../../db/tenant.ts';
import { mockAi } from '../../ai/index.ts';
import type { ApprovedFact } from '../../contracts/common.ts';
import { BudgetError, NotFoundError } from '../../http/errors.ts';
import { createCompetitor } from '../brands/index.ts';
import { enterFact } from '../knowledge/index.ts';
import { generateBattlecard } from './battlecard.ts';
import { confirmBrief, createBrief, getBrief } from './briefs.ts';
import { addTarget, listTargets } from './targets.ts';

let t: TestDb;
let stop: () => Promise<void>;
const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (res.status === 204 ? null : await res.json()) as any };
};
const denied = async (id: string) => (await t.adminQuery(`select 1 from audit_events where result = 'denied' and object_id = $1`, [id])).length;

beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
});
afterAll(async () => {
  await stop();
  await t.close();
});

describe('research API', () => {
  it("answers 404 and audits a denied event for brand B's target, battlecard and profile through brand A", async () => {
    const a = await t.makeBrand();
    const b = await t.makeBrand();
    const rival = await withBrand(b, (tx) => createCompetitor(tx, b, { name: 'B rival' }));
    const target = await withBrand(b, (tx) => addTarget(tx, b, { competitorId: rival.id, url: 'https://b-rival.example/' }));
    await t.adminQuery(
      `insert into observations (tenant_id, brand_id, competitor_id, run_id, type, summary, after, url, confidence)
       values ($1, $2, $3, gen_random_uuid(), 'other', 'B only', '{"quote":"b quote text here","sourceId":"x"}', 'https://b-rival.example/', 'low')`,
      [t.tenantId, b, rival.id],
    );

    expect((await call('PATCH', `/brands/${a}/research/targets/${target.id}`, { status: 'paused' })).status).toBe(404);
    expect(await denied(target.id)).toBe(1);
    expect((await call('GET', `/brands/${a}/research/competitors/${rival.id}/battlecard`)).status).toBe(404);
    expect((await call('GET', `/brands/${a}/research/competitors/${rival.id}/profile`)).status).toBe(404);
    expect(await denied(rival.id)).toBe(2);
    expect((await call('GET', `/brands/${a}/research/observations`)).body).toEqual([]);
    expect((await call('GET', `/brands/${a}/research/observations?competitorId=${rival.id}`)).body).toEqual([]);
    expect((await call('GET', `/brands/${b}/research/observations`)).body).toHaveLength(1);
  });

  it('answers 409 with the shared error shape for a run while one is active', async () => {
    const brand = await t.makeBrand();
    const [{ id: runId }] = await t.adminQuery(
      `insert into watch_runs (tenant_id, brand_id, trigger, state) values ($1, $2, 'manual', 'running') returning id`,
      [t.tenantId, brand],
    );
    const second = await call('POST', `/brands/${brand}/research/runs`, {});
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: { code: 'conflict', message: expect.any(String) } });
    expect((await call('GET', `/brands/${brand}/research/runs/${runId}`)).body.state).toBe('running');
    expect((await call('GET', `/brands/${brand}/research/schedule`)).body).toMatchObject({ enabled: false, weekday: 1, hour: 6 });
    expect((await call('PUT', `/brands/${brand}/research/schedule`, { enabled: true, weekday: 2, hour: 7 })).body).toMatchObject({ enabled: true, weekday: 2 });
  });

  it('runs a research brief over HTTP: priced, confirmed, exported as CSV and turned into a campaign', async () => {
    const brand = await t.makeBrand();
    expect((await call('POST', `/brands/${brand}/research/briefs`, { question: 'What do buyers want?', budgetCapNpr: 300 })).status).toBe(400);
    const fact = await call('POST', `/brands/${brand}/knowledge/facts`, { section: 'positioning', field: 'proof', value: 'Hand-woven', language: 'en' });
    expect(fact.status).toBe(201);
    const created = await call('POST', `/brands/${brand}/research/briefs`, { question: 'What do buyers want?', budgetCapNpr: 300 });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ state: 'awaiting_approval', freshnessMonths: 6, budgetCapNpr: '300.00' });
    mockAi.queue({ findings: [{ title: 'Craft', detail: 'd', confidence: 'medium', evidence: ['e1'] }], assumptions: [], limits: [] });
    const started = await call('POST', `/brands/${brand}/research/briefs/${created.body.id}/confirm`);
    expect(started.body.state).toBe('running');
    const read=()=>call('GET','/brands/'+brand+'/research/briefs/'+created.body.id);
    await expect.poll(async()=>(await read()).body.state,{timeout:15000}).toBe('completed');
    const done=await read();
    expect(done.body).toMatchObject({ state: 'completed', findings: [{ id: 'F1', hypothesis: true, confidence: 'low' }] });
    const csv = await app.request(`/api/brands/${brand}/research/briefs/${created.body.id}/export`);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(await csv.text()).toContain('"F1","Craft"');
    const made = await call('POST', `/brands/${brand}/research/briefs/${created.body.id}/campaign`, { objective: 'awareness' });
    expect(made.status).toBe(201);
    expect((await call('GET', `/brands/${brand}/plan/campaigns/${made.body.campaignId}`)).body).toMatchObject({ name: 'What do buyers want?', status: 'draft' });
    expect((await call('POST', `/brands/${brand}/research/briefs/${created.body.id}/campaign`, { objective: 'awareness' })).status).toBe(409);
    mockAi.reset();
  });
});

// Moved here from targets, battlecard and briefs tests: they guard brand isolation, quote checks and the spend cap.
describe('research rules kept from the module tests', () => {
  it("hides brand B's targets inside brand A", async () => {
    const a = await t.makeBrand();
    const b = await t.makeBrand();
    const c = await withBrand(b, (tx) => createCompetitor(tx, b, { name: 'Rival' }));
    await withBrand(b, (tx) => addTarget(tx, b, { competitorId: c.id, url: 'https://rival.example/' }));
    expect(await withBrand(a, (tx) => listTargets(tx, a))).toEqual([]);
    expect(await withBrand(b, (tx) => listTargets(tx, b))).toHaveLength(1);
  });

  it("leaves out an objection whose quote is only in the model's own profile wording, not in a page quote", async () => {
    const brand = await t.makeBrand();
    const rival = await withBrand(brand, (tx) => createCompetitor(tx, brand, { name: 'Rival' }));
    const entry = { kind: 'positioning', text: 'Rated number one in Nepal by every buyer', price: null, quote: 'Hand-woven pashmina shawls from the Himalaya', url: 'https://r.example/', sourceId: rival.id };
    await t.adminQuery(
      `insert into competitor_profiles (tenant_id, brand_id, competitor_id, profile, run_id) values ($1, $2, $3, $4, gen_random_uuid())`,
      [t.tenantId, brand, rival.id, { entries: [entry] }],
    );
    mockAi.queue({
      differ: [], proof: [], responses: [],
      objections: [
        { text: 'They say they are number one', profileQuote: 'Rated number one in Nepal by every buyer' },
        { text: 'They say hand-woven', profileQuote: 'Hand-woven pashmina shawls from the Himalaya' },
      ],
    });
    const card = await generateBattlecard(brand, rival.id, [] as ApprovedFact[]);
    expect((card.body as { objections: { text: string }[] }).objections.map((s) => s.text)).toEqual(['They say hand-woven']);
    expect(card.leftOut).toEqual([{ text: 'They say they are number one', reason: 'no evidence' }]);
    mockAi.reset();
  });

  it("refuses a brief whose estimate is above this month's cap with no model call, and hides it from another brand", async () => {
    const brand = await t.makeBrand();
    const other = await t.makeBrand();
    await withBrand(brand, (tx) => enterFact(tx, brand, { section: 'positioning', field: 'proof', value: 'Hand-woven pashmina', language: 'en' }));
    const b = await withBrand(brand, (tx) => createBrief(tx, brand, { question: 'What do gift buyers worry about?', scope: 'The Valley', budgetCapNpr: 300, freshnessMonths: 6 }));
    await expect(withBrand(other, (tx) => getBrief(tx, other, b.id))).rejects.toBeInstanceOf(NotFoundError);
    await t.adminQuery(`update research_briefs set estimate = '{"usd":"9999.0000","npr":"999999.00"}', budget_cap_npr = 9999999 where id = $1`, [b.id]);
    await expect(confirmBrief(brand, b.id)).rejects.toBeInstanceOf(BudgetError);
    expect(mockAi.calls).toHaveLength(0);
    mockAi.reset();
  });
});
