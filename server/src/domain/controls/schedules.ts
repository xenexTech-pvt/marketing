// The recurring jobs the product runs on a clock, and a brand's switches on each: pause, skip the next run, and what the last
// run did. Each scheduler asks `runGated` per brand before it works; "Run now" calls the same job's function with `force`.
import { and, eq } from 'drizzle-orm';
import { scheduleControls } from '../../db/schema/platform.ts';
import { withBrand, withTenant, type Tx } from '../../db/tenant.ts';
import { logger } from '../../log.ts';
import { controlsOf } from './index.ts';

export const SCHEDULES = [
  { job: 'publish-tick', name: 'Publish sends', cadence: 'Every minute', cron: '* * * * *', what: 'Sends approved posts whose time has come, and settles sends whose outcome was unknown.', canSkip: false, stopsOnEmergency: true, paysForModels: false },
  { job: 'inbox-pull', name: 'Inbox pull', cadence: 'Every 10 minutes', cron: '*/10 * * * *', what: 'Reads new comments and messages from the connected channels. Nothing is classified or sent.', canSkip: true, stopsOnEmergency: false, paysForModels: false },
  { job: 'research-watch', name: 'Competitor watch', cadence: 'Weekly, checked hourly', cron: '0 * * * *', what: 'Starts the weekly competitor watch when it is due. It makes search and model calls.', canSkip: true, stopsOnEmergency: true, paysForModels: true },
  { job: 'results-ingest', name: 'Results fetch', cadence: 'Daily, 21:00 UTC', cron: '0 21 * * *', what: 'Fetches post numbers from Meta for posts of the last 30 days.', canSkip: true, stopsOnEmergency: false, paysForModels: false },
] as const;
export type ScheduleJob = (typeof SCHEDULES)[number]['job'];
export const scheduleOf = (job: string) => SCHEDULES.find((s) => s.job === job);

const field = (f: string, v: number) => (f === '*' ? true : f.startsWith('*/') ? v % Number(f.slice(2)) === 0 : Number(f) === v);

/** The next time (UTC, to the minute) a `m h * * *` cron runs after `from`; the product's schedules use no other form. */
export function nextRun(cron: string, from: Date): Date {
  const [m, h] = cron.split(' ') as [string, string];
  const t = new Date(Math.floor(from.getTime() / 60_000) * 60_000 + 60_000);
  for (let i = 0; i < 48 * 60 && !(field(m, t.getUTCMinutes()) && field(h, t.getUTCHours())); i++) t.setTime(t.getTime() + 60_000);
  return t;
}

export type Decision = 'run' | 'paused' | 'skipped' | 'emergency';

/** What a scheduler does for this brand now. A skip is used up by being decided. Call inside the brand's transaction. */
export async function decide(tx: Tx, brandId: string, job: ScheduleJob): Promise<Decision> {
  const def = scheduleOf(job)!;
  if (def.stopsOnEmergency && (await controlsOf(tx)).paused) return 'emergency';
  const [row] = await tx.select().from(scheduleControls).where(and(eq(scheduleControls.brandId, brandId), eq(scheduleControls.job, job)));
  if (row?.paused) return 'paused';
  if (row?.skipNext) {
    await tx.update(scheduleControls).set({ skipNext: false, lastRunAt: new Date(), lastOk: true, lastMessage: 'Skipped by request', updatedAt: new Date() }).where(eq(scheduleControls.id, row.id));
    return 'skipped';
  }
  return 'run';
}

export async function recordRun(brandId: string, job: ScheduleJob, ok: boolean, message: string | null): Promise<void> {
  const set = { lastRunAt: new Date(), lastOk: ok, lastMessage: message, updatedAt: new Date() };
  await withBrand(brandId, (tx) => tx.insert(scheduleControls).values({ brandId, job, ...set }).onConflictDoUpdate({ target: [scheduleControls.brandId, scheduleControls.job], set }));
}

/** Runs `fn` for the brand when its switches allow, and records how it went. A failure is logged and recorded, never thrown: one brand never stops the others. */
export async function runGated(brandId: string, job: ScheduleJob, fn: () => Promise<unknown>): Promise<Decision> {
  const d = await withBrand(brandId, (tx) => decide(tx, brandId, job)).catch((err) => { logger.error({ err, brandId, job }, 'schedule: reading the switches failed'); return 'run' as Decision; });
  if (d !== 'run') return d;
  try {
    await fn();
    await recordRun(brandId, job, true, null).catch(() => undefined);
  } catch (err) {
    logger.error({ err, brandId, job }, 'schedule: a run failed for one brand');
    await recordRun(brandId, job, false, err instanceof Error ? err.message.slice(0, 300) : 'The run failed').catch(() => undefined);
  }
  return 'run';
}

/** True while the tenant's emergency pause is on (for a scheduler that has no brand yet). */
export const tenantPaused = (): Promise<boolean> => withTenant(async (tx) => (await controlsOf(tx)).paused);
