import { sql } from 'drizzle-orm';
import { date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { campaignStatuses, channels, formats, funnels, intents, objectives, pillars } from '../../domain/plan/enums.ts';
import { brandColumns, brandPolicies, runColumns } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export type ChannelSetting = { channel: (typeof channels)[number]; postsPerWeek: number };
export type PillarSetting = { pillar: (typeof pillars)[number]; weight: number };

export const planSettings = pgTable(
  'plan_settings',
  {
    id: id(),
    ...brandColumns,
    channels: jsonb('channels').$type<ChannelSetting[]>().notNull().default([]),
    pillars: jsonb('pillars').$type<PillarSetting[]>().notNull().default([]),
    weekStarts: integer('week_starts').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('plan_settings_brand').on(t.brandId), ...brandPolicies('plan_settings')],
);

export const campaigns = pgTable(
  'campaigns',
  {
    id: id(),
    ...brandColumns,
    name: text('name').notNull(),
    objective: text('objective', { enum: objectives }).notNull(),
    status: text('status', { enum: campaignStatuses }).notNull().default('draft'),
    startsOn: date('starts_on', { mode: 'string' }),
    endsOn: date('ends_on', { mode: 'string' }),
    segmentId: uuid('segment_id'),
    opportunityId: uuid('opportunity_id'),
    budgetNpr: numeric('budget_npr', { precision: 12, scale: 2 }),
    /** The one number the campaign is judged on, the goal behind it and where it stood before the campaign. */
    primaryKpi: text('primary_kpi'),
    kpiTarget: text('kpi_target'),
    kpiBaseline: text('kpi_baseline'),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    pausedBy: text('paused_by'),
    /** Set when a task was refused because it would have taken the campaign over its budget; cleared when the budget changes. */
    capBlockedAt: timestamp('cap_blocked_at', { withTimezone: true }),
    capBlockedNpr: numeric('cap_blocked_npr', { precision: 12, scale: 2 }),
    createdAt: createdAt(),
  },
  (t) => [index('campaigns_brand').on(t.brandId, t.createdAt), ...brandPolicies('campaigns')],
);

export const campaignBriefs = pgTable(
  'campaign_briefs',
  {
    id: id(),
    ...brandColumns,
    campaignId: uuid('campaign_id').notNull(),
    version: integer('version').notNull(),
    status: text('status', { enum: ['draft', 'approved', 'replaced'] }).notNull().default('draft'),
    body: jsonb('body').notNull(),
    leftOut: jsonb('left_out').notNull().default([]),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('campaign_briefs_version').on(t.campaignId, t.version), ...brandPolicies('campaign_briefs')],
);

export const weekPlans = pgTable(
  'week_plans',
  {
    id: id(),
    ...brandColumns,
    weekStart: date('week_start', { mode: 'string' }).notNull(),
    version: integer('version').notNull(),
    status: text('status', { enum: ['draft', 'approved', 'replaced'] }).notNull().default('draft'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    runId: uuid('run_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('week_plans_version').on(t.brandId, t.weekStart, t.version), ...brandPolicies('week_plans')],
);

export const planItems = pgTable(
  'plan_items',
  {
    id: id(),
    ...brandColumns,
    weekPlanId: uuid('week_plan_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    channel: text('channel', { enum: channels }).notNull(),
    format: text('format', { enum: formats }),
    pillar: text('pillar', { enum: pillars }),
    funnel: text('funnel', { enum: funnels }),
    intent: text('intent', { enum: intents }),
    segmentId: uuid('segment_id'),
    campaignId: uuid('campaign_id'),
    idea: text('idea').notNull().default(''),
    cta: text('cta').notNull().default(''),
    factIds: uuid('fact_ids').array().notNull().default(sql`'{}'::uuid[]`),
    position: integer('position').notNull().default(0),
    origin: text('origin', { enum: ['model', 'owner'] }).notNull().default('owner'),
    createdAt: createdAt(),
  },
  (t) => [index('plan_items_week').on(t.weekPlanId), ...brandPolicies('plan_items')],
);

export type PlanCounts = { items?: number; dropped?: number; campaigns?: number };

export const planRuns = pgTable(
  'plan_runs',
  {
    id: id(),
    ...brandColumns,
    kind: text('kind', { enum: ['week', 'brief'] }).notNull(),
    targetId: text('target_id').notNull(),
    workflowId: text('workflow_id'),
    counts: jsonb('counts').$type<PlanCounts>().notNull().default({}),
    ...runColumns,
    createdAt: createdAt(),
  },
  (t) => [
    // One active run per target (a week or a campaign), enforced by the database as well as by the start.
    uniqueIndex('plan_runs_one_active').on(t.brandId, t.kind, t.targetId).where(sql`state in ('running', 'awaiting_approval')`),
    ...brandPolicies('plan_runs'),
  ],
);

export type KpiNode = {
  id: string;
  parentId: string | null;
  name: string;
  /** What the number is aiming for, as written (NPR 600,000, 120, 15%). */
  target: string;
  baseline: string | null;
  note: string;
  role: 'goal' | 'kpi' | 'primary' | 'guardrail';
};

/** One strategy per brand: objective and KPI tree, positioning, offer and budget. Approval covers the whole of it. */
export const strategies = pgTable(
  'strategies',
  {
    id: id(),
    ...brandColumns,
    status: text('status', { enum: ['draft', 'approved'] }).notNull().default('draft'),
    version: integer('version').notNull().default(1),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    goal: text('goal').notNull().default(''),
    goalOwner: text('goal_owner').notNull().default(''),
    startsOn: date('starts_on', { mode: 'string' }),
    endsOn: date('ends_on', { mode: 'string' }),
    kpis: jsonb('kpis').$type<KpiNode[]>().notNull().default([]),
    category: text('category').notNull().default(''),
    promise: text('promise').notNull().default(''),
    differentiators: text('differentiators').array().notNull().default(sql`'{}'::text[]`),
    prohibitedClaims: text('prohibited_claims').array().notNull().default(sql`'{}'::text[]`),
    offer: text('offer').notNull().default(''),
    offerTerms: text('offer_terms').notNull().default(''),
    marginFloorPct: numeric('margin_floor_pct', { precision: 5, scale: 2 }),
    totalBudgetNpr: numeric('total_budget_npr', { precision: 12, scale: 2 }),
    paidMediaNpr: numeric('paid_media_npr', { precision: 12, scale: 2 }),
    aiCapNpr: numeric('ai_cap_npr', { precision: 12, scale: 2 }),
    /** Set when a budget change sent an approved strategy back to draft: the budget before and after. Cleared on approval. */
    budgetChange: jsonb('budget_change').$type<{ from: string | null; to: string | null }>(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('strategies_brand').on(t.brandId), ...brandPolicies('strategies')],
);
