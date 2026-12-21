import { DBOS } from '@dbos-inc/dbos-sdk';
import { answerBrief } from '../domain/research/briefs.ts';

export const briefWorkflow = DBOS.registerWorkflow(
  async (brandId: string, id: string, started: number) => {
    const attempt = DBOS.workflowID + ':brief';
    await DBOS.runStep(
      async () => {
        await answerBrief(brandId, id, started, attempt);
      },
      { name: 'answer' },
    );
  },
  { name: 'researchBrief' },
);
