// Request and response schemas of /api/brands/{brandId}/plan/…
import { z } from '@hono/zod-openapi';
import { namedMoney, orNull } from './common.ts';
import { briefSections, campaignStatuses, channels, formats, funnels, intents, objectives, pillars } from '../domain/plan/enums.ts';

const iso = z.string().openapi({ example: '2026-11-27T06:00:00.000Z', description: 'ISO 8601 timestamp' });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).openapi({ example: '2026-11-29', description: 'A calendar date, YYYY-MM-DD' });
const PlanMoney = namedMoney('PlanMoney');

export const Objective = z.enum(objectives).openapi('PlanObjective');
export const Funnel = z.enum(funnels).openapi('PlanFunnel');
export const Pillar = z.enum(pillars).openapi('PlanPillar');
export const Format = z.enum(formats).openapi('PlanFormat');
export const Intent = z.enum(intents).openapi('PlanIntent');
export const Channel = z.enum(channels).openapi('PlanChannel');

export const Settings = z
  .object({
    channels: z.array(z.object({ channel: Channel, postsPerWeek: z.number().int().min(1).max(14) })).openapi({ description: 'A channel at most once.' }),
    pillars: z.array(z.object({ pillar: Pillar, weight: z.number().min(0) })),
    weekStarts: z.number().int().min(0).max(6).openapi({ description: '0 Sunday … 6 Saturday. Every week start date must fall on this weekday.' }),
  })
  .openapi('PlanSettings');

// Readiness, so a screen can show the empty state that links to the screen that fixes it.
export const Ready = z
  .object({
    facts: z.boolean().openapi({ description: 'The brand has at least one approved fact. Drafting needs it.' }),
    channels: z.boolean().openapi({ description: 'The settings list at least one channel. Drafting needs it.' }),
  })
  .openapi('PlanReady');

export const FactRef = z
  .object({ id: z.string(), section: z.string(), subjectName: z.string().nullable(), field: z.string(), value: z.unknown(), unit: z.string().nullable() })
  .openapi('PlanFactRef', { description: 'An approved fact that something cites. A cited id missing from the list is not approved today.' });

// ---------- runs
export const RunState = z.enum(['running', 'awaiting_approval', 'completed', 'failed_retryable', 'failed_final', 'cancelled']).openapi('PlanRunState');
export const PlanRun = z
  .object({
    id: z.string(), kind: z.enum(['week', 'brief']), targetId: z.string().openapi({ description: 'The week start date or the campaign id.' }),
    state: RunState, error: z.string().nullable(), startedAt: iso.nullable(), finishedAt: iso.nullable(),
    estimate: orNull(PlanMoney), actual: orNull(PlanMoney),
    counts: z
      .object({
        items: z.number().int().optional().openapi({ description: 'Items stored.' }),
        dropped: z.number().int().optional().openapi({ description: 'Model items dropped: day outside the week, channel not in settings, or over the posts per week.' }),
      })
      .openapi('PlanRunCounts'),
    createdAt: iso,
  })
  .openapi('PlanRun');
export const Estimate = z
  .object({ estimate: PlanMoney, remaining: PlanMoney.openapi({ description: 'What the tenant may still spend this month.' }) })
  .openapi('PlanEstimate', { description: 'The most the draft can cost. Show it before starting.' });

// ---------- campaigns
export const CampaignStatus = z.enum(campaignStatuses).openapi('PlanCampaignStatus');
export const Campaign = z
  .object({
    id: z.string(), name: z.string(), objective: Objective, status: CampaignStatus,
    startsOn: day.nullable(), endsOn: day.nullable(), segmentId: z.string().nullable(), opportunityId: z.string().nullable(),
    budgetNpr: z.string().nullable().openapi({ description: 'Decimal string. The campaign cap: a paid task that would take its spend over it is refused with 402.' }),
    primaryKpi: z.string().nullable(), kpiTarget: z.string().nullable(), kpiBaseline: z.string().nullable(),
    pausedAt: iso.nullable(), pausedBy: z.string().nullable(), createdAt: iso,
  })
  .openapi('PlanCampaign');
