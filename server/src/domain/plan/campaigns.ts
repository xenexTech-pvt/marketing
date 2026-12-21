import { and, desc, eq } from 'drizzle-orm';
import { campaigns } from '../../db/schema/plan.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { listSubjects } from '../knowledge/index.ts';
import { listOpportunities } from '../research/index.ts';
import { isDay } from './dates.ts';
import { currentActor } from '../../auth/context.ts';

export type Campaign = typeof campaigns.$inferSelect;
type Fields = Pick<typeof campaigns.$inferInsert, 'name' | 'objective' | 'status' | 'startsOn' | 'endsOn' | 'segmentId' | 'budgetNpr' | 'primaryKpi' | 'kpiTarget' | 'kpiBaseline'>;

function check(f: { startsOn?: string | null; endsOn?: string | null; segmentId?: string | null }) {
  for (const d of [f.startsOn, f.endsOn]) if (d && !isDay(d)) throw new ValidationError('Dates are YYYY-MM-DD');
  if (f.startsOn && f.endsOn && f.endsOn < f.startsOn) throw new ValidationError('ends_on is before starts_on');
  if (f.segmentId && !isUuid(f.segmentId)) throw new ValidationError('segmentId is not an id');
}

/** 404 (denied) unless segmentId, when given, is a segment of this brand. */
export async function assertSegment(tx: Tx, brandId: string, segmentId: string | null | undefined): Promise<void> {
  if (segmentId && !(await listSubjects(tx, brandId, 'segment')).some((s) => s.id === segmentId)) throw new NotFoundError('segment', segmentId);
}

/** An opportunity must be this brand's and accepted: another brand's is a 404 (denied), a dismissed or new one a 400. */
export async function createCampaign(
  tx: Tx, brandId: string, i: Omit<Fields, 'status'> & { opportunityId?: string | null },
): Promise<Campaign> {
  check(i);
  await assertSegment(tx, brandId, i.segmentId);
  if (i.opportunityId) {
    const opp = isUuid(i.opportunityId) ? (await listOpportunities(tx, brandId)).find((o) => o.id === i.opportunityId) : undefined;
    if (!opp) throw new NotFoundError('opportunity', i.opportunityId);
    if (opp.status !== 'accepted') throw new ValidationError(`The opportunity is ${opp.status}; accept it first`);
  }
  const [row] = await tx.insert(campaigns).values({ ...i, brandId }).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'plan.campaign.create', objectType: 'campaign', objectId: row!.id, result: 'ok' });
  return row!;
}

export async function getCampaign(tx: Tx, brandId: string, id: string): Promise<Campaign> {
  const [row] = isUuid(id) ? await tx.select().from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.brandId, brandId))) : [];
  if (!row) throw new NotFoundError('campaign', id);
  return row;
}

export async function updateCampaign(tx: Tx, brandId: string, id: string, patch: Partial<Fields>): Promise<Campaign> {
  const cur = await getCampaign(tx, brandId, id);
  check({ startsOn: cur.startsOn, endsOn: cur.endsOn, ...patch });
  await assertSegment(tx, brandId, patch.segmentId);
  const set: Record<string, unknown> = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  // A new budget gives a refused task another chance: the over-budget banner goes until a task is refused again.
  if (patch.budgetNpr !== undefined) Object.assign(set, { capBlockedAt: null, capBlockedNpr: null });
  if (patch.status === 'paused' && cur.status !== 'paused') Object.assign(set, { pausedAt: new Date(), pausedBy: currentActor() });
  if (patch.status && patch.status !== 'paused' && cur.status === 'paused') Object.assign(set, { pausedAt: null, pausedBy: null });
  const [row] = Object.keys(set).length ? await tx.update(campaigns).set(set).where(eq(campaigns.id, id)).returning() : [cur];
  await audit(tx, { brandId, actor: currentActor(), action: 'plan.campaign.update', objectType: 'campaign', objectId: id, result: 'ok' });
  return row!;
}

/** Stops the campaign's tasks: it leaves week drafting and brief drafts are refused until it is resumed. Only an active campaign can be paused. */
export async function pauseCampaign(tx: Tx, brandId: string, id: string): Promise<Campaign> {
  const cur = await getCampaign(tx, brandId, id);
  if (cur.status !== 'active') throw new ConflictError(`Only an active campaign can be paused; this one is ${cur.status}`);
  return updateCampaign(tx, brandId, id, { status: 'paused' });
}

export async function resumeCampaign(tx: Tx, brandId: string, id: string): Promise<Campaign> {
  const cur = await getCampaign(tx, brandId, id);
  if (cur.status !== 'paused') throw new ConflictError(`Only a paused campaign can be resumed; this one is ${cur.status}`);
  return updateCampaign(tx, brandId, id, { status: 'active' });
}

export async function listCampaigns(tx: Tx, brandId: string, status?: Campaign['status']): Promise<Campaign[]> {
  return tx.select().from(campaigns)
    .where(and(eq(campaigns.brandId, brandId), status ? eq(campaigns.status, status) : undefined)).orderBy(desc(campaigns.createdAt));
}
