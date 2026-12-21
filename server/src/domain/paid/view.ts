// The read side: the overview and one campaign as the screen shows it.
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/paid.ts';
import { adResults } from '../../db/schema/paid.ts';
import type { Tx } from '../../db/tenant.ts';
import { validAdApproval, adHash } from '../approve/index.ts';
import { approvedFacts, listSubjects } from '../knowledge/index.ts';
import { targetOf, listCampaigns, problemsOf, type Campaign } from './campaigns.ts';
import { connectorFor } from './connector.ts';
import { committed, getLimits, isOver } from './limits.ts';
import { reads, type Reads } from './reads.ts';
import { resultRows } from './results.ts';
import { advice, capReached, summarise } from './totals.ts';
import { eq } from 'drizzle-orm';

const NOT_CONNECTED = { connected: false, platform: 'meta', note: 'No ad platform is connected yet. Plans are recorded here; the owner launches in the platform and confirms with its campaign id.' };

const statusOf = (c: Campaign, now: Date): Campaign["status"] => (isOver(c, now) ? 'ended' : c.status);

export async function overview(tx: Tx, brandId: string, r: Reads = reads(), now = new Date()): Promise<z.infer<typeof C.Overview>> {
  const limits = await getLimits(tx, brandId);
  const used = await committed(tx, brandId, undefined, now);
  const results = await tx.select().from(adResults).where(eq(adResults.brandId, brandId));
  const camps = await listCampaigns(tx, brandId);
  const facts = await approvedFacts(tx, brandId);
  const creatives: z.infer<typeof C.Overview>['creatives'] = [];
  for (const d of await r.listReady(tx, brandId, facts)) if (await r.approved(tx, brandId, d.id, facts)) creatives.push({ draftId: d.id, version: d.currentVersion, title: d.title, channel: d.channel });
  const conn = await connectorFor(brandId);
  const summaries: z.infer<typeof C.Overview>['campaigns'] = [];
  for (const c of camps) {
    const spend = results.filter((x) => x.campaignId === c.id).reduce((s, x) => s + x.spendNpr, 0);
    summaries.push({
      id: c.id, name: c.name, objective: c.objective, status: statusOf(c, now), dailyBudgetNpr: c.dailyBudgetNpr, totalBudgetNpr: c.totalBudgetNpr, startsOn: c.startsOn, endsOn: c.endsOn,
      spendNpr: spend, capReached: capReached(c, spend), approved: c.status === 'draft' && !!(await validAdApproval(tx, brandId, targetOf(c))), platformCampaignId: c.platformCampaignId,
    });
  }
  return {
    connection: conn ? { connected: true, platform: conn.id, note: 'Connected.' } : NOT_CONNECTED, limits, committedNpr: used, remainingNpr: Math.max(0, limits.capNpr - used),
    campaigns: summaries, totals: summarise(results), segments: (await listSubjects(tx, brandId, 'segment')).map((s) => ({ id: s.id, name: s.name })), creatives,
  };
}

export async function detail(tx: Tx, brandId: string, c: Campaign, r: Reads = reads(), now = new Date()): Promise<z.infer<typeof C.Detail>> {
  const rows = await resultRows(tx, brandId, c.id);
  const totals = summarise(rows);
  const { problems, limitProblems, creativeProblems, committedNpr } = await problemsOf(tx, brandId, c, r, now);
  const limits = await getLimits(tx, brandId);
  const approval = c.status === 'draft' ? await validAdApproval(tx, brandId, targetOf(c)) : null;
  const launched = c.status !== 'draft';
  const conn = await connectorFor(brandId);
  const status = statusOf(c, now);
  return {
    id: c.id, name: c.name, objective: c.objective, status, platform: c.platform, audience: c.audience, creatives: c.creatives,
    dailyBudgetNpr: c.dailyBudgetNpr, totalBudgetNpr: c.totalBudgetNpr, startsOn: c.startsOn, endsOn: c.endsOn, allowedCostNpr: c.allowedCostNpr, revision: c.revision,
    platformCampaignId: c.platformCampaignId, launchMode: c.launchMode, launchedBy: c.launchedBy, launchedAt: c.launchedAt?.toISOString() ?? null, pausedReason: c.pausedReason,
    editedBy: c.editedBy, canEdit: c.status === 'draft', payloadHash: adHash(targetOf(c)),
    approved: !!approval, approvalExpiresAt: approval?.expiresAt?.toISOString() ?? null, approvedBy: approval?.decidedBy ?? null,
    checklist: [
      { label: 'Approved creatives', state: creativeProblems.length ? 'blocked' : 'done', detail: creativeProblems[0] ?? null },
      { label: 'Audience and places set', state: c.audience.locations.trim() ? 'done' : 'blocked', detail: null },
      { label: 'Budget and dates within the limits', state: limitProblems.length ? 'blocked' : 'done', detail: limitProblems[0] ?? null },
      { label: 'Approval of this exact plan', state: launched || approval ? 'done' : 'waiting', detail: approval ? 'Valid until ' + approval.expiresAt?.toISOString() : null },
      { label: 'Launch and log the platform campaign id', state: launched ? 'done' : 'waiting', detail: launched ? c.platformCampaignId : conn ? null : 'No platform is connected: create it there, then confirm with its id' },
    ],
    problems: launched ? [] : problems, committedNpr, remainingNpr: Math.max(0, limits.capNpr - committedNpr),
    results: rows.map((x) => ({ day: x.day, spendNpr: x.spendNpr, impressions: x.impressions, clicks: x.clicks, leads: x.leads, conversions: x.conversions, source: x.source, note: x.note })),
    totals, capReached: capReached(c, totals.spendNpr), advice: launched ? advice(c, totals) : null,
  };
}
