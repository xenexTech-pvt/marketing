// Sending one job. Each part is its own DBOS step, so after a crash a finished part is not run again and
// an unfinished send runs again with the same idempotency key, which the platform treats as the same post.
import { randomUUID } from 'node:crypto';
import { DBOS } from '@dbos-inc/dbos-sdk';
import { and, asc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { publishJobs } from '../../db/schema/publish.ts';
import { tenantOf, withBrand, withTenant, type Tx } from '../../db/tenant.ts';
import { logger } from '../../log.ts';
import { brandPrefix, underPrefix } from '../../storage/index.ts';
import { getBrand, listBrands } from '../brands/index.ts';
import { controlsOf } from '../controls/index.ts';
import { decide } from '../controls/schedules.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { openChannelSecret, renewChannelSecret } from './channel-secrets.ts';
import { findChannel } from './channels.ts';
import { connectorFor, ConnectorError, providerFor, type Connector, type PublishRequest, type Reconciled } from './connectors/index.ts';
import { altOf, copiesOf, isVideo, mediaFor, optionsOf } from './fit.ts';
import { applyOutcome, auditJob, dueAt, getJob, type Job } from './jobs.ts';
import { approvalOf, draftOf, reads, type DraftForPublish, type Reads } from './reads.ts';
import { nextWindowStart, safeTimezone } from './schedule.ts';
import { getSettings } from './settings.ts';
import { isMissed, MISSED, type Outcome } from './state.ts';

type SendDeps = { reads?: Reads; connector?: Connector; now?: () => Date; sleep?: (seconds: number) => Promise<void> };

const RECONCILE_AFTER = [60, 300, 900];
/** Longer than a send can take: a job publishing this long may or may not have been posted. */
const STALL_AFTER_MS = 15 * 60_000;
const step = <T>(name: string, fn: () => Promise<T>) => DBOS.runStep(fn, { name });
const due = sql`coalesce(${publishJobs.nextAttemptAt}, ${publishJobs.scheduledAt})`;

export type DueJob = { brandId: string; jobId: string; idempotencyKey: string; attempts: number; dueAt: string };

/** Scheduled jobs whose time (or retry time) has come, across the tenant's active brands. One brand failing never stops the others. */
export async function dueJobs(now: Date, only?: { brandId: string }): Promise<DueJob[]> {
  const out: DueJob[] = [];
  // Emergency pause: nothing starts for the tenant, "Run now" included.
  if (await withTenant(async (tx) => (await controlsOf(tx)).paused)) return out;
  for (const b of (await withTenant(listBrands)).filter((b) => b.status === 'active' && (!only || b.id === only.brandId))) {
    try {
      const rows = await withBrand(b.id, async (tx) =>
        // Pause all: a paused brand's jobs wait, and go out when it resumes unless they are then over 24 hours late (state.ts blocks those).
        // The Workflows screen can pause this job for a brand too; "Run now" (`only`) ignores that switch, not the two above.
        (await getSettings(tx, b.id)).paused || (!only && (await decide(tx, b.id, 'publish-tick')) !== 'run') ? [] : tx.select({ id: publishJobs.id, idempotencyKey: publishJobs.idempotencyKey, attempts: publishJobs.attempts, dueAt: due.mapWith(publishJobs.scheduledAt) })
          .from(publishJobs)
          .where(and(eq(publishJobs.brandId, b.id), eq(publishJobs.state, 'scheduled'), lte(due, now)))
          .orderBy(asc(due))
          .limit(100),
      );
      out.push(...rows.map((r) => ({ brandId: b.id, jobId: r.id, idempotencyKey: r.idempotencyKey, attempts: r.attempts, dueAt: r.dueAt.toISOString() })));
    } catch (err) {
      logger.error({ err, brandId: b.id }, 'publish: listing due jobs failed for one brand');
    }
  }
  return out;
}

/**
 * Claims a due scheduled job with one conditional update; null when another worker has it or it is not
 * due. A re-run of this step by the same workflow after a crash finds its own claim.
 */
async function claim(tx: Tx, brandId: string, jobId: string, token: string, now: Date): Promise<{ dueAt: string } | null> {
  if (await deferRetry(tx, brandId, jobId, now)) return null;
  // Pause all, switched on after the due list was made: no new claim. A claim this worker already holds is still found below.
  const paused = (await getSettings(tx, brandId)).paused;
  const [row] = paused ? [] : await tx
    .update(publishJobs)
    .set({ state: 'publishing', workflowId: token, claimedAt: now, attempts: sql`${publishJobs.attempts} + 1` })
    .where(and(eq(publishJobs.id, jobId), eq(publishJobs.brandId, brandId), eq(publishJobs.state, 'scheduled'), lte(due, now)))
    .returning();
  if (row) {
    await auditJob(tx, brandId, row, 'claim', 'scheduled', 'publishing', `attempt ${row.attempts}`, 'system');
    return { dueAt: dueAt(row).toISOString() };
  }
  const [mine] = await tx.select().from(publishJobs)
    .where(and(eq(publishJobs.id, jobId), eq(publishJobs.brandId, brandId), eq(publishJobs.state, 'publishing'), eq(publishJobs.workflowId, token)));
  return mine ? { dueAt: dueAt(mine).toISOString() } : null;
}

/**
 * A retry (a job with a retry time) due while the brand's publishing hours are closed moves to the start of the next
 * window, without counting as an attempt. A job at its first scheduled time was checked when it was scheduled.
 */
async function deferRetry(tx: Tx, brandId: string, jobId: string, now: Date): Promise<boolean> {
  const [j] = await tx.select().from(publishJobs)
    .where(and(eq(publishJobs.id, jobId), eq(publishJobs.brandId, brandId), eq(publishJobs.state, 'scheduled'), isNotNull(publishJobs.nextAttemptAt), lte(due, now)));
  if (!j) return false;
  const start = nextWindowStart(now, safeTimezone((await getBrand(tx, brandId)).timezone), await getSettings(tx, brandId));
  if (!start) return false;
  const [moved] = await tx.update(publishJobs).set({ nextAttemptAt: start })
    .where(and(eq(publishJobs.id, jobId), eq(publishJobs.brandId, brandId), eq(publishJobs.state, 'scheduled'), eq(publishJobs.nextAttemptAt, j.nextAttemptAt!)))
    .returning();
  if (moved) await auditJob(tx, brandId, moved, 'defer', 'scheduled', 'scheduled', `outside the publishing hours; next try ${start.toISOString()}`, 'system');
  return true;
}

/** Applies an outcome to the job this worker claimed. Anything else that changed the job meanwhile wins. */
async function apply(brandId: string, jobId: string, token: string, o: Outcome, now: Date): Promise<string> {
  return withBrand(brandId, async (tx) => {
    const job = await getJob(tx, brandId, jobId);
    const r = await applyOutcome(tx, brandId, job, o, { maxAttempts: (await getSettings(tx, brandId)).maxAttempts, now, actor: 'system', claim: token });
    if (r.refused) logger.warn({ brandId, jobId, outcome: o.type, refused: r.refused }, 'publish: outcome not applied');
    return r.job.state;
  });
}

type Gated = { ok: true; draft: Pick<DraftForPublish, 'kind' | 'content' | 'renders'> } | { ok: false; reason: string };

/** The gate, asked again at send time: the valid approval must carry the hash and version the job was scheduled with. */
async function gate(tx: Tx, brandId: string, job: Job, r: Reads): Promise<Gated> {
  const facts = await approvedFacts(tx, brandId);
  const before = await draftOf(r, tx, brandId, job.draftId, facts);
  if (!before) return { ok: false, reason: 'The draft no longer exists' };
  const approval = await approvalOf(r, tx, brandId, job.draftId, facts, { channelId: job.channelId, scheduledAt: job.scheduledAt });
  if (!approval) return { ok: false, reason: 'The approval no longer stands: the draft changed, the approval expired or was withdrawn, the brand is paused, or the job now goes to another account or time than was approved' };
  if (approval.payloadHash !== job.payloadHash || approval.objectVersion !== job.draftVersion || before.currentVersion !== job.draftVersion)
    return { ok: false, reason: 'The draft was changed or approved again after this job was scheduled' };
  // Read the draft again: what is sent must be what the gate saw, not an edit that landed in between.
  const after = await draftOf(r, tx, brandId, job.draftId, facts);
  const same = (d: DraftForPublish | null) => d && JSON.stringify([d.currentVersion, d.content, d.renders]);
  if (same(after) !== same(before)) return { ok: false, reason: 'The draft changed while it was being checked' };
  return { ok: true, draft: { kind: before.kind, content: before.content, renders: before.renders } };
}

/** The post: the first language's caption with its call to action, its hashtags, and the media in the platform's shape. */
function requestFor(draft: Pick<DraftForPublish, 'kind' | 'content' | 'renders'>, channel: { platform: string; accountName: string }): PublishRequest {
  const [copy] = copiesOf(draft.content, channel.platform);
  const { items } = mediaFor(draft as DraftForPublish, channel.platform);
  return {
    platform: channel.platform, accountName: channel.accountName,
    caption: copy ? [copy.caption, copy.cta].filter(Boolean).join('\n\n') : '', hashtags: copy?.hashtags ?? [],
    media: items.map((m) => ({ key: m.key, ratio: m.ratio, kind: isVideo(m) ? 'video' : 'image', ...(altOf(draft.content, m.index ?? 0) ? { alt: altOf(draft.content, m.index ?? 0) } : {}) })),
    ...(optionsOf(draft.content) ? { options: optionsOf(draft.content) } : {}),
  };
}

const current = (brandId: string, jobId: string) => withBrand(brandId, (tx) => getJob(tx, brandId, jobId));

/** Sends one job: claim, missed-time check, gate, channel, send, then reconcile an unknown result. */
export async function sendJob(brandId: string, jobId: string, deps: SendDeps = {}): Promise<Job> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((s: number) => DBOS.sleep(s * 1000));
  const token = DBOS.workflowID ?? randomUUID();
  const done = async (o: Outcome) => {
    await step('apply', async () => apply(brandId, jobId, token, o, now()));
    return current(brandId, jobId);
  };

  // 1. Claim. Only a run that made the claim itself may send: a resumed run gets the claim from the stored step while
  // its first run may still be sending, so it leaves the job to the sweep, which makes it unknown and reconciles it.
  let claimedHere = false;
  const claimed = await step('claim', () =>
    withBrand(brandId, async (tx) => {
      if ((await controlsOf(tx)).paused) {
        // A start queued before the pause: send nothing, and move the job's due time so its next dispatch is a new workflow after the resume.
        await tx.update(publishJobs).set({ nextAttemptAt: now() }).where(and(eq(publishJobs.id, jobId), eq(publishJobs.brandId, brandId), eq(publishJobs.state, 'scheduled')));
        claimedHere = false;
        return null;
      }
      const c = await claim(tx, brandId, jobId, token, now());
      claimedHere = c !== null;
      return c;
    }),
  );
  if (!claimed) return current(brandId, jobId);

  let sending = false;
  try {
    // 2. A job more than 24 hours past its time is not sent.
    if (await step('missed', async () => isMissed(new Date(claimed.dueAt), now()))) return await done({ type: 'gate_refused', reason: MISSED });

    // 3. The channel.
    const channel = await step('channel', () =>
      withBrand(brandId, async (tx) => {
        const job = await getJob(tx, brandId, jobId);
        const c = await findChannel(tx, brandId, job.channelId);
        return c && { id: c.id, platform: c.platform, accountName: c.accountName, mode: c.mode, connector: c.connector, externalId: c.externalId, status: c.status, key: job.idempotencyKey };
      }),
    );
    if (!channel) return await done({ type: 'channel_unavailable', reason: 'The channel was removed' });
    if (channel.status !== 'connected')
      return await done({ type: 'channel_unavailable', reason: channel.status === 'disabled' ? 'The channel is disabled' : 'The channel needs reconnecting' });

    // 4. The gate and the send, in one step: a resumed run replays a finished step's stored answer, so only a gate asked
    // inside this step is asked right before sending. Sends with the job's one idempotency key, only while this run
    // still holds the claim. The channel's secret is opened here and never returned, so DBOS never stores it.
    // Never throws: every answer becomes an outcome; null is not ours to send.
    sending = true;
    const outcome = await step('send', async (): Promise<Outcome | null> => {
      if (!claimedHere) return null;
      let gated: Outcome | { req: PublishRequest; connector: Connector } | null;
      try {
        const r = deps.reads ?? (await reads());
        // In its own transaction, before the gate: a renewed login must stay stored whatever the gate then says.
        if (!deps.connector) await renewChannelSecret(brandId, channel.id, providerFor(channel.connector), now());
        gated = await withBrand(brandId, async (tx): Promise<typeof gated> => {
          const job = await getJob(tx, brandId, jobId);
          if (job.state !== 'publishing' || job.workflowId !== token) return null;
          if ((await findChannel(tx, brandId, job.channelId))?.status !== 'connected') return { type: 'channel_unavailable', reason: 'The channel is no longer connected' };
          const g = await gate(tx, brandId, job, r);
          if (!g.ok) return { type: 'gate_refused', reason: g.reason };
          // The connector signs links to these keys and writes copies beside them: never another brand's.
          const req = requestFor(g.draft, channel);
          const prefix = brandPrefix(await tenantOf(tx), brandId);
          if (req.media.some((m) => !underPrefix(prefix, m.key))) return { type: 'gate_refused', reason: 'A media file of this draft is not stored for this brand' };
          return { req, connector: connectorFor(channel, await openChannelSecret(tx, brandId, job.channelId), deps.connector) };
        });
      } catch (e) {
        if (e instanceof ConnectorError) return { type: 'error', kind: e.kind, message: e.message }; // no usable login, our own words; nothing was sent
        logger.error({ err: e, brandId, jobId }, 'publish: the check before sending failed');
        return { type: 'error', kind: 'server' }; // nothing was sent
      }
      if (!gated || 'type' in gated) return gated;
      try {
        const res = await gated.connector.publish(gated.req, channel.key);
        return res.status === 'manual' ? { type: 'manual' } : { type: 'sent', externalId: res.externalId, url: res.url };
      } catch (e) {
        // Anything but a typed answer may have reached the platform: treat it as a timeout and reconcile.
        if (e instanceof ConnectorError) {
          // The token never gets past here; Meta's text is cut to 500 characters before it is logged, shown or stored.
          const message = [...(gated.connector.redactLogs?.(e.message) ?? e.message)].slice(0, 500).join('');
          logger.warn({ brandId, jobId, kind: e.kind, message }, 'publish: the platform did not take the post');
          return { type: 'error', kind: e.kind, retryAfterSeconds: e.retryAfterSeconds, message };
        }
        logger.error({ err: e, brandId, jobId }, 'publish: connector threw an untyped error');
        return { type: 'error', kind: 'timeout' };
      }
    });
    if (!outcome) return current(brandId, jobId);
    const state = await step('apply', async () => apply(brandId, jobId, token, outcome, now()));
    if (state === 'unknown') await reconcileLoop(brandId, jobId, token, channel.key, deps, now, sleep);
    return current(brandId, jobId);
  } catch (e) {
    // Before the send nothing went out, so it is retried like a server error. After it nobody knows: the job stays
    // publishing, and the sweep makes it unknown and reconciles it.
    if (!sending) await step('fail', async () => apply(brandId, jobId, token, { type: 'error', kind: 'server' }, now())).catch(() => {});
    throw e;
  }
}

