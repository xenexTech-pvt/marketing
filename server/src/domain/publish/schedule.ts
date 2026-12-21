// Scheduling a draft to a channel. Times are stored and compared in UTC; the brand's timezone is used
// only to check the publishing window and to describe a time.
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, lt, ne, notInArray } from 'drizzle-orm';
import type { ApprovedFact } from '../../contracts/common.ts';
import { publishJobs } from '../../db/schema/publish.ts';
import type { Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { getBrand } from '../brands/index.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { getChannel, type Channel } from './channels.ts';
import { captionLength, fits } from './fit.ts';
import { auditJob, getJob, ownerAction, type Job } from './jobs.ts';
import { approvalOf, draftOf, reads, type DraftForPublish, type GateApproval, type Reads } from './reads.ts';
import { getSettings, type PublishSettings } from './settings.ts';
import { nextState } from './state.ts';

const AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/i;

/** The UTC offset of a timezone at an instant, in minutes; null when the timezone is not valid. */
export function offsetAt(timezone: string, at: Date): number | null {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')!.value;
    const m = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name);
    return m ? (m[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0) : null;
  } catch {
    return null;
  }
}

/** The timezone if valid, else UTC, so one brand's bad timezone never breaks a screen. */
export const safeTimezone = (tz: string) => (offsetAt(tz, new Date()) === null ? 'UTC' : tz);

const fmtOffset = (m: number) => `${m < 0 ? '-' : '+'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}`;

/** "2026-12-01 23:00 Asia/Kathmandu": a time as the brand reads it. */
function describeAt(at: Date, timezone: string): string {
  const tz = safeTimezone(timezone);
  const local = new Date(at.getTime() + offsetAt(tz, at)! * 60_000).toISOString();
  return `${local.slice(0, 10)} ${local.slice(11, 16)} ${tz}`;
}

/** An instant from an ISO 8601 time that carries an offset (any offset); offset is null for Z. */
export function parseInstant(s: string): { at: Date; offset: number | null } {
  const m = AT.exec(s.trim());
  if (!m) throw new ValidationError(`"${s}" needs a date, a time and an offset, such as 2026-12-01T10:00:00+05:45`);
  const [, y, mo, d, h, mi, sec = '0', ms = '0', , sign, oh, om] = m;
  const wall = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +sec, +ms.padEnd(3, '0'));
  const w = new Date(wall);
  if (w.getUTCFullYear() !== +y! || w.getUTCMonth() !== +mo! - 1 || w.getUTCDate() !== +d! || w.getUTCHours() !== +h! || w.getUTCMinutes() !== +mi! || +sec > 59)
    throw new ValidationError(`"${s}" is not a real date and time`);
  const offset = sign ? (sign === '-' ? -1 : 1) * (+oh! * 60 + +om!) : null;
  if (offset !== null && (+oh! > 14 || +om! > 59)) throw new ValidationError(`"${s}" has an impossible offset`);
  return { at: new Date(wall - (offset ?? 0) * 60_000), offset };
}

/**
 * Parses a time that must carry an offset. A numeric offset must be the brand timezone's offset at that
 * instant, so a wall-clock time inside a daylight-saving gap (or a wrong offset) is refused; Z is a plain
 * UTC instant and always accepted.
 */
