// The spend limits. Whole NPR. A cap of 0 means nothing may launch. Only an Owner changes them (the permission map), and each change is audited.
import { and, eq, ne } from 'drizzle-orm';
import { adCampaigns, adResults, paidSettings } from '../../db/schema/paid.ts';
import type { Tx } from '../../db/tenant.ts';
import { config } from '../../config.ts';
import { ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { currentActor } from '../../auth/context.ts';

export type Limits = { capNpr: number; dailyCapNpr: number; campaignCapNpr: number; ceilingNpr: number; updatedBy: string | null };
export const ceiling = () => Number(config.ADS_CAP_CEILING_NPR);

export async function getLimits(tx: Tx, brandId: string): Promise<Limits> {
  const [s] = await tx.select().from(paidSettings).where(eq(paidSettings.brandId, brandId));
  return { capNpr: s?.capNpr ?? 0, dailyCapNpr: s?.dailyCapNpr ?? 0, campaignCapNpr: s?.campaignCapNpr ?? 0, ceilingNpr: ceiling(), updatedBy: s?.updatedBy ?? null };
}

/** Sets the limits. Every change is audited with the old and new figures; a cap above the deployment's ceiling is refused, and so is a campaign or daily cap above the account cap. */
export async function setLimits(tx: Tx, brandId: string, input: { capNpr: number; dailyCapNpr: number; campaignCapNpr: number }): Promise<Limits> {
  if (input.capNpr > ceiling()) throw new ValidationError(`The account cap cannot be above ${ceiling().toLocaleString('en')} NPR, the ceiling set for this deployment`);
  if (input.campaignCapNpr > input.capNpr) throw new ValidationError('The campaign cap cannot be above the account cap');
  if (input.dailyCapNpr > input.campaignCapNpr) throw new ValidationError('The daily cap cannot be above the campaign cap');
  const before = await getLimits(tx, brandId);
  const actor = currentActor();
  await tx.insert(paidSettings).values({ brandId, ...input, updatedBy: actor })
    .onConflictDoUpdate({ target: [paidSettings.brandId], set: { ...input, updatedBy: actor } });
  const raised = input.capNpr > before.capNpr || input.dailyCapNpr > before.dailyCapNpr || input.campaignCapNpr > before.campaignCapNpr;
  await audit(tx, {
    brandId, actor, action: raised ? 'paid.limits.raised' : 'paid.limits.set', objectType: 'paid_settings', objectId: brandId, result: 'ok',
    reason: `account ${before.capNpr} to ${input.capNpr}, campaign ${before.campaignCapNpr} to ${input.campaignCapNpr}, daily ${before.dailyCapNpr} to ${input.dailyCapNpr}`,
  });
  return getLimits(tx, brandId);
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** A launched or paused campaign is over once its end date has passed. */
export const isOver = (c: { status: string; endsOn: string }, now = new Date()) => (c.status === 'launched' || c.status === 'paused') && c.endsOn < today(now);

/**
 * What the brand has committed to spend: the total budget of each launched or paused campaign, and only what it really spent for one that is over
 * (or marked ended). `exceptId` leaves one campaign out, the one being checked.
 */
export async function committed(tx: Tx, brandId: string, exceptId?: string, now = new Date()): Promise<number> {
  const rows = await tx.select().from(adCampaigns).where(and(eq(adCampaigns.brandId, brandId), exceptId ? ne(adCampaigns.id, exceptId) : undefined));
  const spent = new Map<string, number>();
  for (const r of await tx.select().from(adResults).where(eq(adResults.brandId, brandId))) spent.set(r.campaignId, (spent.get(r.campaignId) ?? 0) + r.spendNpr);
  let sum = 0;
  for (const c of rows) {
    if (c.status === 'draft') continue;
    sum += c.status === 'ended' || isOver(c, now) ? spent.get(c.id) ?? 0 : Math.max(c.totalBudgetNpr, spent.get(c.id) ?? 0);
  }
  return sum;
}
