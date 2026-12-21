// The studio run: copy for several plan items, or the render of one draft. The run ID is the DBOS
// workflow ID of the first attempt; a retry starts a new workflow for the same run.
import {rank,plan,type Input} from '../domain/studio/shots.ts';
import { DBOS } from '@dbos-inc/dbos-sdk';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { ApprovedFact, Money } from '../contracts/common.ts';
import { studioRuns, type StudioCounts } from '../db/schema/studio.ts';
import { withBrand } from '../db/tenant.ts';
import { generateOne, type ItemResult } from '../domain/studio/generate.ts';
import { makePictures, pictureCalls } from '../domain/studio/pictures.ts';
import { pendingRenderers, renderDraft } from '../domain/studio/rendering.ts';
import { isFinal, runError } from './index.ts';

type End = 'completed' | 'failed_retryable' | 'failed_final';

/** Moves a still-active run to its end state; a run that already ended (cancelled) is left alone. */
async function setRunState(brandId: string, runId: string, state: End, o: { error?: string | null; counts?: StudioCounts } = {}): Promise<void> {
  await withBrand(brandId, async (tx) => {
    const [r] = await tx.select({ id: studioRuns.id }).from(studioRuns).where(and(eq(studioRuns.id, runId), eq(studioRuns.brandId, brandId), eq(studioRuns.state, 'running')));
    if (!r) return;
    // What the model cost this run so far, retries included, from the cost rows that ai.extract wrote.
    const { rows } = await tx.execute<Money>(sql`
      select coalesce(sum(cost_usd), 0)::numeric(14,4)::text as usd, coalesce(sum(cost_npr), 0)::numeric(14,2)::text as npr
      from cost_events where brand_id = ${brandId} and run_id = ${runId}`);
    await tx.update(studioRuns)
      .set({ state, error: o.error ?? null, finishedAt: new Date(), actual: rows[0]!, ...(o.counts ? { counts: o.counts } : {}) })
      .where(and(eq(studioRuns.id, runId), inArray(studioRuns.state, ['running', 'awaiting_approval'])));
  });
}

async function finishGenerate(brandId: string, runId: string, results: ItemResult[]): Promise<void> {
  const prev = await withBrand(brandId, async (tx) => (await tx.select({ c: studioRuns.counts }).from(studioRuns).where(eq(studioRuns.id, runId)))[0]?.c ?? {});
  const ok = results.filter((r): r is Extract<ItemResult, { ok: true }> => r.ok);
  const bad = results.filter((r): r is Extract<ItemResult, { ok: false }> => !r.ok);
  const missing = ok.filter((r) => r.missing.length).map((r) => ({ planItemId: r.planItemId, languages: r.missing }));
  const counts: StudioCounts = {
    drafted: (prev.drafted ?? 0) + ok.length, failed: bad.length, failures: bad.map((b) => ({ planItemId: b.planItemId, message: b.message })),
    missingLanguages: [...(prev.missingLanguages ?? []), ...missing],
  };
  // Completed when anything was drafted; when every item failed the run fails, retryably unless every failure was final.
  if (counts.drafted) return setRunState(brandId, runId, 'completed', { counts });
  const retryable = bad.some((b) => b.retryable);
  await setRunState(brandId, runId, retryable ? 'failed_retryable' : 'failed_final', { counts, error: bad[0]?.message ?? 'Nothing was drafted' });
}

export const studioWorkflow = DBOS.registerWorkflow(
  async (brandId: string, runId: string, kind: 'generate' | 'render', targets: string[], facts: ApprovedFact[], author:string="system"): Promise<void> => {
    try {
      if (kind === 'generate') {
        const results: ItemResult[] = [];
        // One step per plan item: a failed item is a stored result, so the others are kept and a retry does not repeat them.
        for (const [n, id] of targets.entries()) results.push(await DBOS.runStep(() => generateOne(brandId, runId, id, facts,author), { name: `item-${n}` }));
        await DBOS.runStep(() => finishGenerate(brandId, runId, results), { name: 'finish' });
      } else {
        const r = await DBOS.runStep(() => renderDraft(brandId, runId, targets[0]!,author), { name: 'render' });
        await DBOS.runStep(() => setRunState(brandId, runId, 'completed', { counts: { rendered: r.rendered }, error: r.note ?? null }), { name: 'finish' });
      }
    } catch (e) {
      await DBOS.runStep(() => setRunState(brandId, runId, isFinal(e) ? 'failed_final' : 'failed_retryable', { error: runError(e).slice(0, 500) }), { name: 'fail' }).catch(() => {});
      throw e;
    } finally {
      pendingRenderers.delete(runId);
    }
  },
  { name: 'studioRun' },
);

/**
 * A picture run: one step per provider call, so the pictures of a call that succeeded are kept when a later one fails
 * (the cap running out, an outage) and a retry asks only for the rest. Completed when any picture was made.
 */
export const studioPictureWorkflow = DBOS.registerWorkflow(
  async (brandId: string, runId: string, draftId: string, slide: number, count: number, photoStyle: string | undefined): Promise<void> => {
    try {
      const calls = await DBOS.runStep(async () => pictureCalls(brandId, count), { name: 'calls' });
      let made = 0;
      // A failed provider call is not repeated by itself, and neither is one a crash interrupted: DBOS replays the step,
      // and the replay finds the cost row of its attempt (this workflow and call) and fails the run retryably. The owner
      // retries, which asks only for the pictures still missing.
      for (let call = 0; call < calls; call++) {
        const attempt = `${DBOS.workflowID}:${call}`;
        made += (await DBOS.runStep(() => makePictures(brandId, runId, draftId, slide, count, photoStyle, call, attempt), { name: `call-${call}` })).made;
      }
      await DBOS.runStep(
        () => setRunState(brandId, runId, made ? 'completed' : 'failed_retryable', made ? {} : { error: 'The image model sent back no pictures; retry' }),
        { name: 'finish' },
      );
    } catch (e) {
      await DBOS.runStep(() => setRunState(brandId, runId, isFinal(e) ? 'failed_final' : 'failed_retryable', { error: runError(e).slice(0, 500) }), { name: 'fail' }).catch(() => {});
      throw e;
    }
  },
  { name: 'studioPictureRun' },
);

export const planWorkflow=DBOS.registerWorkflow(async(brandId:string,runId:string,slide:number,input:Input)=>{
 const key=DBOS.workflowID!;
 try{
 const suggestions=input.photos.length?await DBOS.runStep(()=>rank(brandId,runId,input,key+':library'),{name:'library'}):[];
 const shot=await DBOS.runStep(()=>plan(brandId,runId,input,key+':shot'),{name:'shot'});
 await DBOS.runStep(()=>setRunState(brandId,runId,'completed',{counts:{slide,version:input.version,suggestions,shot}}),{name:'finish'});
 }catch(e){
 await DBOS.runStep(()=>setRunState(brandId,runId,'failed_final',{error:runError(e).slice(0,500)}),{name:'fail'});
 }
},{name:'studioPicturePlan'});