export function parseAt(s: string, timezone: string): Date {
  const { at, offset } = parseInstant(s);
  const tzOffset = offsetAt(timezone, at);
  if (tzOffset === null) throw new ValidationError(`The brand's timezone "${timezone}" is not valid: fix it in the brand settings first`);
  if (offset !== null && offset !== tzOffset)
    throw new ValidationError(
      `${s} does not exist in ${timezone}: its offset at that moment is ${fmtOffset(tzOffset)}, not ${fmtOffset(offset)} (a daylight-saving change?). Use the brand's offset, or UTC with Z`,
    );
  return at;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Refuses a time in the past or outside the publishing window in the brand's timezone. */
function checkWindow(at: Date, timezone: string, s: PublishSettings, now: Date): void {
  if (at.getTime() < now.getTime()) throw new ValidationError(`${describeAt(at, timezone)} is in the past`);
  const local = new Date(at.getTime() + offsetAt(timezone, at)! * 60_000);
  if (s.quietDays.includes(local.getUTCDay())) throw new ValidationError(`${describeAt(at, timezone)} is on a quiet day (${WEEKDAYS[local.getUTCDay()]}): pick another day, or change the quiet days in the publish settings`);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (minute < s.windowStart * 60 || minute >= s.windowEnd * 60)
    throw new ValidationError(`${describeAt(at, timezone)} is outside the publishing hours, ${s.windowStart}:00 to ${s.windowEnd}:00`);
}

/**
 * The start of the next publishing window after `at` in the timezone (a valid one), or null when `at` is inside a window.
 * The window's end is outside it, as in checkWindow.
 */
export function nextWindowStart(at: Date, timezone: string, s: PublishSettings): Date | null {
  const local = new Date(at.getTime() + offsetAt(timezone, at)! * 60_000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (minute >= s.windowStart * 60 && minute < s.windowEnd * 60) return null;
  const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (minute >= s.windowEnd * 60 ? 1 : 0), s.windowStart);
  // The wall-clock start as an instant, with the offset in force at it, so a daylight-saving change that night is followed.
  const guess = wall - offsetAt(timezone, new Date(wall))! * 60_000;
  return new Date(wall - offsetAt(timezone, new Date(guess))! * 60_000);
}

/**
 * Refuses a time closer than the spacing rule to another post of the brand on any channel. The same draft on several channels
 * may go out together, and cancelled, failed and blocked jobs do not count.
 */
async function checkSpacing(tx: Tx, brandId: string, draftId: string, at: Date, timezone: string, s: PublishSettings, exceptJobId?: string): Promise<void> {
  if (s.minSpacingMinutes === 0) return;
  const gap = s.minSpacingMinutes * 60_000;
  const near = await tx
    .select({ id: publishJobs.id, scheduledAt: publishJobs.scheduledAt })
    .from(publishJobs)
    .where(and(
      eq(publishJobs.brandId, brandId),
      ne(publishJobs.draftId, draftId),
      notInArray(publishJobs.state, ['cancelled', 'failed', 'blocked']),
      gt(publishJobs.scheduledAt, new Date(at.getTime() - gap)),
      lt(publishJobs.scheduledAt, new Date(at.getTime() + gap)),
      ...(exceptJobId ? [ne(publishJobs.id, exceptJobId)] : []),
    ))
    .orderBy(asc(publishJobs.scheduledAt))
    .limit(1);
  if (near[0]) throw new ConflictError(`${describeAt(at, timezone)} is within ${s.minSpacingMinutes} minutes of another post at ${describeAt(near[0].scheduledAt, timezone)}: move one, or lower the spacing in the publish settings`);
}

type Checked = { at: Date; channel: Channel; draft: DraftForPublish; approval: GateApproval; settings: PublishSettings };

/** Every check scheduling makes, in the order an owner would want to hear them. */
async function check(tx: Tx, brandId: string, i: { draftId: string; channelId: string; scheduledAt: string; exceptJobId?: string }, facts: ApprovedFact[], r: Reads): Promise<Checked> {
  const [brand, settings] = [await getBrand(tx, brandId), await getSettings(tx, brandId)];
  const at = parseAt(i.scheduledAt, brand.timezone);
  checkWindow(at, brand.timezone, settings, new Date());
  const channel = await getChannel(tx, brandId, i.channelId);
  const draft = await draftOf(r, tx, brandId, i.draftId, facts);
  if (!draft) throw new NotFoundError('draft', i.draftId);
  const approval = await approvalOf(r, tx, brandId, i.draftId, facts);
  if (!approval || approval.objectVersion !== draft.currentVersion) throw new ConflictError('The draft has no valid approval: approve its current version first');
  const to = { channelId: i.channelId, scheduledAt: at };
  if (!(await approvalOf(r, tx, brandId, i.draftId, facts, to)))
    throw new ConflictError(
      approval.scheduledAt
        ? `The approval was given for another account or time (${describeAt(approval.scheduledAt, brand.timezone)}): approve the draft again for this one`
        : 'The approval was given without an account and time: approve the draft again',
    );
  if (new Date(approval.expiresAt).getTime() < at.getTime())
    throw new ConflictError(`The approval expires at ${describeAt(new Date(approval.expiresAt), brand.timezone)}, before that time`);
  if (channel.status !== 'connected') throw new ConflictError(`The channel is ${channel.status === 'disabled' ? 'disabled' : 'waiting to be reconnected'}`);
  const fit = fits({ draft, captionLength: captionLength(draft, channel.platform), platform: channel.platform });
  if (!fit.ok) throw new ConflictError(fit.reason);
  await checkSpacing(tx, brandId, draft.id, at, brand.timezone, settings, i.exceptJobId);
  return { at, channel, draft, approval, settings };
}

/** A job for an approved draft on one channel, bound to the approval's version and payload hash, with its own idempotency key. */
export async function scheduleJob(
  tx: Tx, brandId: string, i: { draftId: string; channelId: string; scheduledAt: string }, facts: ApprovedFact[], rr?: Reads,
): Promise<Job> {
  const r = rr ?? (await reads());
  const c = await check(tx, brandId, i, facts, r);
  // The partial unique index allows one active job per draft and channel; of two racing requests one stores nothing.
  const [job] = await tx
    .insert(publishJobs)
    .values({
      brandId, draftId: c.draft.id, draftVersion: c.approval.objectVersion, payloadHash: c.approval.payloadHash,
      channelId: c.channel.id, scheduledAt: c.at, idempotencyKey: randomUUID(),
    })
    .onConflictDoNothing()
    .returning();
  if (!job) throw new ConflictError('This draft already has an active job on this channel: cancel it first');
  await auditJob(tx, brandId, job, 'schedule', null, 'scheduled', null);
  return job;
}

export async function cancelJob(tx: Tx, brandId: string, jobId: string): Promise<Job> {
  const job = await getJob(tx, brandId, jobId);
  return ownerAction(tx, brandId, job, { type: 'cancel' }, (await getSettings(tx, brandId)).maxAttempts);
}

/** Moves a scheduled or blocked job, with every scheduling check again. The payload must still be the one approved. */
export async function rescheduleJob(tx: Tx, brandId: string, jobId: string, scheduledAt: string, rr?: Reads): Promise<Job> {
  const job = await getJob(tx, brandId, jobId);
  const allowed = nextState(job, { type: 'reschedule', at: new Date() }, 1);
  if (allowed.refused) throw new ConflictError(allowed.refused);
  const r = rr ?? (await reads());
  const c = await check(tx, brandId, { draftId: job.draftId, channelId: job.channelId, scheduledAt, exceptJobId: job.id }, await approvedFacts(tx, brandId), r).catch((e) => {
    // A removed channel is the job's problem, not a 404 of the job.
    if (e instanceof NotFoundError && e.objectType === 'channel') throw new ConflictError('The channel was removed: cancel this job');
    if (e instanceof NotFoundError && e.objectType === 'draft') throw new ConflictError('The draft no longer exists: cancel this job');
    throw e;
  });
  if (c.approval.payloadHash !== job.payloadHash) throw new ConflictError('The draft was approved again since this job was scheduled: cancel it and schedule the new version');
  return ownerAction(tx, brandId, job, { type: 'reschedule', at: c.at }, c.settings.maxAttempts);
}
