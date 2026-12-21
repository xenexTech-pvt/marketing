// One DBOS workflow per enrolment, and the scan that starts them. A step is `advanceEnrolment`, recorded once: it is never retried,
// so a send whose outcome is unknown stays unknown. The workflow sleeps durably between steps, so a restart loses no wait.
import { DBOS } from '@dbos-inc/dbos-sdk';
import { advanceEnrolment, scanAll } from '../domain/journeys/run.ts';
import { QUEUE } from './index.ts';

/** More calls than any journey needs (30 steps, a branch each, and rechecks every ten minutes for 60 days stay below the longest run). */
const MAX_CALLS = 10_000;

const enrolmentWorkflow = DBOS.registerWorkflow(
  async (brandId: string, enrolmentId: string): Promise<void> => {
    for (let i = 0; i < MAX_CALLS; i++) {
      const r = await DBOS.runStep(() => advanceEnrolment(brandId, enrolmentId), { name: 'advance' });
      if (r.done) return;
      if (r.sleepMs > 0) await DBOS.sleep(r.sleepMs);
    }
  },
  { name: 'journeyEnrolment' },
);

/** Starts an enrolment's workflow. The workflow ID is the enrolment's, so starting it twice runs it once. */
export const startEnrolment = (brandId: string, enrolmentId: string) =>
  DBOS.startWorkflow(enrolmentWorkflow, { queueName: QUEUE, workflowID: `journey:${enrolmentId}` })(brandId, enrolmentId);

/** One scan: new enrolments are found in a recorded step, then each gets its own workflow (DBOS starts no workflow from inside a step). */
export async function journeyTick(): Promise<void> {
  for (const e of await DBOS.runStep(() => scanAll(), { name: 'scan' })) await startEnrolment(e.brandId, e.enrolmentId);
}

const everyMinute = DBOS.registerWorkflow(
  async (scheduledAt: Date): Promise<void> => {
    void scheduledAt;
    await journeyTick();
  },
  { name: 'journeyScanEveryMinute' },
);

/** Registers the scan that runs every minute. Call once after launch. */
export async function applyJourneySchedule(): Promise<void> {
  await DBOS.applySchedules([{ scheduleName: 'journeys-every-minute', workflowFn: everyMinute, schedule: '* * * * *' }]);
}