export const CampaignCreate = z
  .object({
    name: z.string().trim().min(1).max(200), objective: Objective, startsOn: day.optional(), endsOn: day.optional(),
    segmentId: z.string().optional(),
    opportunityId: z.string().optional().openapi({ description: 'An accepted opportunity of this brand; a dismissed or foreign one is refused with 400 or 404.' }),
    budgetNpr: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  })
  .openapi('PlanCampaignCreate');
export const CampaignPatch = z
  .object({
    name: z.string().trim().min(1).max(200), objective: Objective, status: CampaignStatus,
    startsOn: day.nullable(), endsOn: day.nullable(), segmentId: z.string().nullable(), budgetNpr: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
    primaryKpi: z.string().trim().max(200).nullable(), kpiTarget: z.string().trim().max(100).nullable(), kpiBaseline: z.string().trim().max(100).nullable(),
  })
  .partial()
  .openapi('PlanCampaignPatch');
export const CampaignsQuery = z.object({ status: CampaignStatus.optional() });

export const Statement = z.object({ text: z.string().trim().min(1).max(2000), factIds: z.array(z.string()).optional() }).openapi('PlanStatement');
export const BriefBody = z.object(Object.fromEntries(briefSections.map((s) => [s, z.array(Statement)])) as Record<(typeof briefSections)[number], z.ZodArray<typeof Statement>>).openapi('PlanBriefBody');
export const Brief = z
  .object({
    id: z.string(), campaignId: z.string(), version: z.number().int(), status: z.enum(['draft', 'approved', 'replaced']), body: BriefBody,
    leftOut: z
      .array(z.object({ section: z.string(), text: z.string(), reason: z.string() }))
      .openapi({ description: 'Removed statements. reason is "no approved fact" (audience and offer_message statements need one).' }),
    approvedAt: iso.nullable(), createdAt: iso,
  })
  .openapi('PlanBrief');
export const BriefView = z
  .object({
    campaign: Campaign,
    approved: orNull(Brief), draft: orNull(Brief),
    facts: z.array(FactRef).openapi({ description: 'The currently approved facts that the two versions cite.' }),
    latestRun: orNull(PlanRun).openapi({ description: 'The newest brief run of this campaign, so a screen can resume RunProgress.' }),
    ready: Ready,
  })
  .openapi('PlanBriefView', { description: 'Editing an approved brief retires it and leaves a new draft: approved becomes null.' });
export const BriefEdit = z.object({ body: BriefBody }).openapi('PlanBriefEdit', {
  description: 'Edits the working copy: the draft if there is one; otherwise the approved version is retired and the edit becomes a new draft. Statements citing no approved fact in audience or offer_message come back in leftOut.',
});

export const ApproveBody = z.object({ version: z.number().int().min(0) }).openapi('PlanApprove', {
  description: 'The version of the draft the owner is looking at. The server approves only when it is still the current draft, else 409.',
});

// ---------- weeks
export const WeekStatus = z.enum(['draft', 'approved', 'replaced']).openapi('PlanWeekStatus');
export const WeekPlan = z
  .object({ id: z.string(), weekStart: day, version: z.number().int(), status: WeekStatus, approvedAt: iso.nullable(), runId: z.string().nullable(), createdAt: iso })
  .openapi('PlanWeekPlan');
export const PlanItem = z
  .object({
    id: z.string(), weekPlanId: z.string(), day, channel: Channel,
    format: orNull(Format), pillar: orNull(Pillar), funnel: orNull(Funnel), intent: orNull(Intent),
    segmentId: z.string().nullable(), campaignId: z.string().nullable(),
    idea: z.string(), cta: z.string(), factIds: z.array(z.string()), position: z.number().int(), origin: z.enum(['model', 'owner']),
  })
  .openapi('PlanItem');
export const ItemCreate = z
  .object({
    day, channel: Channel, format: Format.optional(), pillar: Pillar.optional(), funnel: Funnel.optional(), intent: Intent.optional(),
    segmentId: z.string().optional(), campaignId: z.string().optional(),
    idea: z.string().max(2000).optional(), cta: z.string().max(500).optional(), factIds: z.array(z.string()).optional(),
  })
  .openapi('PlanItemCreate', { description: 'day must fall inside the week. An incomplete item is allowed; it blocks approval until completed.' });
