import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { requiredRole } from '../../auth/permissions.ts';
import { config } from '../../config.ts';
import { createApp } from '../../test-app.ts';
import { AdsConnectorError, FakeAdsConnector, testConnector, testReads, type CreativeDraft, type Reads } from './index.ts';

let t: TestDb;
const app = createApp();
const drafts = new Map<string, CreativeDraft & { approved: boolean }>();
const reads: Reads = {
  getDraft: async (_tx, _b, id) => drafts.get(id) ?? null,
  listReady: async () => [...drafts.values()].filter((d) => d.status === 'ready'),
  approved: async (_tx, _b, id) => drafts.get(id)?.approved ?? false,
};
beforeAll(async () => {
  t = await testDb();
  testReads.current = reads;
});
afterAll(async () => {
  delete testReads.current;
  await t.close();
});
afterEach(() => {
  delete testConnector.current;
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const draft = (o: Partial<CreativeDraft & { approved: boolean }> = {}) => {
  const d = { id: randomUUID(), title: 'Gift box', channel: 'facebook', status: 'ready', currentVersion: 1, renders: [{ ratio: '1:1', sha256: 'a'.repeat(64) }], approved: true, ...o };
  drafts.set(d.id, d);
  return d;
};
async function setup(limits = { capNpr: 5000, dailyCapNpr: 1000, campaignCapNpr: 2000 }) {
  const brand = await t.makeBrand();
  const p = `/brands/${brand}`;
  expect((await call('PUT', `${p}/approve/settings`, { ownerSelfApprove: true, maxAgeDays: 14, approvers: [] })).status).toBe(200);
  if (limits) expect((await call('PUT', `${p}/paid/settings`, limits)).status).toBe(200);
  return p;
}
const plan = (creative: string, o: object = {}) => ({
  name: 'Gift box leads', objective: 'leads', audience: { segmentId: null, locations: 'Kathmandu Valley', ageMin: 25, ageMax: 44, languages: ['en', 'ne'] },
  creativeDraftIds: [creative], dailyBudgetNpr: 800, totalBudgetNpr: 1600, startsOn: day(0), endsOn: day(1), allowedCostNpr: 180, ...o,
});

describe('paid media', () => {
  it('plans, approves the exact plan, records a manual launch with the platform id, and reports results into Results', async () => {
    const p = await setup();
    const d = draft();
    const made = await call('POST', `${p}/paid/campaigns`, plan(d.id));
    expect(made.status).toBe(200);
    const id = made.body.id;
    expect(made.body.creatives[0]).toMatchObject({ draftId: d.id, version: 1 });
    // Nothing launches without an approval of this exact revision.
    expect((await call('POST', `${p}/paid/campaigns/${id}/launch`, { platformCampaignId: 'meta-1' })).status).toBe(409);
    expect((await call('POST', `${p}/paid/campaigns/${id}/approve`, { payloadHash: '0'.repeat(64) })).status).toBe(409);
    const ok = await call('POST', `${p}/paid/campaigns/${id}/approve`, { payloadHash: made.body.payloadHash });
    expect(ok.body.approved).toBe(true);
    // An edit is a new revision: the approval no longer covers it.
    const edited = await call('PATCH', `${p}/paid/campaigns/${id}`, { dailyBudgetNpr: 700 });
    expect(edited.body.revision).toBe(2);
    expect(edited.body.approved).toBe(false);
    expect((await call('POST', `${p}/paid/campaigns/${id}/launch`, { platformCampaignId: 'meta-1' })).status).toBe(409);
    await call('POST', `${p}/paid/campaigns/${id}/approve`, { payloadHash: edited.body.payloadHash });
    // No platform is connected: a launch needs the platform's own id.
    expect((await call('POST', `${p}/paid/campaigns/${id}/launch`, {})).status).toBe(409);
    const launched = await call('POST', `${p}/paid/campaigns/${id}/launch`, { platformCampaignId: 'meta-123' });
    expect(launched.body).toMatchObject({ status: 'launched', launchMode: 'manual', platformCampaignId: 'meta-123' });
    expect((await call('PATCH', `${p}/paid/campaigns/${id}`, { name: 'x' })).status).toBe(409);

    expect((await call('PUT', `${p}/paid/campaigns/${id}/results`, { day: day(0), spendNpr: 600, clicks: 120, leads: 4, note: '' })).status).toBe(400);
    const r = await call('PUT', `${p}/paid/campaigns/${id}/results`, { day: day(0), spendNpr: 600, impressions: 9000, clicks: 120, leads: 4, note: 'Meta Ads Manager' });
    expect(r.body.totals).toMatchObject({ spendNpr: 600, leads: 4, costPerLeadNpr: 150, conversions: null, costPerConversionNpr: null });
    expect((await call('PUT', `${p}/paid/campaigns/${id}/results`, { day: day(9), spendNpr: 1, note: 'x' })).status).toBe(400);

    const o = await call('GET', `${p}/paid`);
    expect(o.body.connection.connected).toBe(false);
    expect(o.body.committedNpr).toBe(1600);
    expect(o.body.remainingNpr).toBe(3400);
    const res = await call('GET', `${p}/results?days=30`);
    expect(res.body.paid).toMatchObject({ spendNpr: 600, clicks: 120, leads: 4, costPerLeadNpr: 150, campaigns: 1 });
  });

  it('cannot exceed a limit: per campaign, per day, in total, and never above the deployment ceiling', async () => {
    const p = await setup({ capNpr: 2000, dailyCapNpr: 500, campaignCapNpr: 1500 });
    const d = draft();
    const over = async (o: object) => {
      const c = await call('POST', `${p}/paid/campaigns`, plan(d.id, o));
      const a = await call('POST', `${p}/paid/campaigns/${c.body.id}/approve`, { payloadHash: c.body.payloadHash });
      return { c, a };
    };
    expect((await over({ dailyBudgetNpr: 600, totalBudgetNpr: 1200 })).a.status).toBe(409); // above the daily cap
    expect((await over({ dailyBudgetNpr: 500, totalBudgetNpr: 1600, endsOn: day(2) })).a.status).toBe(409); // above the campaign cap
    // Daily times days above the total is refused when planned.
    expect((await call('POST', `${p}/paid/campaigns`, plan(d.id, { dailyBudgetNpr: 500, totalBudgetNpr: 800 }))).status).toBe(400);
    // Two campaigns of 1200 do not both fit under 2000: the second cannot be launched.
    const first = (await over({ dailyBudgetNpr: 400, totalBudgetNpr: 1200, endsOn: day(2) }));
    expect(first.a.status).toBe(200);
    expect((await call('POST', `${p}/paid/campaigns/${first.c.body.id}/launch`, { platformCampaignId: 'm1' })).status).toBe(200);
    const second = await over({ dailyBudgetNpr: 400, totalBudgetNpr: 1200, endsOn: day(2) });
    expect(second.a.status).toBe(409);
    expect(second.a.body.error.message).toMatch(/account cap/);
    // With no limit set nothing is approved.
    const none = await setup(null as never);
    const c = await call('POST', `${none}/paid/campaigns`, plan(d.id));
    expect((await call('POST', `${none}/paid/campaigns/${c.body.id}/approve`, { payloadHash: c.body.payloadHash })).status).toBe(409);
    // Limits are whole figures, the campaign cap is within the account cap, and the account cap within the ceiling.
    expect((await call('PUT', `${p}/paid/settings`, { capNpr: 1000, dailyCapNpr: 100, campaignCapNpr: 2000 })).status).toBe(400);
    expect((await call('PUT', `${p}/paid/settings`, { capNpr: Number(config.ADS_CAP_CEILING_NPR) + 1, dailyCapNpr: 1, campaignCapNpr: 1 })).status).toBe(400);
    // A raise is audited.
    await call('PUT', `${p}/paid/settings`, { capNpr: 3000, dailyCapNpr: 500, campaignCapNpr: 1500 });
    const audit = await t.adminQuery(`select action, reason from audit_events where action like 'paid.limits.%' order by seq`);
    expect(audit.map((a) => a.action)).toContain('paid.limits.raised');
  });

  it('only an Owner changes a limit, an Approver approves and launches, an Editor plans', () => {
    expect(requiredRole('PUT', '/paid/settings')).toBe('owner');
    for (const a of ['approve', 'launch', 'pause', 'resume']) expect(requiredRole('POST', `/paid/campaigns/abc/${a}`)).toBe('approver');
    expect(requiredRole('POST', '/paid/campaigns')).toBe('editor');
    expect(requiredRole('PUT', '/paid/campaigns/abc/results')).toBe('editor');
    expect(requiredRole('GET', '/paid')).toBe('viewer');
  });

  it('refuses a creative that is not an approved draft, and a creative that changed after it was added', async () => {
    const p = await setup();
    const unapproved = draft({ approved: false, title: 'Draft only' });
    const bad = await call('POST', `${p}/paid/campaigns`, plan(unapproved.id));
    expect(bad.status).toBe(409);
    expect((await call('POST', `${p}/paid/campaigns`, plan(randomUUID()))).status).toBe(404);
    const d = draft();
    const c = await call('POST', `${p}/paid/campaigns`, plan(d.id));
    d.renders = [{ ratio: '1:1', sha256: 'b'.repeat(64) }];
    const a = await call('POST', `${p}/paid/campaigns/${c.body.id}/approve`, { payloadHash: c.body.payloadHash });
    expect(a.status).toBe(409);
    expect(a.body.error.message).toMatch(/changed/);
  });

  it('launches through a connector only when one is connected, and treats a timeout as unknown, never retried', async () => {
    const p = await setup();
    const fake = new FakeAdsConnector();
    testConnector.current = fake;
    const d = draft();
    const c = await call('POST', `${p}/paid/campaigns`, plan(d.id));
    await call('POST', `${p}/paid/campaigns/${c.body.id}/approve`, { payloadHash: c.body.payloadHash });
    fake.failLaunch = new AdsConnectorError('timeout');
    const t1 = await call('POST', `${p}/paid/campaigns/${c.body.id}/launch`, {});
    expect(t1.status).toBe(409);
    expect(t1.body.error.message).toMatch(/not known/);
    expect((await call('GET', `${p}/paid/campaigns/${c.body.id}`)).body.status).toBe('draft');
    fake.failLaunch = null;
    const ok = await call('POST', `${p}/paid/campaigns/${c.body.id}/launch`, {});
    expect(ok.body).toMatchObject({ status: 'launched', launchMode: 'connector', platformCampaignId: 'fake-1' });
    expect(fake.launched[0]!.spec).toMatchObject({ dailyBudgetNpr: 800, totalBudgetNpr: 1600 });
    // Numbers come from the platform, and a day typed by hand is not overwritten.
    fake.results.set('fake-1', [
      { day: day(0), spendNpr: 900, impressions: 5000, clicks: 80, leads: 3, conversions: null },
      { day: day(1), spendNpr: 700, impressions: null, clicks: null, leads: null, conversions: null },
    ]);
    await call('PUT', `${p}/paid/campaigns/${c.body.id}/results`, { day: day(1), spendNpr: 650, note: 'Ads Manager export' });
    const sync = await call('POST', `${p}/paid/sync`);
    expect(sync.body).toMatchObject({ connected: true, fetched: 1 });
    const after = (await call('GET', `${p}/paid/campaigns/${c.body.id}`)).body;
    expect(after.totals.spendNpr).toBe(1550);
    expect(after.results.find((r: any) => r.day === day(1))).toMatchObject({ source: 'manual', spendNpr: 650 });
    // The total budget is not spent yet (1550 of 1600); pause and resume go to the platform.
    expect((await call('POST', `${p}/paid/campaigns/${c.body.id}/pause`, { reason: 'Tracking is down' })).body.status).toBe('paused');
    expect(fake.paused).toEqual(['fake-1']);
    expect((await call('POST', `${p}/paid/campaigns/${c.body.id}/resume`)).body.status).toBe('launched');
    // Once the total is spent it cannot resume.
    await call('PUT', `${p}/paid/campaigns/${c.body.id}/results`, { day: day(1), spendNpr: 700, note: 'Ads Manager' });
    expect((await call('GET', `${p}/paid/campaigns/${c.body.id}`)).body.advice.kind).toBe('stop');
    await call('POST', `${p}/paid/campaigns/${c.body.id}/pause`, { reason: 'Budget spent' });
    expect((await call('POST', `${p}/paid/campaigns/${c.body.id}/resume`)).status).toBe(409);
  });

  it('without a connector, sync says so and fetches nothing', async () => {
    const p = await setup();
    expect((await call('POST', `${p}/paid/sync`)).body).toMatchObject({ connected: false, fetched: 0 });
  });
});
