// One click to several accounts: the approval and a job per account in one transaction, so a refusal for one leaves nothing behind.
import type { ApprovedFact } from '../../contracts/common.ts';
import type { Tx } from '../../db/tenant.ts';
import { approve } from '../approve/index.ts';
import { getBrand } from '../brands/index.ts';
import type { Job } from './jobs.ts';
import type { Reads } from './reads.ts';
import { parseAt, safeTimezone, scheduleJob } from './schedule.ts';

/** "Now" is this far ahead: a time already past is refused, and the checks take a moment. The scheduler picks it up at its next minute. */
const NOW_LEAD_MS = 10_000;

export async function postDraft(
  tx: Tx, brandId: string, i: { draftId: string; payloadHash: string; channelIds: string[]; scheduledAt?: string; reviewNote?: string }, facts: ApprovedFact[], r: Reads,
): Promise<{ timezone: string; scheduledAt: Date; jobs: Job[] }> {
  const { timezone } = await getBrand(tx, brandId);
  const at = i.scheduledAt ? parseAt(i.scheduledAt, timezone) : new Date(Date.now() + NOW_LEAD_MS);
  const [channelId, ...alsoChannelIds] = [...new Set(i.channelIds.map((c) => c.toLowerCase()))];
  const scheduledAt = at.toISOString();
  await approve(tx, brandId, { draftId: i.draftId, payloadHash: i.payloadHash, channelId: channelId!, alsoChannelIds, scheduledAt, reviewNote: i.reviewNote }, facts);
  const jobs: Job[] = [];
  for (const id of [channelId!, ...alsoChannelIds]) jobs.push(await scheduleJob(tx, brandId, { draftId: i.draftId, channelId: id, scheduledAt }, facts, r));
  return { timezone: safeTimezone(timezone), scheduledAt: at, jobs };
}
