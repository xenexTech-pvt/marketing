// Workflows: one list of the runs the brand's modules start (imports, plan drafts, studio runs, research, publish
// sends), read from the modules' own run tables (brand-scoped by row-level security) and, for a run's steps, from
// DBOS by the workflow ID that table holds. Cancel and retry call each module's own function, which checks the state;
// a publish send is never cancelled or retried from here.
import { DBOS } from '@dbos-inc/dbos-sdk';
import { sql } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/runs.ts';
import { isUuid, withBrand, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError } from '../../http/errors.ts';
import { cancelImport, retryImport } from '../../workflows/brand-import.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { cancelRun as cancelPlan, retryRun as retryPlan } from '../plan/index.ts';
import { cancelDiscovery, cancelRun as cancelWatch, retryDiscovery, retryRun as retryWatch } from '../research/index.ts';
import { cancelRun as cancelStudio, retryRun as retryStudio } from '../studio/index.ts';

export { routes } from './routes.ts';

type Row = {
  id: string; kind: z.infer<typeof C.RunKind>; label: string; step: string | null; state: string; error: string | null;
  started_at: Date | null; finished_at: Date | null; created_at: Date; workflow_id: string | null; attempts: number | null;
  usd: string | null; npr: string | null; retried: number;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** Every run of the brand, newest first; with `only`, that one run. */
async function rowsOf(tx: Tx, brandId: string, limit: number, only?: string, dead = false): Promise<Row[]> {
  const pick = only ? sql`where id = ${only}::uuid` : dead ? sql`where state in ('failed_final', 'failed_retryable', 'failed')` : sql``;
  const { rows } = await tx.execute<Row>(sql`
    with runs as (
      select id, 'import' as kind, 'Brand import' as label, stage::text as step, state::text, error, started_at, finished_at, created_at, workflow_id, null::int as attempts
        from import_runs where brand_id = ${brandId}
      union all
      select id, 'plan', case kind when 'week' then 'Week plan draft' else 'Campaign brief draft' end, null, state::text, error, started_at, finished_at, created_at, workflow_id, null
        from plan_runs where brand_id = ${brandId}
      union all
      select id, 'studio', case kind when 'generate' then 'Studio drafts' when 'render' then 'Studio render' when 'picture_plan' then 'Studio shot plan' else 'Studio picture' end, null, state::text, error, started_at, finished_at, created_at, workflow_id, null
        from studio_runs where brand_id = ${brandId}
      union all
      select id, 'research_watch', 'Competitor watch (' || trigger || ')', null, state::text, error, started_at, finished_at, created_at, workflow_id, null
        from watch_runs where brand_id = ${brandId}
      union all
      select id, 'research_discovery', 'Competitor discovery', null, state::text, error, started_at, finished_at, created_at, workflow_id, null
        from discovery_runs where brand_id = ${brandId}
      union all
      select id, 'publish', 'Publish send', state, state, error, claimed_at, coalesce(published_at, case when state in ('failed', 'cancelled') then created_at end), created_at, workflow_id, attempts
        from publish_jobs where brand_id = ${brandId}
    ), picked as (select * from runs ${pick} order by created_at desc limit ${limit})
    select p.*,
      (select round(sum(cost_usd), 4)::text from cost_events c where c.brand_id = ${brandId} and c.run_id = p.id::text) as usd,
      (select sum(cost_npr)::text from cost_events c where c.brand_id = ${brandId} and c.run_id = p.id::text) as npr,
      (select count(*)::int from audit_events a where a.brand_id = ${brandId} and a.object_id = p.id::text and a.action like '%.retry') as retried
    from picked p order by p.created_at desc`);
  return rows;
}

function view(r: Row): z.infer<typeof C.WorkflowRun> {
  const publish = r.kind === 'publish';
  const active = r.state === 'running' || r.state === 'awaiting_approval';
  return {
    id: r.id, kind: r.kind, label: r.label, state: r.state, step: r.step,
    startedAt: iso(r.started_at), finishedAt: iso(r.finished_at), createdAt: iso(r.created_at)!,
    cost: r.usd === null ? null : { usd: r.usd, npr: r.npr! },
    retries: publish ? Math.max((r.attempts ?? 0) - 1, 0) : r.retried,
    error: r.error,
    canCancel: !publish && active,
    canRetry: !publish && r.state === 'failed_retryable',
    note: !publish ? null
      : r.state === 'unknown'
      ? 'The post may be live. Check the page, then resolve it in the Calendar. A send with an unknown outcome is never retried.'
      : 'Publish sends are managed in the Calendar, never retried or cancelled from here.',
  };
}

export async function listRuns(brandId: string, limit: number): Promise<z.infer<typeof C.WorkflowRun>[]> {
  return withBrand(brandId, async (tx) => (await rowsOf(tx, brandId, limit)).map(view));
}

async function one(tx: Tx, brandId: string, id: string): Promise<Row> {
  const [row] = isUuid(id) ? await rowsOf(tx, brandId, 1, id) : [];
  if (!row) throw new NotFoundError('workflow_run', id);
  return row;
}

/** Runs that failed and are not running again: a final failure, a retryable one nobody retried, or a publish send that failed. Retry is offered only where the module says it is safe (`canRetry`). */
export async function deadLetters(brandId: string, limit: number): Promise<z.infer<typeof C.WorkflowRun>[]> {
  return withBrand(brandId, async (tx) => (await rowsOf(tx, brandId, limit, undefined, true)).map(view));
}

export async function getRunDetail(brandId: string, id: string): Promise<z.infer<typeof C.WorkflowDetail>> {
  const { row, calls } = await withBrand(brandId, async (tx) => {
    const row = await one(tx, brandId, id);
    const [c] = (await tx.execute<{ calls: number; failed: number }>(
      sql`select count(*)::int as calls, (count(*) filter (where not ok))::int as failed from cost_events where brand_id = ${brandId} and run_id = ${id}`,
    )).rows;
    return { row, calls: c! };
  });
  let steps: z.infer<typeof C.WorkflowStep>[] = [];
  let available = false;
  const workflowId = row.workflow_id ?? (row.kind === 'publish' ? null : row.id);
  if (workflowId) {
    try {
      const found = await DBOS.listWorkflowSteps(workflowId);
      if (found) {
        available = true;
        steps = found.map((s) => ({
          index: s.functionID, name: s.name, status: s.error ? 'failed' : 'done', error: s.error ? s.error.message : null,
          startedAt: s.startedAtEpochMs ? new Date(s.startedAtEpochMs).toISOString() : null,
          finishedAt: s.completedAtEpochMs ? new Date(s.completedAtEpochMs).toISOString() : null,
        }));
      }
    } catch {
      // The engine is not running in this process: the run's own row still answers.
    }
  }
  return { run: view(row), workflowId: row.workflow_id, steps, stepsAvailable: available, calls: calls.calls, failedCalls: calls.failed };
}

/** The module's own cancel for the run's kind. It answers 409 for a run that is not active. */
export async function cancel(brandId: string, id: string): Promise<void> {
  const r = view(await withBrand(brandId, (tx) => one(tx, brandId, id)));
  if (r.kind === 'publish') throw new ConflictError(r.note!);
  if (r.kind === 'import') return cancelImport(brandId, id);
  if (r.kind === 'plan') return cancelPlan(brandId, id);
  if (r.kind === 'studio') return cancelStudio(brandId, id);
  if (r.kind === 'research_watch') return cancelWatch(brandId, id);
  return cancelDiscovery(brandId, id);
}

/** The module's own retry for the run's kind: from the failed step, so a paid call that finished is not repeated. */
export async function retry(brandId: string, id: string): Promise<void> {
  const r = view(await withBrand(brandId, (tx) => one(tx, brandId, id)));
  if (r.kind === 'publish') throw new ConflictError(r.note!);
  if (r.kind === 'import') return retryImport(brandId, id);
  if (r.kind === 'plan') return retryPlan(brandId, id);
  if (r.kind === 'studio') return retryStudio(brandId, id, await withBrand(brandId, (tx) => approvedFacts(tx, brandId)));
  if (r.kind === 'research_watch') return retryWatch(brandId, id);
  return retryDiscovery(brandId, id);
}
