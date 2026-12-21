// Ad campaign plans: create, edit, check against the limits, approve the exact plan, and record the launch.
import { and, desc, eq } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/paid.ts';
import { adCampaigns, adResults, type AdAudience, type AdCreative } from '../../db/schema/paid.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { cleanCut, stripInvisible } from '../../text/normalise.ts';
import { approveAd, validAdApproval, adHash, type AdTarget } from '../approve/index.ts';
import { audit } from '../audit/index.ts';
import { approvedFacts, listSubjects } from '../knowledge/index.ts';
import { AdsConnectorError, connectorFor } from './connector.ts';
import { committed, getLimits, isOver, today } from './limits.ts';
import { reads, type Reads } from './reads.ts';
import { advice, summarise, capReached } from './totals.ts';
import { currentActor } from '../../auth/context.ts';

export type Campaign = typeof adCampaigns.$inferSelect;
type Input = z.infer<typeof C.CampaignInput>;

const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
const validDay = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export async function getCampaign(tx: Tx, brandId: string, id: string, lock = false): Promise<Campaign> {
  const q = tx.select().from(adCampaigns).where(and(eq(adCampaigns.id, id), eq(adCampaigns.brandId, brandId)));
  const [row] = isUuid(id) ? await (lock ? q.for('update') : q) : [];
  if (!row) throw new NotFoundError('ad_campaign', id);
  return row;
}

/** The audience as stored: the segment must be this brand's own (NotFoundError otherwise). */
async function audienceOf(tx: Tx, brandId: string, a: z.infer<typeof C.AudienceInput>): Promise<AdAudience> {
  let segmentName: string | null = null;
  if (a.segmentId !== null) {
    const seg = isUuid(a.segmentId) ? (await listSubjects(tx, brandId, 'segment')).find((s) => s.id.toLowerCase() === a.segmentId!.toLowerCase()) : undefined;
    if (!seg) throw new NotFoundError('segment', a.segmentId);
    segmentName = seg.name;
  }
  if (a.ageMin !== null && a.ageMax !== null && a.ageMin > a.ageMax) throw new ValidationError('The youngest age is above the oldest');
  return { segmentId: a.segmentId, segmentName, locations: cleanCut(stripInvisible(a.locations), 300), ageMin: a.ageMin, ageMax: a.ageMax, languages: a.languages.map((l) => cleanCut(stripInvisible(l), 40)) };
}

/** Each creative is a ready draft of this brand with a valid approval, pinned at its current version and files (NotFoundError for another brand's draft). */
async function creativesOf(tx: Tx, brandId: string, ids: string[], r: Reads): Promise<AdCreative[]> {
  const facts = await approvedFacts(tx, brandId);
  const out: AdCreative[] = [];
  for (const id of [...new Set(ids.map((i) => i.toLowerCase()))]) {
    const d = await r.getDraft(tx, brandId, id, facts);
    if (!d) throw new NotFoundError('studio_draft', id);
    if (d.status !== 'ready' || !(await r.approved(tx, brandId, d.id, facts))) throw new ConflictError(`"${d.title}" is not an approved draft: approve it in Approve first`);
    out.push({ draftId: d.id, version: d.currentVersion, title: d.title, renders: d.renders });
  }
  return out;
}

function checkPlan(i: { dailyBudgetNpr: number; totalBudgetNpr: number; startsOn: string; endsOn: string }) {
  if (!validDay(i.startsOn) || !validDay(i.endsOn)) throw new ValidationError('A date is not a real day');
  if (i.endsOn < i.startsOn) throw new ValidationError('The end date is before the start date');
  if (i.dailyBudgetNpr > i.totalBudgetNpr) throw new ValidationError('The daily budget is above the total budget');
  const days = daysBetween(i.startsOn, i.endsOn);
  if (i.dailyBudgetNpr * days > i.totalBudgetNpr) throw new ValidationError(`${i.dailyBudgetNpr} a day for ${days} days is ${i.dailyBudgetNpr * days} NPR, above the total budget of ${i.totalBudgetNpr}`);
}

export async function createCampaign(tx: Tx, brandId: string, input: Input, r: Reads = reads()): Promise<Campaign> {
  checkPlan(input);
  const audience = await audienceOf(tx, brandId, input.audience);
  const creatives = await creativesOf(tx, brandId, input.creativeDraftIds, r);
  const actor = currentActor();
  const [row] = await tx.insert(adCampaigns).values({
    brandId, name: cleanCut(stripInvisible(input.name), 120), objective: input.objective, audience, creatives, dailyBudgetNpr: input.dailyBudgetNpr, totalBudgetNpr: input.totalBudgetNpr,
    startsOn: input.startsOn, endsOn: input.endsOn, allowedCostNpr: input.allowedCostNpr, editedBy: actor,
  }).returning();
  await audit(tx, { brandId, actor, action: 'paid.campaign.create', objectType: 'ad_campaign', objectId: row!.id, objectVersion: 1, result: 'ok' });
  return row!;
}

