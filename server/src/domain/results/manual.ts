// A number the owner typed from the platform's own screen, with a note saying where it came from.
import { resultMetrics } from '../../db/schema/results.ts';
import type { Tx } from '../../db/tenant.ts';
import { ConflictError, ValidationError } from '../../http/errors.ts';
import { cleanCut, stripInvisible } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { getChannel, getJob } from '../publish/index.ts';
import { campaignOf } from './ingest.ts';
import { hasAny, METRICS, type Metrics } from './metrics.ts';
import { currentActor } from '../../auth/context.ts';

export const NOTE_MAX = 300;

/** Stores the owner's numbers for a published post, replacing what was there. Fields left out are not reported (null), not zero. */
export async function recordManual(tx: Tx, brandId: string, jobId: string, input: Partial<Metrics> & { note: string }, now = new Date()) {
  const job = await getJob(tx, brandId, jobId); // NotFoundError for another brand's job
  if (job.state !== 'published') throw new ConflictError('Only a published post has results');
  const note = cleanCut(stripInvisible(input.note), NOTE_MAX);
  if (!note) throw new ValidationError('Say where the numbers came from');
  const v = Object.fromEntries(METRICS.map((k) => [k, input[k] ?? null])) as Metrics;
  if (!hasAny(v)) throw new ValidationError('Enter at least one number');
  const platform = (await getChannel(tx, brandId, job.channelId)).platform;
  const campaignId = await campaignOf(tx, brandId, job.draftId);
  const [row] = await tx.insert(resultMetrics)
    .values({ brandId, jobId, channelId: job.channelId, platform, draftId: job.draftId, campaignId, ...v, source: 'manual', note, measuredAt: now })
    .onConflictDoUpdate({ target: [resultMetrics.brandId, resultMetrics.jobId], set: { ...v, campaignId, source: 'manual', note, measuredAt: now } })
    .returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'results.metrics.manual', objectType: 'publish_job', objectId: jobId, result: 'ok', reason: note });
  return row!;
}
