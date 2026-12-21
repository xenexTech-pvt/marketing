// Conversions and revenue the owner typed, and the funnel that reads them with the posts' numbers. Prachaar records no
// sales, so nothing below the clicks is ever estimated: a step with no entry is empty.
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { currentActor } from '../../auth/context.ts';
import { resultOutcomes } from '../../db/schema/results.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { NotFoundError, ValidationError } from '../../http/errors.ts';
import { cleanCut, stripInvisible } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { listCampaigns } from '../plan/index.ts';
import { rollup, postsWithMetrics } from './overview.ts';

export type Outcome = typeof resultOutcomes.$inferSelect;
export const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const validDay = (s: string) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && ymd(new Date(`${s}T00:00:00Z`)) === s;

export async function recordOutcome(
  tx: Tx, brandId: string, i: { kind: Outcome['kind']; value: number; day: string; campaignId?: string; note: string }, now = new Date(),
): Promise<Outcome> {
  const note = cleanCut(stripInvisible(i.note), 300);
  if (!note) throw new ValidationError('Say where the figure came from');
  if (!validDay(i.day)) throw new ValidationError('Not a date');
  if (i.day > ymd(new Date(now.getTime() + DAY))) throw new ValidationError('A figure cannot be for a day that has not come');
  if (i.campaignId && !(await listCampaigns(tx, brandId)).some((c) => c.id === i.campaignId)) throw new NotFoundError('campaign', i.campaignId);
  const [row] = await tx.insert(resultOutcomes).values({ brandId, kind: i.kind, value: i.value, day: i.day, campaignId: i.campaignId ?? null, note, enteredBy: currentActor() }).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'results.outcome.add', objectType: 'result_outcome', objectId: row!.id, result: 'ok', reason: `${i.kind} ${i.value}: ${note}` });
  return row!;
}

export async function deleteOutcome(tx: Tx, brandId: string, id: string): Promise<void> {
  const [row] = isUuid(id) ? await tx.delete(resultOutcomes).where(and(eq(resultOutcomes.id, id), eq(resultOutcomes.brandId, brandId))).returning() : [];
  if (!row) throw new NotFoundError('result_outcome', id);
  await audit(tx, { brandId, actor: currentActor(), action: 'results.outcome.delete', objectType: 'result_outcome', objectId: id, result: 'ok', reason: `${row.kind} ${row.value}` });
}

export async function outcomesBetween(tx: Tx, brandId: string, from: Date, to: Date): Promise<Outcome[]> {
  return tx.select().from(resultOutcomes)
    .where(and(eq(resultOutcomes.brandId, brandId), gte(resultOutcomes.day, ymd(from)), lte(resultOutcomes.day, ymd(to))))
    .orderBy(desc(resultOutcomes.day), desc(resultOutcomes.createdAt));
}

const sum = (rows: Outcome[], kind: Outcome['kind']): number | null => {
  const r = rows.filter((o) => o.kind === kind);
  return r.length ? r.reduce((s, o) => s + o.value, 0) : null;
};

export async function funnel(tx: Tx, brandId: string, days: number, now = new Date()) {
  const from = new Date(now.getTime() - days * DAY);
  const posts = await postsWithMetrics(tx, brandId, { from, to: new Date(now.getTime() + 1000) });
  const totals = rollup('all', 'All posts', posts);
  const entries = await outcomesBetween(tx, brandId, from, now);
  const campaigns = new Map((await listCampaigns(tx, brandId)).map((c) => [c.id, c.name]));
  return {
    days,
    steps: [
      { key: 'reached' as const, label: 'Reached', value: totals.reach, source: 'results' as const },
      { key: 'clicks' as const, label: 'Link clicks', value: totals.clicks, source: 'results' as const },
      { key: 'leads' as const, label: 'Leads', value: sum(entries, 'leads'), source: 'entered' as const },
      { key: 'customers' as const, label: 'Customers', value: sum(entries, 'customers'), source: 'entered' as const },
      { key: 'orders' as const, label: 'Orders', value: sum(entries, 'orders'), source: 'entered' as const },
      { key: 'revenue_npr' as const, label: 'Revenue (NPR)', value: sum(entries, 'revenue_npr'), source: 'entered' as const },
    ],
    entries: entries.map((o) => ({ ...o, campaignName: o.campaignId ? campaigns.get(o.campaignId) ?? null : null })),
  };
}
