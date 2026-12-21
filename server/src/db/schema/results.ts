import { sql } from 'drizzle-orm';
import { date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const metricSources = ['meta', 'manual'] as const;
export const learningStatuses = ['proposed', 'accepted', 'rejected'] as const;

/** One evidence line of a learning: a post, one of its numbers and the value stored when the learning was made. */
export type LearningEvidence = { jobId: string; ref: string; label: string; metric: string; value: number };

/**
 * The latest numbers of one published post. A null count was not reported by the source: it is never stored as zero.
 * One row per post; a manual row is never overwritten by the daily fetch.
 */
export const resultMetrics = pgTable(
  'result_metrics',
  {
    id: id(),
    ...brandColumns,
    jobId: uuid('job_id').notNull(),
    channelId: uuid('channel_id').notNull(),
    platform: text('platform').notNull(),
    draftId: uuid('draft_id').notNull(),
    campaignId: uuid('campaign_id'),
    reach: integer('reach'),
    impressions: integer('impressions'),
    engagement: integer('engagement'),
    clicks: integer('clicks'),
    saves: integer('saves'),
    shares: integer('shares'),
    comments: integer('comments'),
    source: text('source', { enum: metricSources }).notNull(),
    /** Where a manual number came from, in the owner's words. Empty for a fetched row. */
    note: text('note'),
    measuredAt: timestamptz('measured_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('result_metrics_job').on(t.brandId, t.jobId), index('result_metrics_brand').on(t.brandId, t.measuredAt), ...brandPolicies('result_metrics')],
);

/** The state of the last fetch, one row per brand: shown as "synced" or as its error. */
export const resultSyncs = pgTable(
  'result_syncs',
  {
    id: id(),
    ...brandColumns,
    lastAttemptAt: timestamptz('last_attempt_at'),
    lastSuccessAt: timestamptz('last_success_at'),
    lastError: text('last_error'),
    fetched: integer('fetched').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('result_syncs_brand').on(t.brandId), ...brandPolicies('result_syncs')],
);

/** A learning the model proposed from results; the owner accepts or rejects it. Accepted ones are read by Plan and Studio. */
export const learnings = pgTable(
  'learnings',
  {
    id: id(),
    ...brandColumns,
    batchId: uuid('batch_id').notNull(),
    statement: text('statement').notNull(),
    action: text('action').notNull(),
    evidence: jsonb('evidence').$type<LearningEvidence[]>().notNull().default([]),
    status: text('status', { enum: learningStatuses }).notNull().default('proposed'),
    decidedAt: timestamptz('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index('learnings_brand').on(t.brandId, t.status, t.createdAt), ...brandPolicies('learnings')],
);

export const outcomeKinds = ['leads', 'customers', 'orders', 'revenue_npr'] as const;
export const experimentStatuses = ['draft', 'running', 'concluded'] as const;
export const experimentMetrics = ['engagement_rate', 'ctr', 'reach', 'impressions', 'engagement', 'clicks', 'saves', 'shares', 'comments'] as const;

/**
 * A conversion or revenue figure the owner typed for a day, with where it came from. Prachaar records no sales itself, so
 * the funnel below the clicks is only what is entered here; nothing is estimated.
 */
export const resultOutcomes = pgTable(
  'result_outcomes',
  {
    id: id(),
    ...brandColumns,
    kind: text('kind', { enum: outcomeKinds }).notNull(),
    /** A count, or whole NPR for revenue. */
    value: integer('value').notNull(),
    campaignId: uuid('campaign_id'),
    day: date('day', { mode: 'string' }).notNull(),
    /** Where the figure came from, in the owner's words. Required. */
    note: text('note').notNull(),
    enteredBy: text('entered_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('result_outcomes_brand').on(t.brandId, t.day), ...brandPolicies('result_outcomes')],
);

/** An A/B record: a hypothesis, two drafts as variants and one metric. The result is computed from Results numbers, never stored. */
export const experiments = pgTable(
  'experiments',
  {
    id: id(),
    ...brandColumns,
    /** Shown as EXP-012: one more than the brand's highest. */
    number: integer('number').notNull(),
    hypothesis: text('hypothesis').notNull(),
    metric: text('metric', { enum: experimentMetrics }).notNull(),
    variantA: uuid('variant_a').notNull(),
    variantB: uuid('variant_b').notNull(),
    status: text('status', { enum: experimentStatuses }).notNull().default('draft'),
    startsOn: date('starts_on', { mode: 'string' }),
    endsOn: date('ends_on', { mode: 'string' }),
    conclusion: text('conclusion'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('experiments_number').on(t.brandId, t.number), ...brandPolicies('experiments')],
);