/** After a timeout, looks for the post before anything is sent again, after 60, 300 and 900 seconds; stops at the first clear answer. */
async function reconcileLoop(brandId: string, jobId: string, token: string, key: string, deps: SendDeps, now: () => Date, sleep: (s: number) => Promise<void>) {
  let state = 'unknown';
  for (const [i, wait] of RECONCILE_AFTER.entries()) {
    if (state !== 'unknown') break;
    await sleep(wait);
    const found = await step(`reconcile:${i}`, () => lookFor(brandId, jobId, key, deps).catch((): Reconciled => ({ found: 'unknown' })));
    state = await step(`apply:reconcile:${i}`, async () => apply(brandId, jobId, token, { type: 'reconciled', result: found }, now()));
  }
}

/**
 * Asks the connector for the post sent with this key, with the request rebuilt from the draft. The channel's secret is
 * opened here and goes no further than the connector. A removed channel or draft: unknown.
 */
async function lookFor(brandId: string, jobId: string, key: string, deps: SendDeps): Promise<Reconciled> {
  let ask: { connector: Connector; req: PublishRequest } | null;
  try {
    const r = deps.reads ?? (await reads());
    const target = await withBrand(brandId, async (tx) => findChannel(tx, brandId, (await getJob(tx, brandId, jobId)).channelId));
    if (target && !deps.connector) await renewChannelSecret(brandId, target.id, providerFor(target.connector), new Date());
    ask = await withBrand(brandId, async (tx) => {
      const job = await getJob(tx, brandId, jobId);
      const channel = await findChannel(tx, brandId, job.channelId);
      const draft = await draftOf(r, tx, brandId, job.draftId, await approvedFacts(tx, brandId));
      if (!channel || !draft) return null;
      return { connector: connectorFor(channel, await openChannelSecret(tx, brandId, channel.id), deps.connector), req: requestFor(draft, channel) };
    });
  } catch (err) {
    logger.warn({ err, brandId, jobId }, 'publish: the reconcile lookup failed; the job stays unknown');
    return { found: 'unknown' };
  }
  return ask ? ask.connector.reconcile(key, ask.req) : { found: 'unknown' };
}

