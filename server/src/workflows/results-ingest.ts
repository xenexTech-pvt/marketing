// The daily fetch of post numbers (every brand, one step each) and its schedule.
import { DBOS } from '@dbos-inc/dbos-sdk';
import { logger } from '../log.ts';
import { activeBrandIds, ingestBrand } from '../domain/results/index.ts';

const dailyIngest = DBOS.registerWorkflow(
  async (scheduledAt: Date): Promise<void> => {
    void scheduledAt;
    for (const brandId of await DBOS.runStep(activeBrandIds, { name: 'brands' })) {
      // A step returns counts only; the channel's login is opened inside ingestBrand and goes no further. One brand failing never stops the others.
      await DBOS.runStep(() => ingestBrand(brandId).catch((err) => { logger.error({ err, brandId }, 'results: fetch failed for one brand'); return null; }), { name: `ingest:${brandId}` });
    }
  },
  { name: 'resultsDailyIngest' },
);

/** Registers the daily fetch (21:00 UTC, 02:45 in Nepal). Call once after launch. */
export async function applyResultsSchedule(): Promise<void> {
  await DBOS.applySchedules([{ scheduleName: 'results-daily-ingest', workflowFn: dailyIngest, schedule: '0 21 * * *' }]);
}
