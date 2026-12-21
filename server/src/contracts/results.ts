// Request and response schemas of /api/brands/{brandId}/results.
import { z } from '@hono/zod-openapi';

const iso = z.string().openapi({ example: '2026-12-21T06:00:00.000Z', description: 'ISO 8601 timestamp' });
const count = z.number().int().nonnegative();
const reported = count.nullable().openapi({ description: 'null when the source did not report it. Never zero for "unknown".' });

export const Metrics = z
  .object({ reach: reported, impressions: reported, engagement: reported, clicks: reported, saves: reported, shares: reported, comments: reported })
  .openapi('ResultMetrics');

export const Rate = z
  .object({ value: z.number().nullable(), numerator: z.number(), denominator: z.number() })
  .openapi('ResultRate', { description: 'numerator ÷ denominator over the posts that reported both; value is null when the denominator is 0.' });

export const MetricsSourceName = z.enum(['meta', 'manual']).openapi('ResultSource');

export const Post = z
  .object({
    jobId: z.string(), draftId: z.string(), title: z.string().nullable(), kind: z.string().nullable(), platform: z.string(), accountName: z.string().nullable(),
    externalUrl: z.string().nullable(), publishedAt: iso, manual: z.boolean().openapi({ description: 'The post was made by hand, so it has no automatic numbers.' }),
    campaignId: z.string().nullable(), campaignName: z.string().nullable(),
    metrics: Metrics.nullable().openapi({ description: 'null: no numbers yet.' }),
    source: MetricsSourceName.nullable(), note: z.string().nullable(), measuredAt: iso.nullable(),
  })
  .openapi('ResultPost');

export const Rollup = z
  .object({
    key: z.string(), label: z.string(), posts: count, withNumbers: count,
    reach: reported, impressions: reported, engagement: reported, clicks: reported, saves: reported, shares: reported, comments: reported,
    engagementRate: Rate, ctr: Rate,
  })
  .openapi('ResultRollup');

export const Sync = z
  .object({ lastAttemptAt: iso.nullable(), lastSuccessAt: iso.nullable(), lastError: z.string().nullable(), fetched: count, skipped: count, failed: count })
  .openapi('ResultSync');

export const PaidSpend = z
  .object({
    spendNpr: z.number(), impressions: z.number().nullable(), clicks: z.number().nullable(), leads: z.number().nullable(), conversions: z.number().nullable(),
    costPerLeadNpr: z.number().nullable(), costPerConversionNpr: z.number().nullable(), days: z.number(), campaigns: z.number(),
  })
  .openapi('ResultPaidSpend', { description: 'Ad spend and what it bought in the period, from Paid (the platform\'s numbers or typed ones). Whole NPR; a count nobody reported is null.' });

export const Overview = z
  .object({
    days: z.number().int(), from: iso, to: iso,
    metaConfigured: z.boolean().openapi({ description: 'False: the server cannot fetch numbers from Meta; the owner enters them by hand.' }),
    sync: Sync.nullable(), posts: z.array(Post), totals: Rollup, byChannel: z.array(Rollup), byCampaign: z.array(Rollup),
    reliability: z.object({ published: count, intended: count, rate: z.number().nullable() }).openapi({ description: 'Published and reconciled posts ÷ publish actions that ended (published, failed, unknown, blocked).' }),
    paid: PaidSpend.nullable(),
  })
  .openapi('ResultOverview');

export const OverviewQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(30).openapi({ param: { name: 'days', in: 'query' }, description: 'The last N days (default 30).' }) });

export const JobParams = z.object({
  brandId: z.string().openapi({ param: { name: 'brandId', in: 'path' } }),
  id: z.string().openapi({ param: { name: 'id', in: 'path' }, description: 'The publish job' }),
});

export const ManualMetrics = z
  .object({
    reach: count.optional(), impressions: count.optional(), engagement: count.optional(), clicks: count.optional(), saves: count.optional(), shares: count.optional(), comments: count.optional(),
    note: z.string().min(1).max(300).openapi({ description: 'Where the numbers came from, for example "Meta Business Suite, 21 Dec".' }),
  })
  .openapi('ResultManualMetrics');

export const SyncResult = z.object({ fetched: count, skipped: count, failed: count, error: z.string().nullable() }).openapi('ResultSyncResult');

export const Evidence = z
  .object({ jobId: z.string(), ref: z.string(), label: z.string(), metric: z.string(), value: z.number() })
  .openapi('LearningEvidence');

export const Learning = z
  .object({
    id: z.string(), batchId: z.string(), statement: z.string(), action: z.string(), evidence: z.array(Evidence),
    status: z.enum(['proposed', 'accepted', 'rejected']), decidedAt: iso.nullable(), createdAt: iso,
  })
  .openapi('Learning');

export const LearningsQuery = z.object({ status: z.enum(['proposed', 'accepted', 'rejected']).optional().openapi({ param: { name: 'status', in: 'query' } }) });
export const LearnResult = z.object({ created: z.array(Learning), dropped: count }).openapi('LearnResult');
export const LearningDecision = z.object({ status: z.enum(['accepted', 'rejected']) }).openapi('LearningDecision');

