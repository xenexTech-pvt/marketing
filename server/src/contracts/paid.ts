// Request and response schemas of /api/brands/{brandId}/paid/…
import { z } from '@hono/zod-openapi';
import { adObjectives, adResultSources, adStatuses } from '../db/schema/paid.ts';
import { orNull } from './common.ts';

const iso = z.string().openapi({ example: '2026-12-01T04:15:00.000Z', description: 'ISO 8601 timestamp, UTC' });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).openapi({ example: '2026-12-21', description: 'A calendar day, YYYY-MM-DD' });
const npr = z.number().int().min(0).max(100_000_000).openapi({ description: 'Whole NPR' });
const count = z.number().int().min(0).max(2_000_000_000);

export const Objective = z.enum(adObjectives).openapi('AdObjective');
export const Status = z.enum(adStatuses).openapi('AdStatus');

export const Audience = z
  .object({
    segmentId: orNull(z.string()), segmentName: orNull(z.string()), locations: z.string(),
    ageMin: orNull(z.number().int()), ageMax: orNull(z.number().int()), languages: z.array(z.string()),
  })
  .openapi('AdAudience');
export const AudienceInput = z.object({
  segmentId: z.string().nullable().openapi({ description: 'A knowledge segment of this brand, or null.' }),
  locations: z.string().trim().min(1).max(300),
  ageMin: z.number().int().min(13).max(65).nullable(), ageMax: z.number().int().min(13).max(65).nullable(),
  languages: z.array(z.string().trim().min(1).max(40)).max(6),
});
export const Creative = z
  .object({ draftId: z.string(), version: z.number(), title: z.string(), renders: z.array(z.object({ ratio: z.string(), sha256: z.string(), index: z.number().optional() })) })
  .openapi('AdCreative');

export const Limits = z
  .object({ capNpr: z.number(), dailyCapNpr: z.number(), campaignCapNpr: z.number(), ceilingNpr: z.number(), updatedBy: orNull(z.string()) })
  .openapi('PaidLimits', { description: 'Whole NPR. A cap of 0 means nothing may be launched. ceilingNpr is the deployment\'s hard ceiling for the account cap.' });
export const LimitsInput = z.object({ capNpr: npr, dailyCapNpr: npr, campaignCapNpr: npr });

export const Totals = z
  .object({ spendNpr: z.number(), impressions: orNull(z.number()), clicks: orNull(z.number()), leads: orNull(z.number()), conversions: orNull(z.number()), costPerLeadNpr: orNull(z.number()), costPerConversionNpr: orNull(z.number()), days: z.number() })
  .openapi('AdTotals', { description: 'Sums of what was reported. A count nobody reported is null, not zero; a cost per lead needs at least one lead.' });

export const Advice = z.object({ kind: z.enum(['pause', 'stop']), message: z.string() }).openapi('AdAdvice');

export const CampaignSummary = z
  .object({
    id: z.string(), name: z.string(), objective: Objective, status: Status, dailyBudgetNpr: z.number(), totalBudgetNpr: z.number(),
    startsOn: day, endsOn: day, spendNpr: z.number(), capReached: z.boolean(), approved: z.boolean(), platformCampaignId: orNull(z.string()),
  })
  .openapi('AdCampaignSummary');

export const Connection = z
  .object({ connected: z.boolean(), platform: z.string(), note: z.string() })
  .openapi('AdConnection', { description: 'Whether an ad platform is connected. None is yet: launches are recorded by hand.' });

export const Overview = z
  .object({
    connection: Connection, limits: Limits, committedNpr: z.number().openapi({ description: 'Budgets of launched and paused campaigns plus what ended ones really spent.' }),
    remainingNpr: z.number(), campaigns: z.array(CampaignSummary), totals: Totals,
    segments: z.array(z.object({ id: z.string(), name: z.string() })),
    creatives: z.array(z.object({ draftId: z.string(), version: z.number(), title: z.string(), channel: z.string() })).openapi({ description: 'Approved drafts that can be used as ad creatives.' }),
  })
  .openapi('PaidOverview');

export const ChecklistItem = z.object({ label: z.string(), state: z.enum(['done', 'blocked', 'waiting']), detail: orNull(z.string()) }).openapi('AdChecklistItem');
export const ResultRow = z
  .object({ day, spendNpr: z.number(), impressions: orNull(z.number()), clicks: orNull(z.number()), leads: orNull(z.number()), conversions: orNull(z.number()), source: z.enum(adResultSources), note: orNull(z.string()) })
  .openapi('AdResultRow');
export const Detail = z
  .object({
    id: z.string(), name: z.string(), objective: Objective, status: Status, platform: z.string(), audience: Audience, creatives: z.array(Creative),
    dailyBudgetNpr: z.number(), totalBudgetNpr: z.number(), startsOn: day, endsOn: day, allowedCostNpr: orNull(z.number()), revision: z.number(),
    platformCampaignId: orNull(z.string()), launchMode: orNull(z.enum(['manual', 'connector'])), launchedBy: orNull(z.string()), launchedAt: orNull(iso), pausedReason: orNull(z.string()),
    editedBy: z.string(), canEdit: z.boolean(),
    payloadHash: z.string().openapi({ description: 'What an approval binds to; send it back to approve.' }),
    approved: z.boolean().openapi({ description: 'An approval of exactly this revision is valid now.' }), approvalExpiresAt: orNull(iso), approvedBy: orNull(z.string()),
    checklist: z.array(ChecklistItem), problems: z.array(z.string()).openapi({ description: 'Why it cannot be approved or launched now.' }),
    committedNpr: z.number(), remainingNpr: z.number(),
    results: z.array(ResultRow), totals: Totals, capReached: z.boolean(), advice: orNull(Advice),
  })
  .openapi('AdCampaign');

export const CampaignInput = z.object({
  name: z.string().trim().min(1).max(120), objective: Objective, audience: AudienceInput,
  creativeDraftIds: z.array(z.string()).max(10).openapi({ description: 'Ready Studio drafts that are approved; each is pinned at its current version and files.' }),
  dailyBudgetNpr: npr.min(1), totalBudgetNpr: npr.min(1), startsOn: day, endsOn: day, allowedCostNpr: orNull(npr.min(1)),
});
export const CampaignPatch = CampaignInput.partial();
export const ApproveBody = z.object({ payloadHash: z.string() });
export const LaunchBody = z.object({
  platformCampaignId: z.string().trim().min(1).max(100).optional().openapi({ description: 'Required when no ad platform is connected: the campaign id the owner created in the platform by hand.' }),
});
export const ReasonBody = z.object({ reason: z.string().trim().min(3).max(300) });
export const ResultsBody = z.object({
  day, spendNpr: npr, impressions: count.nullable().optional(), clicks: count.nullable().optional(), leads: count.nullable().optional(), conversions: count.nullable().optional(),
  note: z.string().trim().min(1).max(300).openapi({ description: 'Where these numbers came from.' }),
});
export const SyncResult = z.object({ fetched: z.number(), connected: z.boolean(), message: z.string() }).openapi('AdSyncResult');
