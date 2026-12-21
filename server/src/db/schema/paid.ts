import { sql } from 'drizzle-orm';
import { date, integer, jsonb, pgTable, text, timestamp, uniqueIndex, index, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const adObjectives = ['leads', 'sales', 'traffic', 'awareness'] as const;
/** draft: being planned. launched: running on the platform (or recorded as run by hand). paused. ended. */
export const adStatuses = ['draft', 'launched', 'paused', 'ended'] as const;
export const adResultSources = ['platform', 'manual'] as const;

/** Who the ads go to. A segment is a knowledge segment; the rest is how the platform's targeting is set. */
export type AdAudience = { segmentId: string | null; segmentName: string | null; locations: string; ageMin: number | null; ageMax: number | null; languages: string[] };
/** A creative is an approved Studio draft, pinned to the version and the files that were approved. */
export type AdCreative = { draftId: string; version: number; title: string; renders: { ratio: string; sha256: string; index?: number }[] };

/**
 * The spend limits, one row per brand. Whole NPR, never a float. capNpr is the most the brand may have committed in total (budgets of
 * launched campaigns, or what an ended one really spent); 0 means nothing may be launched. Only an Owner changes them, and every change is audited.
 */
export const paidSettings = pgTable(
  'paid_settings',
  {
    id: id(),
    ...brandColumns,
    capNpr: integer('cap_npr').notNull().default(0),
    dailyCapNpr: integer('daily_cap_npr').notNull().default(0),
    campaignCapNpr: integer('campaign_cap_npr').notNull().default(0),
    updatedBy: text('updated_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('paid_settings_brand').on(t.brandId), ...brandPolicies('paid_settings')],
);

/** An ad campaign plan. Every edit bumps `revision`, so an approval of an earlier revision no longer matches. */
export const adCampaigns = pgTable(
  'ad_campaigns',
  {
    id: id(),
    ...brandColumns,
    name: text('name').notNull(),
    objective: text('objective', { enum: adObjectives }).notNull(),
    platform: text('platform').notNull().default('meta'),
    audience: jsonb('audience').$type<AdAudience>().notNull(),
    creatives: jsonb('creatives').$type<AdCreative[]>().notNull().default([]),
    dailyBudgetNpr: integer('daily_budget_npr').notNull(),
    /** The campaign's own cap: nothing about it may spend more than this in total. */
    totalBudgetNpr: integer('total_budget_npr').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    /** The most one lead (or one conversion) may cost, in NPR; used to advise a pause. */
    allowedCostNpr: integer('allowed_cost_npr'),
    revision: integer('revision').notNull().default(1),
    status: text('status', { enum: adStatuses }).notNull().default('draft'),
    platformCampaignId: text('platform_campaign_id'),
    launchMode: text('launch_mode', { enum: ['manual', 'connector'] }),
    launchedBy: text('launched_by'),
    launchedAt: timestamptz('launched_at'),
    pausedReason: text('paused_reason'),
    editedBy: text('edited_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ad_campaigns_brand').on(t.brandId, t.status), ...brandPolicies('ad_campaigns')],
);

/** One campaign's numbers for one day, from the platform or typed by hand with a note. Null is "not reported", never zero. */
export const adResults = pgTable(
  'ad_results',
  {
    id: id(),
    ...brandColumns,
    campaignId: uuid('campaign_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    spendNpr: integer('spend_npr').notNull(),
    impressions: integer('impressions'),
    clicks: integer('clicks'),
    leads: integer('leads'),
    conversions: integer('conversions'),
    source: text('source', { enum: adResultSources }).notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ad_results_day').on(t.brandId, t.campaignId, t.day), ...brandPolicies('ad_results')],
);