// ---- Funnel and revenue ----------------------------------------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).openapi({ example: '2026-12-21', description: 'A calendar day, YYYY-MM-DD' });
export const OutcomeKind = z.enum(['leads', 'customers', 'orders', 'revenue_npr']).openapi('ResultOutcomeKind');
export const Outcome = z
  .object({
    id: z.string(), kind: OutcomeKind, value: count, day, campaignId: z.string().nullable(), campaignName: z.string().nullable(),
    note: z.string().openapi({ description: 'Where the figure came from, typed by the person.' }), enteredBy: z.string(), createdAt: iso,
  })
  .openapi('ResultOutcome');
export const OutcomeCreate = z
  .object({
    kind: OutcomeKind, value: z.number().int().min(0).max(1_000_000_000), day, campaignId: z.string().optional(),
    note: z.string().trim().min(1).max(300).openapi({ description: 'Where the figure came from, for example "Shop till, week of 14 Dec".' }),
  })
  .openapi('ResultOutcomeCreate');
export const FunnelStep = z
  .object({
    key: z.enum(['reached', 'clicks', 'leads', 'customers', 'orders', 'revenue_npr']), label: z.string(), value: count.nullable().openapi({ description: 'null: nothing reported or entered.' }),
    source: z.enum(['results', 'entered']).openapi({ description: 'results: summed from post numbers; entered: typed in with a source note.' }),
  })
  .openapi('ResultFunnelStep');
export const Funnel = z
  .object({ days: z.number().int(), steps: z.array(FunnelStep), entries: z.array(Outcome) })
  .openapi('ResultFunnel', { description: 'Reach and clicks come from post numbers; leads, customers, orders and revenue only from what a person entered. Nothing is estimated.' });

// ---- Experiments ------------------------------------------------------------------------------------------------------

export const ExperimentMetric = z.enum(['engagement_rate', 'ctr', 'reach', 'impressions', 'engagement', 'clicks', 'saves', 'shares', 'comments']).openapi('ExperimentMetric');
export const ExperimentVariant = z
  .object({
    draftId: z.string(), label: z.string().nullable(), posts: count, withNumbers: count,
    value: z.number().nullable().openapi({ description: 'The metric over its posts: a rate (0 to 1) or the sum of reported counts. null when no post reported it.' }),
    numerator: z.number().nullable(), denominator: z.number().nullable(),
  })
  .openapi('ExperimentVariant');
export const ExperimentResult = z
  .object({
    state: z.enum(['no_data', 'not_enough_data', 'no_clear_difference', 'likely_difference', 'not_tested']),
    leader: z.enum(['A', 'B']).nullable(), pValue: z.number().nullable(), note: z.string(),
  })
  .openapi('ExperimentResult');
export const Experiment = z
  .object({
    id: z.string(), number: z.number().int(), code: z.string().openapi({ example: 'EXP-012' }), hypothesis: z.string(), metric: ExperimentMetric,
    status: z.enum(['draft', 'running', 'concluded']), startsOn: day.nullable(), endsOn: day.nullable(), conclusion: z.string().nullable(), createdAt: iso,
    a: ExperimentVariant, b: ExperimentVariant, result: ExperimentResult,
  })
  .openapi('Experiment');
export const ExperimentCreate = z
  .object({
    hypothesis: z.string().trim().min(1).max(400), metric: ExperimentMetric,
    variantA: z.string().openapi({ description: 'A draft' }), variantB: z.string().openapi({ description: 'Another draft' }),
  })
  .openapi('ExperimentCreate');
export const ExperimentConclude = z.object({ conclusion: z.string().trim().max(600).optional() }).openapi('ExperimentConclude');

// ---- Competitors and cost -----------------------------------------------------------------------------------------------

export const CompetitorShare = z
  .object({ competitorId: z.string(), name: z.string(), observations: count, share: z.number().openapi({ description: 'Its observations ÷ all observations in the period (0 to 1).' }), types: z.record(z.string(), count) })
  .openapi('ResultCompetitorShare');
export const CompetitorsTab = z
  .object({ days: z.number().int(), total: count, ownPosts: count, rows: z.array(CompetitorShare), note: z.string() })
  .openapi('ResultCompetitors');

const money = z.string().openapi({ example: '12.50', description: 'NPR with 2 decimals' });
export const CostPost = z
  .object({ jobId: z.string(), title: z.string().nullable(), platform: z.string(), publishedAt: iso, spendNpr: money.nullable().openapi({ description: 'null: no cost was recorded for this post.' }), reach: reported, clicks: reported })
  .openapi('ResultCostPost');
export const CostTab = z
  .object({
    days: z.number().int(), spendNpr: money, calls: count,
    attributedNpr: money.openapi({ description: 'The part of the spend that belongs to a post published in the period.' }),
    perPostNpr: money.nullable(), perClickNpr: money.nullable(), perThousandReachNpr: money.nullable(), perLeadNpr: money.nullable(),
    leads: count.nullable(), posts: z.array(CostPost), note: z.string(),
  })
  .openapi('ResultCost');
export const VariantChoice = z
  .object({ draftId: z.string(), label: z.string(), channel: z.string(), day: z.string(), status: z.enum(['draft', 'ready']) })
  .openapi('ExperimentVariantChoice', { description: 'A draft that can be a variant.' });
