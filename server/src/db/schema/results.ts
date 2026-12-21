import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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