/** The reconcile path for a job the sweep made unknown, under the claim of the send that never finished. */
export async function reconcileJob(brandId: string, jobId: string, deps: SendDeps = {}): Promise<Job> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((s: number) => DBOS.sleep(s * 1000));
  const job = await step('job', () =>
    withBrand(brandId, async (tx) => {
      const j = await getJob(tx, brandId, jobId);
      return j.state === 'unknown' && j.workflowId ? { token: j.workflowId, key: j.idempotencyKey } : null;
    }),
  );
  if (job) await reconcileLoop(brandId, jobId, job.token, job.key, deps, now, sleep);
  return current(brandId, jobId);
}

export type Stalled = { brandId: string; jobId: string; idempotencyKey: string; attempts: number };

/** Every brand's jobs publishing for longer than a send can take become unknown. One brand failing never stops the others. */
export async function sweepStalled(now: Date): Promise<Stalled[]> {
  const out: Stalled[] = [];
  for (const b of await withTenant(listBrands)) {
    try {
      const swept = await withBrand(b.id, async (tx) => {
        const jobs = await tx.select().from(publishJobs)
          .where(and(eq(publishJobs.brandId, b.id), eq(publishJobs.state, 'publishing'), lte(publishJobs.claimedAt, new Date(now.getTime() - STALL_AFTER_MS))));
        const { maxAttempts } = await getSettings(tx, b.id);
        const changed: Job[] = [];
        for (const j of jobs) if ((await applyOutcome(tx, b.id, j, { type: 'stalled' }, { maxAttempts, now, actor: 'system' })).changed) changed.push(j);
        return changed;
      });
      out.push(...swept.map((j) => ({ brandId: b.id, jobId: j.id, idempotencyKey: j.idempotencyKey, attempts: j.attempts })));
    } catch (err) {
      logger.error({ err, brandId: b.id }, 'publish: sweeping stalled jobs failed for one brand');
    }
  }
  return out;
}
