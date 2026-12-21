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
