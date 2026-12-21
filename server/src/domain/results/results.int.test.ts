import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { mockAi } from '../../ai/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { ConnectorError, createChannel } from '../publish/index.ts';
import { ingestBrand } from './ingest.ts';
import { acceptedLearnings, decideLearning, keepLearnings, learn, listLearnings, promptPosts } from './learn.ts';
import { recordManual } from './manual.ts';
import { FakeMetricsSource } from './metrics.ts';
import { overview } from './overview.ts';

let t: TestDb;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());
afterEach(() => mockAi.reset());

type Made = { brand: string; channel: string };
async function brandWithChannel(connector: 'mock' | 'manual' = 'mock', platform = 'facebook'): Promise<Made> {
  const brand = await t.makeBrand();
  const channel = (await withBrand(brand, (tx) => createChannel(tx, brand, { platform, accountName: `@${randomUUID().slice(0, 6)}`, connector }))).id;
  return { brand, channel };
}
/** A job that was published `daysAgo` days ago with the platform's post id. */
async function published(m: Made, externalId: string, o: { daysAgo?: number; manual?: boolean; state?: string } = {}): Promise<string> {
  const [{ id }] = await t.adminQuery(
    `insert into publish_jobs (tenant_id, brand_id, draft_id, draft_version, payload_hash, channel_id, scheduled_at, state, external_id, published_at, manual, idempotency_key)
     values ($1, $2, $3, 1, 'h', $4, now(), $5, $6, now() - make_interval(days => $7), $8, $9) returning id`,
    [t.tenantId, m.brand, randomUUID(), m.channel, o.state ?? 'published', externalId, o.daysAgo ?? 1, o.manual ?? false, randomUUID()],
  );
  return id;
}
const rows = (brand: string) => t.adminQuery(`select * from result_metrics where brand_id = $1`, [brand]);

describe('fetching numbers', () => {
  it('stores what the source reports, leaves the rest null, and keeps a number the owner typed', async () => {
    const m = await brandWithChannel();
    const a = await published(m, 'p-a');
    const b = await published(m, 'p-b');
    const c = await published(m, 'p-c', { manual: true }); // made by hand: no automatic numbers
    await published(m, 'p-old', { daysAgo: 45 }); // too old to refresh
    const src = new FakeMetricsSource().set('p-a', { reach: 100, engagement: 12 }).set('p-b', { reach: 50, clicks: 5 });
    expect(await ingestBrand(m.brand, { source: src })).toMatchObject({ fetched: 2, failed: 0, error: null });
    expect(src.calls.map((x) => x.externalId).sort()).toEqual(['p-a', 'p-b']);
    const stored = await rows(m.brand);
    expect(stored.find((r) => r.job_id === a)).toMatchObject({ reach: 100, engagement: 12, impressions: null, clicks: null, source: 'meta' });
    expect(stored.some((r) => r.job_id === c)).toBe(false);

    await withBrand(m.brand, (tx) => recordManual(tx, m.brand, b, { reach: 70, note: 'Business Suite' }));
    await ingestBrand(m.brand, { source: src });
    expect((await rows(m.brand)).find((r) => r.job_id === b)).toMatchObject({ reach: 70, source: 'manual', note: 'Business Suite' });
  });

  it('skips with no source (nothing invented), stops a channel on an auth failure and records it', async () => {
    const none = await brandWithChannel();
    await published(none, 'x1');
    expect(await ingestBrand(none.brand, { source: null })).toMatchObject({ fetched: 0, skipped: 1 });
    expect(await rows(none.brand)).toEqual([]);

    const m = await brandWithChannel();
    await published(m, 'y1');
    await published(m, 'y2');
    const src = new FakeMetricsSource().set('y1', new ConnectorError('auth', 'expired')).set('y2', { reach: 1 });
    const r = await ingestBrand(m.brand, { source: src });
    expect(r).toMatchObject({ fetched: 0, failed: 1, skipped: 1 });
    expect(r.error).toMatch(/reconnecting/);
    expect(src.calls).toHaveLength(1);
    const [sync] = await t.adminQuery(`select * from result_syncs where brand_id = $1`, [m.brand]);
    expect(sync.last_error).toMatch(/reconnecting/);
    expect(sync.last_success_at).toBeNull();
  });
});

describe('manual numbers', () => {
  it('needs a published post, a note and a number', async () => {
    const m = await brandWithChannel('manual');
    const scheduled = await published(m, 'z0', { state: 'scheduled' });
    const done = await published(m, 'z1', { manual: true });
    const run = (id: string, i: Parameters<typeof recordManual>[3]) => withBrand(m.brand, (tx) => recordManual(tx, m.brand, id, i));
    await expect(run(scheduled, { reach: 1, note: 'x' })).rejects.toMatchObject({ status: 409 });
    await expect(run(done, { reach: 1, note: '  ' })).rejects.toMatchObject({ status: 400 });
    await expect(run(done, { note: 'Business Suite' })).rejects.toMatchObject({ status: 400 });
    await expect(run(randomUUID(), { reach: 1, note: 'x' })).rejects.toMatchObject({ status: 404 });
    await run(done, { reach: 0, saves: 3, note: 'Business Suite, 21 Dec' });
    expect((await rows(m.brand))[0]).toMatchObject({ reach: 0, saves: 3, impressions: null, source: 'manual' });
  });
});