export const ItemPatch = z
  .object({
    day, channel: Channel, format: orNull(Format), pillar: orNull(Pillar), funnel: orNull(Funnel), intent: orNull(Intent),
    segmentId: z.string().nullable(), campaignId: z.string().nullable(),
    idea: z.string().max(2000), cta: z.string().max(500), factIds: z.array(z.string()),
  })
  .partial()
  .openapi('PlanItemPatch');
export const Rule = z
  .enum(['same_day_channel', 'incomplete', 'duplicate_idea', 'unknown_fact', 'channel_count', 'pillar_share', 'format_variety', 'repeat_idea'])
  .openapi('PlanRule');
export const Violation = z
  .object({ rule: Rule, blocking: z.boolean(), itemIds: z.array(z.string()), message: z.string() })
  .openapi('PlanViolation');
export const WeekView = z
  .object({
    weekStart: day, plan: orNull(WeekPlan).openapi({ description: 'The newest draft if there is one, else the approved plan; null when the week has no plan yet.' }),
    items: z.array(PlanItem).openapi({ description: 'Ordered by day, then position.' }),
    violations: z.array(Violation).openapi({ description: 'Blocking ones first.' }),
    blockingCount: z.number().int(),
    canApprove: z.boolean(), cannotApproveReason: z.string().nullable().openapi({ description: 'Why approval is disabled, or null.' }),
    approvedPlan: orNull(WeekPlan).openapi({ description: 'The approval that still stands while a newer draft is shown in plan; null when plan is itself the approved one or nothing is approved.' }),
    facts: z.array(FactRef).openapi({ description: 'The currently approved facts that the items cite.' }),
    latestRun: orNull(PlanRun).openapi({ description: 'The newest run for this week, so a screen can resume RunProgress.' }),
    ready: Ready,
  })
  .openapi('PlanWeekView');
export const WeekParams = z.object({
  weekStart: day.openapi({ param: { name: 'weekStart', in: 'path' }, description: 'Must be the first day of the brand week (settings.weekStarts), else 400.' }),
});
export const ItemResult = z.object({ item: PlanItem, plan: WeekPlan }).openapi('PlanItemResult', { description: 'plan.status shows whether the edit set an approved week back to draft.' });
export const ItemRemoved = z.object({ plan: WeekPlan }).openapi('PlanItemRemoved');

// ---------- overview
export const WeekCard = z
  .object({ weekStart: day, status: z.enum(['none', 'draft', 'approved']), itemCount: z.number().int(), blockingCount: z.number().int(), latestRun: orNull(PlanRun) })
  .openapi('PlanWeekCard');
export const OpportunityCard = z
  .object({ id: z.string(), title: z.string(), suggestedAction: z.string(), whyItMatters: z.string(), confidence: z.enum(['low', 'medium', 'high']) })
  .openapi('PlanOpportunityCard');
export const Overview = z
  .object({
    ready: Ready,
    weeks: z.array(WeekCard).openapi({ description: 'Always two: this week, then next week.' }),
    activeCampaigns: z.array(Campaign),
    opportunities: z.array(OpportunityCard).openapi({ description: 'Accepted opportunities that no campaign started from.' }),
    monthCost: PlanMoney.openapi({ description: "This month's (UTC) AI spend on planning." }),
  })
  .openapi('PlanOverview');

// ---------- strategy (S08)
const nprAmount = z.string().regex(/^\d+(\.\d{1,2})?$/);
export const KpiNode = z
  .object({
    id: z.string().min(1).max(40), parentId: z.string().nullable().openapi({ description: 'The row this one sits under. It must come earlier in the list.' }),
    name: z.string().trim().min(1).max(200), target: z.string().trim().max(100), baseline: z.string().trim().max(100).nullable(), note: z.string().trim().max(300),
    role: z.enum(['goal', 'kpi', 'primary', 'guardrail']).openapi({ description: 'At most one primary. A goal is a top row.' }),
  })
  .openapi('PlanKpiNode');
