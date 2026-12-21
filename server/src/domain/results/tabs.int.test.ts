import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { withBrand } from '../../db/tenant.ts';
import { createCompetitor } from '../brands/index.ts';
import { createChannel } from '../publish/index.ts';
import { changedSince, setTags, listTags } from '../research/index.ts';
import { decideOpportunity } from '../research/opportunities.ts';
import { concludeExperiment, createExperiment, listExperiments, startExperiment, twoProportionP } from './experiments.ts';
import { recordManual } from './manual.ts';
import { funnel, recordOutcome } from './outcomes.ts';
import { competitorsTab, costTab } from './tabs.ts';

let t: TestDb;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

const CONTENT = {
  copies: [{ language: 'en', sentences: [{ text: 'Hello', claim: false, factIds: [] }], hashtags: [], cta: 'Visit us' }],
  slides: [{ headline: 'Hello' }], scenes: [], template: 'headline', ratios: ['1:1'], channel: 'instagram',
};

async function draft(brand: string): Promise<string> {
  const [{ id }] = await t.adminQuery(`insert into studio_drafts (tenant_id, brand_id, kind) values ($1, $2, 'static') returning id`, [t.tenantId, brand]);
  await t.adminQuery(`insert into studio_versions (tenant_id, brand_id, draft_id, version, origin, content) values ($1, $2, $3, 1, 'owner', $4)`, [t.tenantId, brand, id, JSON.stringify(CONTENT)]);
  return id;
}
async function post(brand: string, channel: string, draftId: string): Promise<string> {
  const [{ id }] = await t.adminQuery(
    `insert into publish_jobs (tenant_id, brand_id, draft_id, draft_version, payload_hash, channel_id, scheduled_at, state, external_id, published_at, manual, idempotency_key)
     values ($1, $2, $3, 1, 'h', $4, now(), 'published', $5, now(), true, $6) returning id`,
    [t.tenantId, brand, draftId, channel, randomUUID(), randomUUID()],
  );
  return id;
}
const spend = (brand: string, runId: string, npr: string) =>
  t.adminQuery(
    `insert into cost_events (tenant_id, brand_id, run_type, run_id, provider, model, input_tokens, output_tokens, ok, rate_in_usd, rate_out_usd, usd_npr, cost_usd, cost_npr)
     values ($1, $2, 'studio_alt', $3, 'mock', 'mock', 1, 1, true, 0, 0, 133, 0, $4)`,
    [t.tenantId, brand, runId, npr],
  );