describe('the overview', () => {
  it('is empty for a brand with no posts, and sums only what was reported', async () => {
    const empty = await t.makeBrand();
    const o0 = await withBrand(empty, (tx) => overview(tx, empty, 30));
    expect(o0.posts).toEqual([]);
    expect(o0.totals).toMatchObject({ posts: 0, reach: null, engagementRate: { value: null } });
    expect(o0.reliability).toEqual({ published: 0, intended: 0, rate: null });

    const m = await brandWithChannel();
    await published(m, 'o1');
    await published(m, 'o2');
    await published(m, 'o3'); // no numbers
    await published(m, 'o4', { state: 'failed' });
    await ingestBrand(m.brand, { source: new FakeMetricsSource().set('o1', { reach: 100, engagement: 10, impressions: 200, clicks: 4 }).set('o2', { reach: 300, engagement: 20 }) });
    const o = await withBrand(m.brand, (tx) => overview(tx, m.brand, 30));
    expect(o.posts).toHaveLength(3);
    expect(o.posts.filter((p) => !p.metrics)).toHaveLength(1);
    expect(o.totals).toMatchObject({ posts: 3, withNumbers: 2, reach: 400, impressions: 200, clicks: 4, saves: null });
    expect(o.totals.engagementRate).toEqual({ value: 30 / 400, numerator: 30, denominator: 400 });
    expect(o.totals.ctr).toEqual({ value: 4 / 200, numerator: 4, denominator: 200 }); // only the post that reported both
    expect(o.byChannel).toHaveLength(1);
    expect(o.byCampaign[0]).toMatchObject({ label: 'No campaign', posts: 3 });
    expect(o.reliability).toEqual({ published: 3, intended: 4, rate: 0.75 });
    expect(o.metaConfigured).toBe(false);
  });
});

describe('Learn', () => {
  const answer = (over: object[] = []) => ({
    learnings: [
      { statement: 'Post p1 reached 500, more than p2 at 100.', action: 'Repeat the format of p1.', evidence: [{ ref: 'p1', metric: 'reach' }, { ref: 'p2', metric: 'reach' }, { ref: 'p1', metric: 'saves' }, { ref: 'p9', metric: 'reach' }] },
      { statement: 'Posts reach 9999 people.', action: 'Post more.', evidence: [{ ref: 'p1', metric: 'reach' }] }, // a number nobody gave
      { statement: 'No evidence here.', action: 'Nothing.', evidence: [{ ref: 'p7', metric: 'reach' }] },
      ...over,
    ],
  });

  async function three() {
    const m = await brandWithChannel();
    const src = new FakeMetricsSource();
    for (const [i, reach] of [500, 100, 300].entries()) {
      await published(m, `l${i}`, { daysAgo: i + 1 });
      src.set(`l${i}`, { reach });
    }
    await ingestBrand(m.brand, { source: src });
    return m;
  }

  it('refuses to learn from fewer than 3 posts with numbers, with no model call', async () => {
    const m = await brandWithChannel();
    await published(m, 'few');
    await expect(learn(m.brand)).rejects.toMatchObject({ status: 400 });
    expect(mockAi.calls).toHaveLength(0);
  });

  it('keeps a learning only when it cites a reported number and states no number it was not given; the evidence values come from storage', async () => {
    const m = await three();
    mockAi.queue(answer());
    const r = await learn(m.brand);
    expect(r.dropped).toBe(2);
    expect(r.created).toHaveLength(1);
    const prompt = mockAi.calls[0]!.parts.map((x) => (x.type === 'text' ? x.text : '')).join('');
    expect(prompt).toContain('"reach":500');
    // p1 is the newest post: the 500-reach one was published 1 day ago.
    expect(r.created[0]!.evidence.map((e) => [e.ref, e.metric, e.value])).toEqual([['p1', 'reach', 500], ['p2', 'reach', 100]]);
    expect(r.created[0]!.status).toBe('proposed');
    expect(await withBrand(m.brand, (tx) => acceptedLearnings(tx, m.brand))).toEqual([]);
  });

  it('exports accepted learnings only, and a rejected statement is not proposed again', async () => {
    const m = await three();
    mockAi.queue(answer());
    const [l] = (await learn(m.brand)).created;
    await withBrand(m.brand, (tx) => decideLearning(tx, m.brand, l!.id, 'accepted'));
    const acc = await withBrand(m.brand, (tx) => acceptedLearnings(tx, m.brand));
    expect(acc.map((x) => x.id)).toEqual([l!.id]);
    await withBrand(m.brand, (tx) => decideLearning(tx, m.brand, l!.id, 'rejected'));
    expect(await withBrand(m.brand, (tx) => acceptedLearnings(tx, m.brand))).toEqual([]);
    mockAi.queue(answer());
    const again = await learn(m.brand);
    expect(again.created).toHaveLength(0);
    expect(await withBrand(m.brand, (tx) => listLearnings(tx, m.brand))).toHaveLength(1);
  });

  it('keeps at most five and folds look-alike duplicates', () => {
    const post = { jobId: 'j', draftId: 'd', title: null, kind: null, platform: 'facebook', accountName: null, externalUrl: null, publishedAt: '2026-12-01T00:00:00.000Z', manual: false, campaignId: null, campaignName: null, metrics: { reach: 5, impressions: null, engagement: null, clicks: null, saves: null, shares: null, comments: null }, source: 'meta' as const, note: null, measuredAt: null };
    const mk = (s: string) => ({ statement: s, action: 'Do it.', evidence: [{ ref: 'p1', metric: 'reach' }] });
    const proposed = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'ＯＮＥ'].map(mk);
    const { kept } = keepLearnings(proposed, [post], JSON.stringify(promptPosts([post])), []);
    expect(kept.map((k) => k.statement)).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);
    expect(keepLearnings([mk('ＯＮＥ')], [post], '', ['One']).kept).toEqual([]);
  });
});
