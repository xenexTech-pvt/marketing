import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { F1, facts } from '../../../test/fixtures/plan/facts.ts';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { mockAi } from '../../ai/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { createCampaign, pauseCampaign, resumeCampaign, updateCampaign } from './campaigns.ts';
import { generateBrief, getRun } from './draft.ts';
import { addItem } from './weeks.ts';
import { setSettings } from './settings.ts';
import { workspace } from './workspace.ts';

let t: TestDb;
let stop: () => Promise<void>;
beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
});
afterAll(async () => {
  await stop();
  await t.close();
});
afterEach(() => mockAi.reset());

const make = async (over: Record<string, unknown> = {}) => {
  const b = await t.makeBrand();
  const c = await withBrand(b, (tx) => createCampaign(tx, b, { name: 'Winter', objective: 'conversion', ...over }));
  return { b, c };
};
const ws = (b: string, id: string) => withBrand(b, (tx) => workspace(tx, b, id, facts));
const done = async (b: string, runId: string) => {
  for (let i = 0; i < 100; i++) {
    const r = await withBrand(b, (tx) => getRun(tx, b, runId));
    if (r.state !== 'running') return r;
    await new Promise((x) => setTimeout(x, 50));
  }
  throw new Error('run did not finish');
};

describe('campaign workspace', () => {
  it('reads an empty campaign without inventing anything: stages not started, no results', async () => {
    const { b, c } = await make();
    const w = await ws(b, c.id);
    expect(w).not.toHaveProperty('results');
    expect(w.timeline).toEqual([]);
    expect(w.assets).toEqual([]);
    expect(w.approvals).toEqual([]);
    expect(w.stages.map((s) => s.key)).toEqual(['research', 'brief', 'matrix', 'variants', 'qa', 'approval', 'publish', 'measure']);
    expect(w.stages.every((s) => s.state === 'not_started')).toBe(true);
    expect(w.cost).toMatchObject({ actual: '0.00', failed: '0.00', cap: null, overBudget: false });
    expect(w.kpi).toMatchObject({ name: null });
  });

  it('shows planned posts on the timeline and counts them in the graph', async () => {
    const { b, c } = await make({ startsOn: '2026-11-29' });
    await withBrand(b, (tx) => setSettings(tx, b, { channels: [{ channel: 'instagram', postsPerWeek: 3 }], pillars: [], weekStarts: 0 }));
    await withBrand(b, (tx) => addItem(tx, b, '2026-11-29', { day: '2026-11-30', channel: 'instagram', campaignId: c.id, idea: 'One', cta: 'Go', factIds: [F1] }));
    const w = await ws(b, c.id);
    expect(w.timeline).toMatchObject([{ day: '2026-11-30', channel: 'instagram', draft: 'none', approval: 'none', publishedAt: null }]);
    expect(w.stages.find((s) => s.key === 'matrix')).toMatchObject({ state: 'done', detail: '1 planned post' });
  });

  it('pauses and resumes an active campaign, and refuses to pause anything else', async () => {
    const { b, c } = await make();
    await expect(withBrand(b, (tx) => pauseCampaign(tx, b, c.id))).rejects.toMatchObject({ status: 409 });
    await withBrand(b, (tx) => updateCampaign(tx, b, c.id, { status: 'active' }));
    const p = await withBrand(b, (tx) => pauseCampaign(tx, b, c.id));
    expect(p).toMatchObject({ status: 'paused', pausedBy: 'operator' });
    expect(p.pausedAt).toBeInstanceOf(Date);
    expect((await ws(b, c.id)).pause).toMatchObject({ paused: true, pausedBy: 'operator' });
    await expect(generateBrief(b, c.id, facts)).rejects.toMatchObject({ status: 402, message: expect.stringContaining('paused') });
    expect(mockAi.calls).toEqual([]);
    const r = await withBrand(b, (tx) => resumeCampaign(tx, b, c.id));
    expect(r).toMatchObject({ status: 'active', pausedAt: null, pausedBy: null });
  });
});

describe('campaign budget cap', () => {
  it('refuses a task that would pass the cap, says so on the workspace, and runs again once the cap is raised', async () => {
    const { b, c } = await make({ budgetNpr: '0.01' });
    await expect(generateBrief(b, c.id, facts)).rejects.toMatchObject({ status: 402, message: expect.stringContaining('over its NPR 0.01 cap') });
    expect(mockAi.calls).toEqual([]);
    const w = await ws(b, c.id);
    expect(w.cost).toMatchObject({ overBudget: true, cap: '0.01' });
    expect(w.cost.blockedAt).toBeInstanceOf(Date);
    const audits = await t.adminQuery(`select result from audit_events where brand_id = $1 and action = 'plan.campaign.cap_blocked'`, [b]);
    expect(audits).toEqual([{ result: 'denied' }]);

    await withBrand(b, (tx) => updateCampaign(tx, b, c.id, { budgetNpr: '5000' }));
    expect((await ws(b, c.id)).cost).toMatchObject({ overBudget: false, blockedAt: null });
    mockAi.queue({ audience: [{ text: 'Gift buyers', factIds: [F1] }] });
    const { runId } = await generateBrief(b, c.id, facts);
    expect((await done(b, runId)).state).toBe('completed');
    const after = await ws(b, c.id);
    expect(Number(after.cost.actual)).toBeGreaterThan(0);
    expect(after.cost.calls).toBe(1);
    expect(after.stages.find((s) => s.key === 'brief')?.state).toBe('waiting');
  });
});
