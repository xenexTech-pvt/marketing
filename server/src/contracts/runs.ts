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

export const ScheduleState = z.enum(['active', 'paused', 'skip_next', 'emergency']).openapi('ScheduleState', {
  description: 'active: runs on its cadence. paused: this brand is left out of the job. skip_next: the next run leaves this brand out once. emergency: the tenant-wide Emergency pause is stopping it.',
});

export const Schedule = z
  .object({
    job: z.string(), name: z.string(), cadence: z.string(), what: z.string(),
    state: ScheduleState, paused: z.boolean(), skipNext: z.boolean(),
    canSkip: z.boolean(), paysForModels: z.boolean().openapi({ description: 'True when a run makes model or search calls (and so stops under Emergency pause).' }),
    lastRunAt: orNull(z.string()), lastOk: z.boolean().nullable(), lastMessage: orNull(z.string()),
    nextRunAt: orNull(z.string()).openapi({ description: 'The next clock run for the whole job (UTC); null while paused for this brand or under Emergency pause.' }),
  })
  .openapi('Schedule');

export const Schedules = z
  .object({
    emergency: z.object({ paused: z.boolean(), since: orNull(z.string()), by: orNull(z.string()) }).openapi('EmergencyState'),
    schedules: z.array(Schedule),
  })
  .openapi('Schedules');

export const ScheduleSet = z.object({ job: z.string(), paused: z.boolean().optional(), skipNext: z.boolean().optional() }).openapi('ScheduleSet');
export const ScheduleRunNow = z.object({ job: z.string() }).openapi('ScheduleRunNow');
export const RunNowResult = z.object({ ok: z.boolean(), message: z.string(), schedules: Schedules }).openapi('RunNowResult');
export const EmergencySet = z.object({ paused: z.boolean() }).openapi('EmergencySet');
