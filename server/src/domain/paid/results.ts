// A campaign's numbers by day: fetched from the connected platform, or typed from the platform's own screen with a note saying where they came from.
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/paid.ts';
import { adCampaigns, adResults } from '../../db/schema/paid.ts';
import type { Tx } from '../../db/tenant.ts';
import { ConflictError, ValidationError } from '../../http/errors.ts';
import { cleanCut, stripInvisible } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { connectorFor } from './connector.ts';
import { getCampaign } from './campaigns.ts';
import { summarise, type Totals } from './totals.ts';
import { currentActor } from '../../auth/context.ts';

export const resultRows = (tx: Tx, brandId: string, campaignId: string) =>
  tx.select().from(adResults).where(and(eq(adResults.brandId, brandId), eq(adResults.campaignId, campaignId))).orderBy(asc(adResults.day));

/** One day's numbers for a campaign that has launched, replacing what was there. A number left out is not reported (null), not zero. */
export async function recordResults(tx: Tx, brandId: string, id: string, input: z.infer<typeof C.ResultsBody>) {
  const c = await getCampaign(tx, brandId, id);
  if (c.status === 'draft') throw new ConflictError('A campaign that has not launched has no results');
  if (input.day < c.startsOn || input.day > c.endsOn) throw new ValidationError('That day is outside the campaign dates');
  const note = cleanCut(stripInvisible(input.note), 300);
  if (!note) throw new ValidationError('Say where the numbers came from');
  const v = { spendNpr: input.spendNpr, impressions: input.impressions ?? null, clicks: input.clicks ?? null, leads: input.leads ?? null, conversions: input.conversions ?? null };
  const [row] = await tx.insert(adResults).values({ brandId, campaignId: id, day: input.day, ...v, source: 'manual', note })
    .onConflictDoUpdate({ target: [adResults.brandId, adResults.campaignId, adResults.day], set: { ...v, source: 'manual', note } }).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'paid.results.manual', objectType: 'ad_campaign', objectId: id, result: 'ok', reason: `${input.day}: ${input.spendNpr} NPR; ${note}` });
  return row!;
}

/** Fetches every launched campaign's days from the connected platform, never overwriting a day typed by hand. Without a connector it fetches nothing and says so. */
export async function syncResults(tx: Tx, brandId: string): Promise<{ fetched: number; connected: boolean; message: string }> {
  const conn = await connectorFor(brandId);
  if (!conn) return { fetched: 0, connected: false, message: 'No ad platform is connected. Type the numbers from the platform\'s own screen.' };
  let fetched = 0;
  const rows = await tx.select().from(adCampaigns).where(eq(adCampaigns.brandId, brandId));
  for (const c of rows) {
    if (c.status === 'draft' || !c.platformCampaignId) continue;
    const days = await conn.fetchResults(c.platformCampaignId, c.startsOn);
    const manual = new Set((await resultRows(tx, brandId, c.id)).filter((r) => r.source === 'manual').map((r) => r.day));
    for (const d of days) {
      if (manual.has(d.day) || d.day < c.startsOn || d.day > c.endsOn) continue;
      const v = { spendNpr: d.spendNpr, impressions: d.impressions, clicks: d.clicks, leads: d.leads, conversions: d.conversions };
      await tx.insert(adResults).values({ brandId, campaignId: c.id, day: d.day, ...v, source: 'platform' })
        .onConflictDoUpdate({ target: [adResults.brandId, adResults.campaignId, adResults.day], set: { ...v, source: 'platform' } });
      fetched += 1;
    }
  }
  return { fetched, connected: true, message: `Fetched ${fetched} day${fetched === 1 ? '' : 's'}` };
}

/** What Results reads: the brand's ad spend and what it bought between two days (inclusive), over every campaign. */
export async function paidSummary(tx: Tx, brandId: string, range: { from: Date; to: Date }): Promise<Totals & { campaigns: number }> {
  const from = range.from.toISOString().slice(0, 10);
  const to = range.to.toISOString().slice(0, 10);
  const rows = await tx.select().from(adResults).where(and(eq(adResults.brandId, brandId), gte(adResults.day, from), lte(adResults.day, to)));
  return { ...summarise(rows), campaigns: new Set(rows.map((r) => r.campaignId)).size };
}