/** Edits a draft plan. Any change makes a new revision, so an approval of the old one no longer matches. A launched campaign is not edited: plan a new one. */
export async function updateCampaign(tx: Tx, brandId: string, id: string, patch: Partial<Input>, r: Reads = reads()): Promise<Campaign> {
  const c = await getCampaign(tx, brandId, id, true);
  if (c.status !== 'draft') throw new ConflictError('Only a plan that has not launched can be edited. Plan a new campaign instead');
  const next = { dailyBudgetNpr: c.dailyBudgetNpr, totalBudgetNpr: c.totalBudgetNpr, startsOn: c.startsOn, endsOn: c.endsOn, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as typeof c;
  checkPlan(next);
  const set: Partial<typeof adCampaigns.$inferInsert> = {};
  if (patch.name !== undefined) set.name = cleanCut(stripInvisible(patch.name), 120);
  if (patch.objective !== undefined) set.objective = patch.objective;
  if (patch.audience !== undefined) set.audience = await audienceOf(tx, brandId, patch.audience);
  if (patch.creativeDraftIds !== undefined) set.creatives = await creativesOf(tx, brandId, patch.creativeDraftIds, r);
  for (const k of ['dailyBudgetNpr', 'totalBudgetNpr', 'startsOn', 'endsOn', 'allowedCostNpr'] as const) if (patch[k] !== undefined) (set as Record<string, unknown>)[k] = patch[k];
  const actor = currentActor();
  const [row] = await tx.update(adCampaigns).set({ ...set, revision: c.revision + 1, editedBy: actor, updatedAt: new Date() }).where(eq(adCampaigns.id, id)).returning();
  await audit(tx, { brandId, actor, action: 'paid.campaign.edit', objectType: 'ad_campaign', objectId: id, objectVersion: row!.revision, result: 'ok' });
  return row!;
}

export const targetOf = (c: Campaign): AdTarget => ({
  campaignId: c.id, revision: c.revision, platform: c.platform, objective: c.objective, audience: c.audience,
  creatives: c.creatives.map((x) => ({ draftId: x.draftId, version: x.version, renders: x.renders })),
  dailyBudgetNpr: c.dailyBudgetNpr, totalBudgetNpr: c.totalBudgetNpr, startsOn: c.startsOn, endsOn: c.endsOn,
});

/** Why this campaign may not be approved or launched now. Empty means it may. The limits are read today, not as they were when it was planned. */
export async function problemsOf(tx: Tx, brandId: string, c: Campaign, r: Reads = reads(), now = new Date()): Promise<{ problems: string[]; limitProblems: string[]; creativeProblems: string[]; committedNpr: number }> {
  const limits = await getLimits(tx, brandId);
  const others = await committed(tx, brandId, c.id, now);
  const limitProblems: string[] = [];
  if (limits.capNpr === 0) limitProblems.push('No spend limit is set. An Owner must set the account, campaign and daily caps first');
  if (c.dailyBudgetNpr > limits.dailyCapNpr) limitProblems.push(`The daily budget of ${c.dailyBudgetNpr} is above the daily cap of ${limits.dailyCapNpr}`);
  if (c.totalBudgetNpr > limits.campaignCapNpr) limitProblems.push(`The total budget of ${c.totalBudgetNpr} is above the campaign cap of ${limits.campaignCapNpr}`);
  if (others + c.totalBudgetNpr > limits.capNpr) limitProblems.push(`${others} is already committed; adding ${c.totalBudgetNpr} goes over the account cap of ${limits.capNpr}`);
  const creativeProblems: string[] = [];
  if (!c.creatives.length) creativeProblems.push('Add at least one approved creative');
  const facts = await approvedFacts(tx, brandId);
  for (const x of c.creatives) {
    const d = await r.getDraft(tx, brandId, x.draftId, facts);
    if (!d) creativeProblems.push(`"${x.title}" no longer exists`);
    else if (d.currentVersion !== x.version || JSON.stringify(d.renders) !== JSON.stringify(x.renders)) creativeProblems.push(`"${x.title}" changed after it was added: add it again`);
    else if (d.status !== 'ready' || !(await r.approved(tx, brandId, d.id, facts))) creativeProblems.push(`"${x.title}" is no longer approved`);
  }
  const problems = [...creativeProblems, ...limitProblems];
  if (!c.audience.locations.trim()) problems.push('Set where the ads are shown');
  if (c.endsOn < today(now)) problems.push('The end date has passed');
  return { problems, limitProblems, creativeProblems, committedNpr: others };
}

/** An approver approves exactly this plan: its creatives and files, audience, budgets and dates. Refused while anything is over a limit. */
export async function approveCampaign(tx: Tx, brandId: string, id: string, sentHash: string, r: Reads = reads()): Promise<Campaign> {
  const c = await getCampaign(tx, brandId, id, true);
  if (c.status !== 'draft') throw new ConflictError('This campaign has already launched');
  const { problems } = await problemsOf(tx, brandId, c, r);
  if (problems.length) throw new ConflictError(problems[0]!);
  await approveAd(tx, brandId, targetOf(c), sentHash, c.editedBy);
  return c;
}

async function mustBeApproved(tx: Tx, brandId: string, c: Campaign) {
  if (!(await validAdApproval(tx, brandId, targetOf(c)))) throw new ConflictError('This exact plan has no valid approval: it changed, lapsed, or was never approved');
}

/**
 * Records the launch. It needs a valid approval of exactly this revision and no limit problem. With a connected platform and no id typed, the
 * connector creates the campaign; with none connected (the case today) the owner creates it in the platform and confirms here with its
 * campaign id, and nothing is sent from here. A connector that does not answer leaves the plan as it was: nothing is retried, check the platform and confirm by hand.
 */
export async function launchCampaign(tx: Tx, brandId: string, id: string, platformCampaignId?: string, r: Reads = reads()): Promise<Campaign> {
  const c = await getCampaign(tx, brandId, id, true);
  if (c.status !== 'draft') throw new ConflictError('This campaign has already launched');
  await mustBeApproved(tx, brandId, c);
  const { problems } = await problemsOf(tx, brandId, c, r);
  if (problems.length) throw new ConflictError(problems[0]!);
  let mode: 'manual' | 'connector' = 'manual';
  let external = platformCampaignId ? cleanCut(stripInvisible(platformCampaignId), 100) : '';
  if (!external) {
    const conn = await connectorFor(brandId);
    if (!conn) throw new ConflictError('No ad platform is connected. Create the campaign in the platform yourself, then confirm here with its campaign id');
    try {
      external = (await conn.launch({
        campaignId: c.id, revision: c.revision, name: c.name, objective: c.objective, dailyBudgetNpr: c.dailyBudgetNpr, totalBudgetNpr: c.totalBudgetNpr,
        startsOn: c.startsOn, endsOn: c.endsOn, audience: c.audience, creatives: c.creatives.map((x) => ({ draftId: x.draftId, version: x.version })),
      }, `${c.id}:${c.revision}`)).platformCampaignId;
    } catch (e) {
      if (e instanceof AdsConnectorError) throw new ConflictError(e.kind === 'timeout' ? 'The ad platform did not answer, so it is not known whether the campaign was created. Check the platform, then confirm here with its campaign id' : `The ad platform refused it: ${e.message}`);
      throw e;
    }
    mode = 'connector';
  }
  const actor = currentActor();
  const [row] = await tx.update(adCampaigns).set({ status: 'launched', platformCampaignId: external, launchMode: mode, launchedBy: actor, launchedAt: new Date(), updatedAt: new Date() }).where(eq(adCampaigns.id, id)).returning();
  await audit(tx, { brandId, actor, action: `paid.campaign.launch.${mode}`, objectType: 'ad_campaign', objectId: id, objectVersion: c.revision, result: 'ok', reason: `platform id ${external}; ${c.dailyBudgetNpr} a day, ${c.totalBudgetNpr} total, ${c.startsOn} to ${c.endsOn}` });
  return row!;
}

export async function pauseCampaign(tx: Tx, brandId: string, id: string, reason: string): Promise<Campaign> {
  const c = await getCampaign(tx, brandId, id, true);
  if (c.status !== 'launched') throw new ConflictError('Only a running campaign can be paused');
  const conn = c.launchMode === 'connector' && c.platformCampaignId ? await connectorFor(brandId) : null;
  if (conn) await conn.pause(c.platformCampaignId!);
  const note = cleanCut(stripInvisible(reason), 300);
  const [row] = await tx.update(adCampaigns).set({ status: 'paused', pausedReason: note, updatedAt: new Date() }).where(eq(adCampaigns.id, id)).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'paid.campaign.pause', objectType: 'ad_campaign', objectId: id, result: 'ok', reason: note });
  return row!;
}

