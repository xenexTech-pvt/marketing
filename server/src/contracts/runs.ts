import { z } from '@hono/zod-openapi';
import { namedMoney, orNull } from './common.ts';

export const RunKind = z.enum(['import', 'plan', 'studio', 'research_watch', 'research_discovery', 'publish']).openapi('WorkflowKind');

export const WorkflowRun = z
  .object({
    id: z.string(),
    kind: RunKind,
    label: z.string(),
    state: z.string().openapi({ description: 'A run state (running, awaiting_approval, completed, failed_retryable, failed_final, cancelled) or, for a publish send, the job state.' }),
    step: orNull(z.string()).openapi({ description: 'The stage a run is at, where it records one.' }),
    startedAt: orNull(z.string()),
    finishedAt: orNull(z.string()),
    createdAt: z.string(),
    cost: orNull(namedMoney('WorkflowCost')).openapi({ description: 'What the run’s model, search and picture calls cost, from the cost ledger; null when it made none.' }),
    retries: z.number().int(),
    error: orNull(z.string()).openapi({ description: 'Why it failed, in words meant for the owner.' }),
    canCancel: z.boolean(),
    canRetry: z.boolean(),
    note: orNull(z.string()).openapi({ description: 'Why a run cannot be retried or cancelled here.' }),
  })
  .openapi('WorkflowRun');

export const WorkflowStep = z
  .object({
    index: z.number().int(),
    name: z.string(),
    status: z.enum(['done', 'failed']),
    error: orNull(z.string()),
    startedAt: orNull(z.string()),
    finishedAt: orNull(z.string()),
  })
  .openapi('WorkflowStep');

export const WorkflowDetail = z
  .object({
    run: WorkflowRun,
    workflowId: orNull(z.string()),
    steps: z.array(WorkflowStep),
    stepsAvailable: z.boolean().openapi({ description: 'False when the workflow engine has no record of the run (a publish job not yet sent, or an older run).' }),
    calls: z.number().int(),
    failedCalls: z.number().int(),
  })
  .openapi('WorkflowDetail');

export const WorkflowList = z.array(WorkflowRun);

export const WorkflowQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