describe('Results tabs and Competitors additions', () => {
  it('records funnel figures with a source, compares two variants from Results numbers, and reads cost and share of voice', async () => {
    const brand = await t.makeBrand();
    const run = <T>(fn: Parameters<typeof withBrand<T>>[1]) => withBrand(brand, fn);
    const channel = (await run((tx) => createChannel(tx, brand, { platform: 'facebook', accountName: '@a', connector: 'manual' }))).id;
    const a = await draft(brand), b = await draft(brand);
    const ja = await post(brand, channel, a), jb = await post(brand, channel, b);
    await run((tx) => recordManual(tx, brand, ja, { impressions: 2000, clicks: 100, reach: 1500, note: 'Business Suite' }));
    await run((tx) => recordManual(tx, brand, jb, { impressions: 2000, clicks: 40, reach: 1500, note: 'Business Suite' }));

    // Funnel: reach and clicks from the posts; leads only from what was entered; the rest stay empty.
    await expect(run((tx) => recordOutcome(tx, brand, { kind: 'leads', value: 5, day: new Date().toISOString().slice(0, 10), note: '  ' }))).rejects.toMatchObject({ status: 400 });
    await run((tx) => recordOutcome(tx, brand, { kind: 'leads', value: 5, day: new Date().toISOString().slice(0, 10), note: 'Shop notebook' }));
    const f = await run((tx) => funnel(tx, brand, 30));
    expect(Object.fromEntries(f.steps.map((s) => [s.key, s.value]))).toEqual({ reached: 3000, clicks: 140, leads: 5, customers: null, orders: null, revenue_npr: null });

    // Experiment: A's CTR is 5% and B's 2% on 2000 impressions each.
    await expect(run((tx) => createExperiment(tx, brand, { hypothesis: 'H', metric: 'ctr', variantA: a, variantB: a }))).rejects.toMatchObject({ status: 400 });
    const other = await t.makeBrand();
    const foreign = await withBrand(other, async () => draft(other));
    await expect(run((tx) => createExperiment(tx, brand, { hypothesis: 'H', metric: 'ctr', variantA: a, variantB: foreign }))).rejects.toMatchObject({ status: 404 });
    const e = await run((tx) => createExperiment(tx, brand, { hypothesis: 'Video beats a carousel', metric: 'ctr', variantA: a, variantB: b }));
    expect(e).toMatchObject({ code: 'EXP-001', status: 'draft', result: { state: 'no_data' } });
    await run((tx) => startExperiment(tx, brand, e.id));
    const [running] = await run((tx) => listExperiments(tx, brand));
    expect(running).toMatchObject({ status: 'running', result: { state: 'likely_difference', leader: 'A' }, a: { value: 0.05 }, b: { value: 0.02 } });
    expect(running!.result.note).toMatch(/guide, not proof/);
    await expect(run((tx) => startExperiment(tx, brand, e.id))).rejects.toMatchObject({ status: 409 });
    expect(await run((tx) => concludeExperiment(tx, brand, e.id, 'A wins'))).toMatchObject({ status: 'concluded', conclusion: 'A wins' });

    // Cost: A's draft cost NPR 3.00 of AI, B's none; a post with no recorded cost shows none, never zero.
    await spend(brand, a, '3.00');
    const c = await run((tx) => costTab(tx, brand, 30));
    expect(c.posts.find((p) => p.jobId === ja)!.spendNpr).toBe('3.00');
    expect(c.posts.find((p) => p.jobId === jb)!.spendNpr).toBeNull();
    expect(c).toMatchObject({ spendNpr: '3.00', attributedNpr: '3.00', perPostNpr: '3.00', perLeadNpr: '0.60', perClickNpr: '0.03' });

    // Share of voice: two observations for one rival and one for another.
    const r1 = await run((tx) => createCompetitor(tx, brand, { name: 'Rival one' }));
    const r2 = await run((tx) => createCompetitor(tx, brand, { name: 'Rival two' }));
    for (const [rid, n] of [[r1.id, 2], [r2.id, 1]] as const)
      for (let i = 0; i < n; i++)
        await t.adminQuery(
          `insert into observations (tenant_id, brand_id, competitor_id, run_id, type, summary, after, url, confidence) values ($1, $2, $3, gen_random_uuid(), 'price_change', 'Price fell', '{"quote":"q","sourceId":"s"}', 'https://x.example/', 'high')`,
          [t.tenantId, brand, rid],
        );
    const share = await run((tx) => competitorsTab(tx, brand, 30));
    expect(share.rows.map((r) => [r.name, r.observations, Math.round(r.share * 100)])).toEqual([['Rival one', 2, 67], ['Rival two', 1, 33]]);
    expect((await run((tx) => changedSince(tx, brand))).competitors.map((x) => x.name)).toEqual(expect.arrayContaining(['Rival one', 'Rival two']));

    // Tags: cleaned, deduplicated, and only on the brand's own competitor.
    expect(await run((tx) => setTags(tx, brand, r1.id, [' Regional ', 'regional', 'Price-led']))).toEqual(['price-led', 'regional']);
    expect((await run((tx) => listTags(tx, brand)))[r1.id]).toEqual(['price-led', 'regional']);
    await expect(run((tx) => setTags(tx, brand, randomUUID(), ['x']))).rejects.toMatchObject({ status: 404 });

    // Dismissing an opportunity needs a reason; it is stored and audited.
    const [{ id: opp }] = await t.adminQuery(
      `insert into opportunities (tenant_id, brand_id, title, hypothesis, suggested_action, why_it_matters, observation_ids, confidence) values ($1, $2, 'T', 'H', 'A', 'W', '{}', 'low') returning id`,
      [t.tenantId, brand],
    );
    await expect(run((tx) => decideOpportunity(tx, brand, opp, 'dismissed', '  '))).rejects.toMatchObject({ status: 400 });
    expect(await run((tx) => decideOpportunity(tx, brand, opp, 'dismissed', 'We do not sell gift boxes'))).toMatchObject({ status: 'dismissed', dismissReason: 'We do not sell gift boxes' });
    expect((await t.adminQuery(`select reason from audit_events where object_id = $1 and action = 'research.opportunity.dismissed'`, [opp]))[0].reason).toBe('We do not sell gift boxes');
  });

  it('says so when there is too little to tell two variants apart', () => {
    expect(twoProportionP(5, 50, 2, 50)).toBeGreaterThan(0.05);
    expect(twoProportionP(0, 0, 1, 1)).toBeNull();
  });
});