/** Resumes a paused campaign. Refused once its total budget is spent, its dates are over, or it is over a limit today. */
export async function resumeCampaign(tx: Tx, brandId: string, id: string, r: Reads = reads()): Promise<Campaign> {
  const c = await getCampaign(tx, brandId, id, true);
  if (c.status !== 'paused') throw new ConflictError('Only a paused campaign can be resumed');
  const spend = summarise(await tx.select().from(adResults).where(and(eq(adResults.brandId, brandId), eq(adResults.campaignId, id)))).spendNpr;
  if (capReached(c, spend)) throw new ConflictError('The total budget is spent: this campaign cannot resume');
  if (isOver(c)) throw new ConflictError('The end date has passed');
  const { limitProblems } = await problemsOf(tx, brandId, c, r);
  if (limitProblems.length) throw new ConflictError(limitProblems[0]!);
  const conn = c.launchMode === 'connector' && c.platformCampaignId ? await connectorFor(brandId) : null;
  if (conn) await conn.resume(c.platformCampaignId!);
  const [row] = await tx.update(adCampaigns).set({ status: 'launched', pausedReason: null, updatedAt: new Date() }).where(eq(adCampaigns.id, id)).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'paid.campaign.resume', objectType: 'ad_campaign', objectId: id, result: 'ok' });
  return row!;
}

export const listCampaigns = (tx: Tx, brandId: string) => tx.select().from(adCampaigns).where(eq(adCampaigns.brandId, brandId)).orderBy(desc(adCampaigns.createdAt));

export { advice };
