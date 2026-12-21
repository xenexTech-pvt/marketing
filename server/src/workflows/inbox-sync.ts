// The scheduled read of every brand's comments and messages. It pays nothing: classifying is a model call and waits for the owner's sync.
import { DBOS } from '@dbos-inc/dbos-sdk';
import { pullAll } from '../domain/inbox/index.ts';

const everyTen = DBOS.registerWorkflow(
  async (scheduledAt: Date): Promise<void> => {
    void scheduledAt;
    await DBOS.runStep(pullAll, { name: 'pull' });
  },
  { name: 'inboxPullEveryTenMinutes' },
);

/** Registers the read that runs every ten minutes. Call once after launch. */
export async function applyInboxSchedule(): Promise<void> {
  await DBOS.applySchedules([{ scheduleName: 'inbox-pull', workflowFn: everyTen, schedule: '*/10 * * * *' }]);
}
