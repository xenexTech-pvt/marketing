// The gate for launching an ad campaign (Paid). The same append-only approvals table, object type `ad_campaign`: Approve stores and checks the
// decision and never reads Paid. The caller works out the exact target (creatives with their file hashes, audience, budget, dates, revision),
// so any edit, even of one rupee or one day, no longer matches.
import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { approvals } from '../../db/schema/approve.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { canonical } from './hash.ts';
import { getSettings } from './settings.ts';
import type { Approval } from './state.ts';
import { currentActor, actorUserId, principal } from '../../auth/context.ts';

/** An ad approval lapses in three days: a launch is meant to follow it. */
export const AD_APPROVAL_HOURS = 72;

export type AdTarget = {
  campaignId: string; revision: number; platform: string; objective: string; audience: unknown;
  creatives: { draftId: string; version: number; renders: { ratio: string; sha256: string; index?: number }[] }[];
  dailyBudgetNpr: number; totalBudgetNpr: number; startsOn: string; endsOn: string;
};

/** Hex SHA-256 of exactly what an approval covers. */
export const adHash = (t: AdTarget): string => createHash('sha256').update(canonical({ type: 'ad_campaign', ...t })).digest('hex');

const latest = async (tx: Tx, brandId: string, campaignId: string, revision: number): Promise<Approval | null> => {
  if (!isUuid(campaignId)) return null;
  const [row] = await tx.select().from(approvals)
    .where(and(eq(approvals.brandId, brandId), eq(approvals.objectType, 'ad_campaign'), eq(approvals.objectId, campaignId), eq(approvals.objectVersion, revision)))
    .orderBy(desc(approvals.seq)).limit(1);
  return row ?? null;
};

/** Records an approver's approval of this exact campaign. The person who planned it cannot approve it (an Owner may only with the brand's own-approval switch on). */
export async function approveAd(tx: Tx, brandId: string, t: AdTarget, sentHash: string, author: string): Promise<Approval> {
  const settings = await getSettings(tx, brandId);
  const who = principal();
  if (who && actorUserId(author) === who.userId && !(who.isOwner && settings.ownerSelfApprove)) throw new ConflictError('Another person must approve this campaign');
  if (settings.paused) throw new ConflictError('Approvals are paused for this brand');
  const hash = adHash(t);
  if (hash !== sentHash) throw new ConflictError('The campaign changed since you opened it: reload it');
  const before = await latest(tx, brandId, t.campaignId, t.revision);
  const now = new Date();
  const [row] = await tx.insert(approvals).values({
    brandId, objectType: 'ad_campaign', objectId: t.campaignId, objectVersion: t.revision, seq: (before?.seq ?? 0) + 1, payloadHash: hash,
    decision: 'approved', risk: 'high', decidedBy: currentActor(), decidedAt: now, expiresAt: new Date(now.getTime() + AD_APPROVAL_HOURS * 3_600_000),
  }).onConflictDoNothing().returning();
  if (!row) throw new ConflictError('This campaign was decided at the same moment: reload it');
  await audit(tx, { brandId, actor: currentActor(), action: 'approve.approved', objectType: 'ad_campaign', objectId: t.campaignId, objectVersion: t.revision, result: 'ok', reason: `payload ${hash}` });
  return row;
}

/** The gate: the latest decision when it approves exactly this target, has not lapsed, and approvals are not paused; else null. */
export async function validAdApproval(tx: Tx, brandId: string, t: AdTarget): Promise<Approval | null> {
  const a = await latest(tx, brandId, t.campaignId, t.revision);
  if (a?.decision !== 'approved' || a.payloadHash !== adHash(t)) return null;
  if (!a.expiresAt || a.expiresAt.getTime() <= Date.now()) return null;
  if ((await getSettings(tx, brandId)).paused) return null;
  return a;
}
