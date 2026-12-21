// The Workflows screen's recurring jobs: each job's state for a brand, Pause and Resume, Skip next, Run now, and the Owner's
// Emergency pause. The switches live in controls/schedules.ts, where the schedulers read them.
import { eq } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/runs.ts';
import { scheduleControls } from '../../db/schema/platform.ts';
import { withBrand, withTenant, type Tx } from '../../db/tenant.ts';
import { currentActor } from '../../auth/context.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { startSend } from '../../workflows/publish-run.ts';
import { audit } from '../audit/index.ts';
import { controlsOf, EmergencyPauseError, setEmergency } from '../controls/index.ts';
import { nextRun, recordRun, SCHEDULES, scheduleOf, type ScheduleJob } from '../controls/schedules.ts';
import { pullItems } from '../inbox/index.ts';
import { dueJobs } from '../publish/index.ts';
import { ingestBrand } from '../results/index.ts';
import { startRun as startWatch } from '../research/index.ts';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function schedulesOf(tx: Tx, brandId: string): Promise<z.infer<typeof C.Schedules>> {
  const e = await controlsOf(tx);
  const rows = await tx.select().from(scheduleControls).where(eq(scheduleControls.brandId, brandId));
  const now = new Date();
  return {
    emergency: { paused: e.paused, since: iso(e.pausedAt), by: e.pausedBy },
    schedules: SCHEDULES.map((s) => {
      const r = rows.find((x) => x.job === s.job);
      const paused = r?.paused ?? false;
      const skipNext = r?.skipNext ?? false;
      const emergency = e.paused && s.stopsOnEmergency;
      return {
        job: s.job, name: s.name, cadence: s.cadence, what: s.what,
        state: emergency ? 'emergency' : paused ? 'paused' : skipNext ? 'skip_next' : 'active',
        paused, skipNext, canSkip: s.canSkip, paysForModels: s.paysForModels,
        lastRunAt: iso(r?.lastRunAt ?? null), lastOk: r?.lastOk ?? null, lastMessage: r?.lastMessage ?? null,
        nextRunAt: paused || emergency ? null : nextRun(s.cron, now).toISOString(),
      };
    }),
  };
}

/** Pauses or resumes a job for the brand, or marks its next run to be skipped (or clears that mark). Audited. */
export async function setSchedule(tx: Tx, brandId: string, o: { job: string; paused?: boolean; skipNext?: boolean }): Promise<void> {
  const def = scheduleOf(o.job);
  if (!def) throw new NotFoundError('schedule', o.job);
  if (o.paused === undefined && o.skipNext === undefined) throw new ValidationError('Say whether to pause or resume, or to skip the next run');
  if (o.skipNext && !def.canSkip) throw new ConflictError(`${def.name} runs every minute: pause it instead of skipping a run`);
  const set = { ...(o.paused === undefined ? {} : { paused: o.paused }), ...(o.skipNext === undefined ? {} : { skipNext: o.skipNext }), updatedAt: new Date() };
  await tx.insert(scheduleControls).values({ brandId, job: o.job, ...set })
    .onConflictDoUpdate({ target: [scheduleControls.brandId, scheduleControls.job], set });
  const action = o.paused !== undefined ? (o.paused ? 'schedule.pause' : 'schedule.resume') : o.skipNext ? 'schedule.skip_next' : 'schedule.unskip';
  await audit(tx, { brandId, actor: currentActor(), action, objectType: 'schedule', objectId: o.job, result: 'ok' });
}

/** Runs the job for this brand now, with the work the scheduler would do; a paused job still runs when asked. Never past Emergency pause. */
export async function runNow(brandId: string, job: string): Promise<{ ok: boolean; message: string }> {
  const def = scheduleOf(job);
  if (!def) throw new NotFoundError('schedule', job);
  if (await withTenant(async (tx) => (await controlsOf(tx)).paused)) throw new EmergencyPauseError();
  await withBrand(brandId, (tx) => audit(tx, { brandId, actor: currentActor(), action: 'schedule.run_now', objectType: 'schedule', objectId: job, result: 'ok' }));
  let message: string;
  try {
    switch (job as ScheduleJob) {
      case 'results-ingest': {
        const r = await ingestBrand(brandId);
        message = r.error ? r.error : `${r.fetched} post${r.fetched === 1 ? '' : 's'} updated`;
        if (r.error) throw new Error(r.error);
        break;
      }
      case 'inbox-pull':
        await pullItems(brandId);
        message = 'Comments and messages read';
        break;
      case 'research-watch':
        await startWatch(brandId, 'manual');
        message = 'A competitor watch run started';
        break;
      case 'publish-tick': {
        const due = await dueJobs(new Date(), { brandId });
        for (const j of due) await startSend(j);
        message = due.length ? `${due.length} due send${due.length === 1 ? '' : 's'} started` : 'Nothing is due';
        break;
      }
    }
  } catch (e) {
    const text = e instanceof ConflictError ? e.message : e instanceof Error ? e.message.slice(0, 300) : 'The run failed';
    await recordRun(brandId, job as ScheduleJob, false, text).catch(() => undefined);
    if (e instanceof ConflictError) throw e;
    return { ok: false, message: text };
  }
  await recordRun(brandId, job as ScheduleJob, true, message).catch(() => undefined);
  return { ok: true, message };
}

export { setEmergency };