export const StrategyInput = z
  .object({
    goal: z.string().trim().max(300), goalOwner: z.string().trim().max(120), startsOn: day.nullable(), endsOn: day.nullable(),
    kpis: z.array(KpiNode).max(40),
    category: z.string().trim().max(200), promise: z.string().trim().max(500),
    differentiators: z.array(z.string().max(300)).max(20), prohibitedClaims: z.array(z.string().max(300)).max(30),
    offer: z.string().trim().max(300), offerTerms: z.string().trim().max(300), marginFloorPct: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable(),
    totalBudgetNpr: nprAmount.nullable(), paidMediaNpr: nprAmount.nullable(), aiCapNpr: nprAmount.nullable(),
  })
  .openapi('PlanStrategyInput', { description: 'The whole strategy. Paid media and the AI cap together may not exceed the total budget.' });
export const Strategy = StrategyInput.extend({
  id: z.string(), status: z.enum(['draft', 'approved']), version: z.number().int().openapi({ description: 'Moves with every save; approval must quote the one on screen.' }),
  approvedAt: iso.nullable(),
  budgetChange: z.object({ from: z.string().nullable(), to: z.string().nullable() }).nullable()
    .openapi({ description: 'Set when a budget change sent an approved strategy back to draft; tasks that spend stay refused until it is approved again.' }),
  updatedAt: iso,
}).openapi('PlanStrategy');
export const StrategyView = z.object({ strategy: orNull(Strategy).openapi({ description: 'Null until the first save.' }) }).openapi('PlanStrategyView');

// ---------- campaign workspace (S09)
const StageState = z.enum(['done', 'running', 'waiting', 'blocked', 'not_started']);
export const Workspace = z
  .object({
    campaign: Campaign,
    strategy: z.object({ status: z.enum(['draft', 'approved']), version: z.number().int() }).nullable(),
    kpi: z.object({ name: z.string().nullable(), target: z.string().nullable(), baseline: z.string().nullable(), fromStrategy: z.boolean() }),
    stages: z.array(z.object({ key: z.string(), label: z.string(), state: StageState, detail: z.string().nullable() })).openapi({ description: 'The task graph, in order. Each state is read from the module that owns it.' }),
    cost: z.object({
      estimate: orNull(PlanMoney).openapi({ description: 'The most the next brief draft can cost; null without approved facts.' }),
      actual: z.string().openapi({ description: 'NPR spent on this campaign’s brief drafts. Studio copy and pictures are not attributed to a campaign.' }),
      failed: z.string().openapi({ description: 'NPR of the actual that was spent on failed calls.' }), failedCalls: z.number().int(), calls: z.number().int(),
      cap: z.string().nullable(), usedPercent: z.number().int().nullable(), overBudget: z.boolean(),
      blockedAt: iso.nullable().openapi({ description: 'When a task was last refused for the cap.' }), blockedEstimate: z.string().nullable(),
    }),
    pause: z.object({ paused: z.boolean(), pausedAt: iso.nullable(), pausedBy: z.string().nullable() }),
    risks: z.array(z.object({ severity: z.enum(['danger', 'warn', 'info']), text: z.string(), source: z.string() })),
    timeline: z.array(z.object({
      itemId: z.string(), day, channel: Channel, format: orNull(Format), idea: z.string(), draftId: z.string().nullable(),
      draft: z.enum(['none', 'draft', 'ready']), approval: z.enum(['none', 'waiting', 'approved']), publishedAt: iso.nullable(), publishedUrl: z.string().nullable(),
    })),
    audience: z.object({ segment: z.object({ id: z.string(), name: z.string() }).nullable(), facts: z.array(FactRef) }),
    assets: z.array(z.object({ assetId: z.string(), name: z.string().nullable(), draftId: z.string(), channel: z.string(), day })),
    approvals: z.array(z.object({ draftId: z.string(), channel: z.string(), day, state: z.enum(['waiting', 'approved']) })),
  })
  .openapi('PlanWorkspace');
