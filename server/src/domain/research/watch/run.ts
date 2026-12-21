import { DBOS } from '@dbos-inc/dbos-sdk';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { isUniqueViolation } from '../../../db/client.ts';
import { watchRuns, watchSchedules } from '../../../db/schema/research.ts';
import { isUuid, withBrand, withTenant, type Tx } from '../../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../../http/errors.ts';
import { cancelRun as cancelRunIn, QUEUE, retryRun as retryRunIn, type RunTable } from '../../../workflows/index.ts';
import { watchWorkflow } from '../../../workflows/research-watch.ts';
import { audit } from '../../audit/index.ts';
import { listBrands } from '../../brands/index.ts';
import { currentActor } from '../../../auth/context.ts';

export type WatchRun = typeof watchRuns.$inferSelect;
export type Schedule = { enabled: boolean; weekday: number; hour: number; lastRunAt: Date | null };

const ACTIVE = ['running', 'awaiting_approval'] as const;
const ACTIVE_MESSAGE = 'A research run is already in progress for this brand';

/** Creates the run row, then queues its workflow (the workflow ID is the run ID). 409 if a run is active. */
export async function startRun(brandId: string, trigger: 'baseline' | 'weekly' | 'manual'): Promise<{ runId: string }> {
  const runId = await withBrand(brandId, async (tx) => {
    if ((await tx.select({ id: watchRuns.id }).from(watchRuns).where(and(eq(watchRuns.brandId, brandId), inArray(watchRuns.state, [...ACTIVE])))).length)
      throw new ConflictError(ACTIVE_MESSAGE);
    const id = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows[0]!.id;
    try {
      await tx.insert(watchRuns).values({ id, brandId, trigger, state: 'running', startedAt: new Date(), workflowId: id });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictError(ACTIVE_MESSAGE);
      throw e;
    }
    if (trigger === 'weekly')
      await tx.insert(watchSchedules).values({ brandId, lastRunAt: new Date() })
        .onConflictDoUpdate({ target: watchSchedules.brandId, set: { lastRunAt: new Date() } });
    await audit(tx, { brandId, actor: trigger === 'weekly' ? 'system' : currentActor(), action: 'research.run.start', objectType: 'watch_run', objectId: id, result: 'ok', reason: trigger });
    return id;
  });
  await DBOS.startWorkflow(watchWorkflow, { queueName: QUEUE, workflowID: runId })(brandId, runId);
  return { runId };
}

export async function getRun(tx: Tx, brandId: string, runId: string): Promise<WatchRun> {
  const [row] = isUuid(runId)
    ? await tx.select().from(watchRuns).where(and(eq(watchRuns.id, runId), eq(watchRuns.brandId, brandId)))
    : [];
  if (!row) throw new NotFoundError('watch_run', runId);
  return row;
}

export async function listRuns(tx: Tx, brandId: string): Promise<WatchRun[]> {
  return tx.select().from(watchRuns).where(eq(watchRuns.brandId, brandId)).orderBy(desc(watchRuns.createdAt)).limit(50);
}

/** The owner accepts the estimate of a run waiting at awaiting_approval. */
export async function confirmRun(brandId: string, runId: string): Promise<void> {
  const run = await withBrand(brandId, async (tx) => {
    const r = await getRun(tx, brandId, runId);
    if (r.state !== 'awaiting_approval') throw new ConflictError('This run is not waiting for approval');
    // Only from awaiting_approval, so a confirm racing another, a cancel or the expiry cannot revive the run as running.
    const [moved] = await tx
      .update(watchRuns).set({ state: 'running' })
      .where(and(eq(watchRuns.id, runId), eq(watchRuns.state, 'awaiting_approval')))
      .returning({ id: watchRuns.id });
    if (!moved) throw new ConflictError('This run is not waiting for approval');
    await audit(tx, { brandId, actor: currentActor(), action: 'research.run.confirm', objectType: 'watch_run', objectId: runId, result: 'ok' });
    return r;
  });
  await DBOS.send(run.workflowId ?? runId, 'confirmed', 'approval');
}

const RUNS: RunTable = { table: watchRuns, get: getRun, action: 'research.run', objectType: 'watch_run' };
export const cancelRun = (brandId: string, runId: string) => cancelRunIn(RUNS, brandId, runId);
/** Restarts a failed run from its first failed step; earlier steps (and their paid calls) are not repeated. */
export const retryRun = (brandId: string, runId: string) => retryRunIn(RUNS, brandId, runId, ACTIVE_MESSAGE);

const DEFAULT: Schedule = { enabled: false, weekday: 1, hour: 6, lastRunAt: null };

export async function getSchedule(tx: Tx, brandId: string): Promise<Schedule> {
  const [row] = await tx.select().from(watchSchedules).where(eq(watchSchedules.brandId, brandId));
  return row ? { enabled: row.enabled, weekday: row.weekday, hour: row.hour, lastRunAt: row.lastRunAt } : DEFAULT;
}

export async function setSchedule(tx: Tx, brandId: string, s: { enabled: boolean; weekday: number; hour: number }): Promise<Schedule> {
  if (!Number.isInteger(s.weekday) || s.weekday < 0 || s.weekday > 6) throw new ValidationError('weekday is 0 (Sunday) to 6 (Saturday)');
  if (!Number.isInteger(s.hour) || s.hour < 0 || s.hour > 23) throw new ValidationError('hour is 0 to 23');
  await tx.insert(watchSchedules).values({ brandId, ...s }).onConflictDoUpdate({ target: watchSchedules.brandId, set: s });
  await audit(tx, { brandId, actor: currentActor(), action: 'research.schedule.set', objectType: 'watch_schedule', objectId: brandId, result: 'ok' });
  return getSchedule(tx, brandId);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Brands whose schedule is on, whose local weekday and hour match `now`, and that have not run for 6 days. */
export async function dueBrands(now: Date): Promise<string[]> {
  const all = (await withTenant(listBrands)).filter((b) => b.status === 'active');
  const due: string[] = [];
  for (const b of all) {
    const s = await withBrand(b.id, (tx) => getSchedule(tx, b.id));
    if (!s.enabled || (s.lastRunAt && now.getTime() - s.lastRunAt.getTime() < 6 * 86_400_000)) continue;
    let parts: Intl.DateTimeFormatPart[];
    try {
      parts = new Intl.DateTimeFormat('en-US', { timeZone: b.timezone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
    } catch {
      continue; // an invalid timezone (brands accept any string) skips only that brand
    }
    const get = (t: string) => parts.find((p) => p.type === t)!.value;
    if (DAYS.indexOf(get('weekday')) === s.weekday && Number(get('hour')) === s.hour) due.push(b.id);
  }
  return due;
}
