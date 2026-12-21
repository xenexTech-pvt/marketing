// S09 Campaign workspace: one read of everything the campaign screen's tabs show, and the budget cap that stops a task.
// Other modules are read through their index.ts only. Nothing here is invented: a tab whose module does not exist
// yet (Results, Leads) has no field here and the screen shows its empty state.
import { and, eq, ne, sql } from 'drizzle-orm';
import type { ApprovedFact, Money } from '../../contracts/common.ts';
import { campaigns, planItems, weekPlans } from '../../db/schema/plan.ts';
import { withBrand, type Tx } from '../../db/tenant.ts';
import { BudgetError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { validApproval } from '../approve/index.ts';
import { listAssets, listSubjects } from '../knowledge/index.ts';
import { listPublished } from '../publish/index.ts';
import { listDrafts } from '../studio/index.ts';
import { estimateBrief, currentBrief, type BriefBody } from './brief.ts';
import { getCampaign, type Campaign } from './campaigns.ts';
import { latestRun } from './draft.ts';
import { getStrategy } from './strategy.ts';
import { currentActor } from '../../auth/context.ts';

const nprMoney = (npr: string): string => Number(npr).toFixed(2);

/** What the campaign's brief drafts cost this far: all of it, and the part that was spent on calls that failed. */
export async function campaignSpend(tx: Tx, brandId: string, campaignId: string): Promise<{ actualNpr: string; failedNpr: string; calls: number; failedCalls: number }> {
  const { rows } = await tx.execute<{ actual: string; failed: string; calls: number; failed_calls: number }>(sql`
    select coalesce(sum(ce.cost_npr), 0)::numeric(14,2)::text as actual,
           coalesce(sum(ce.cost_npr) filter (where not ce.ok), 0)::numeric(14,2)::text as failed,
           count(*)::int as calls, (count(*) filter (where not ce.ok))::int as failed_calls
    from cost_events ce join plan_runs pr on pr.id::text = ce.run_id
    where ce.brand_id = ${brandId} and pr.brand_id = ${brandId} and pr.kind = 'brief' and pr.target_id = ${campaignId}`);
  const r = rows[0]!;
  return { actualNpr: r.actual, failedNpr: r.failed, calls: r.calls, failedCalls: r.failed_calls };
}

/**
 * Refuses a paid task for a campaign that is paused or whose cap it would break. The refusal is remembered (so the
 * campaign screen can say so) in a transaction of its own, because the caller's is rolled back by the error.
 */
export async function assertCanSpend(brandId: string, campaignId: string, estimate: Money): Promise<void> {
  const blocked = await withBrand(brandId, async (tx) => {
    const c = await getCampaign(tx, brandId, campaignId);
    if (c.status === 'paused') return 'The campaign is paused. Resume it before a task can run';
    if (c.budgetNpr === null) return null;
    const { actualNpr } = await campaignSpend(tx, brandId, campaignId);
    const would = Number(actualNpr) + Number(estimate.npr);
    if (would <= Number(c.budgetNpr)) return null;
    return `This task would take the campaign over its NPR ${nprMoney(c.budgetNpr)} cap (spent ${nprMoney(actualNpr)}, this task up to ${estimate.npr}). It did not run. Raise the campaign budget to continue`;
  });
  if (!blocked) return;
  if (!blocked.startsWith('The campaign is paused'))
    await withBrand(brandId, async (tx) => {
      await tx.update(campaigns).set({ capBlockedAt: new Date(), capBlockedNpr: estimate.npr }).where(and(eq(campaigns.id, campaignId), eq(campaigns.brandId, brandId)));
      await audit(tx, { brandId, actor: currentActor(), action: 'plan.campaign.cap_blocked', objectType: 'campaign', objectId: campaignId, result: 'denied', reason: 'budget cap' });
    });
  throw new BudgetError(blocked);
}

export type StageState = 'done' | 'running' | 'waiting' | 'blocked' | 'not_started';
type Stage = { key: string; label: string; state: StageState; detail: string | null };
type Severity = 'danger' | 'warn' | 'info';

const WIDE = { from: new Date('2000-01-01T00:00:00Z'), to: new Date('2200-01-01T00:00:00Z') };
const SOON_MS = 14 * 24 * 3600 * 1000;

const factLabel = (f: ApprovedFact) => `${f.subjectName ?? f.section} · ${f.field}`;

export async function workspace(tx: Tx, brandId: string, campaignId: string, facts: ApprovedFact[], now = new Date()) {
  const campaign: Campaign = await getCampaign(tx, brandId, campaignId);
  const strategy = await getStrategy(tx, brandId);
  const { approved, draft } = await currentBrief(tx, brandId, campaignId);
  const briefRun = await latestRun(tx, brandId, 'brief', campaignId);

  const items = await tx.select({ i: planItems }).from(planItems)
    .innerJoin(weekPlans, eq(weekPlans.id, planItems.weekPlanId))
    .where(and(eq(planItems.brandId, brandId), eq(planItems.campaignId, campaignId), ne(weekPlans.status, 'replaced')))
    .orderBy(planItems.day, planItems.position).then((r) => r.map((x) => x.i));
  const itemIds = new Set(items.map((i) => i.id));
  const drafts = itemIds.size ? (await listDrafts(tx, brandId, facts)).filter((d) => !!d.planItemId && itemIds.has(d.planItemId)) : [];
  const draftOf = new Map(drafts.map((d) => [d.planItemId!, d]));

  // Approval and publishing, per draft.
  const approvedIds = new Set<string>();
  for (const d of drafts) if (d.status === 'ready' && (await validApproval(tx, brandId, d.id, facts))) approvedIds.add(d.id);
  const draftIds = new Set(drafts.map((d) => d.id));
  const published = new Map((await listPublished(tx, brandId, WIDE)).filter((p) => draftIds.has(p.draftId)).map((p) => [p.draftId, p]));

  const ready = drafts.filter((d) => d.status === 'ready');
  const blocking = drafts.filter((d) => d.blockingCount > 0);
  const waiting = ready.filter((d) => !approvedIds.has(d.id));

  const stage = (key: string, label: string, state: StageState, detail: string | null = null): Stage => ({ key, label, state, detail });
  const stages: Stage[] = [
    campaign.opportunityId ? stage('research', 'Research', 'done', 'Started from an accepted opportunity') : stage('research', 'Research', 'not_started', 'Not started from an opportunity'),
    briefRun && (briefRun.state === 'running' || briefRun.state === 'awaiting_approval') ? stage('brief', 'Brief', 'running', 'Drafting')
      : approved && !draft ? stage('brief', 'Brief', 'done', `Approved version ${approved.version}`)
      : draft ? stage('brief', 'Brief', 'waiting', `Draft version ${draft.version} needs approval`)
      : stage('brief', 'Brief', 'not_started'),
    items.length ? stage('matrix', 'Content plan', 'done', `${items.length} planned ${items.length === 1 ? 'post' : 'posts'}`) : stage('matrix', 'Content plan', 'not_started', 'No post is planned for this campaign'),
    !items.length ? stage('variants', 'Drafts', 'not_started')
      : stage('variants', 'Drafts', drafts.length === items.length && ready.length === items.length ? 'done' : drafts.length ? 'waiting' : 'not_started', `${ready.length} of ${items.length} ready`),
    blocking.length ? stage('qa', 'Checks', 'blocked', `${blocking.length} ${blocking.length === 1 ? 'draft has' : 'drafts have'} a blocking check`)
      : drafts.length ? stage('qa', 'Checks', 'done', 'No blocking check') : stage('qa', 'Checks', 'not_started'),
    !ready.length ? stage('approval', 'Approval', 'not_started')
      : waiting.length ? stage('approval', 'Approval', 'waiting', `${waiting.length} waiting`) : stage('approval', 'Approval', 'done', `${approvedIds.size} approved`),
    !items.length || !published.size ? stage('publish', 'Publish', 'not_started')
      : stage('publish', 'Publish', published.size === items.length ? 'done' : 'running', `${published.size} of ${items.length} published`),
    stage('measure', 'Measure', 'not_started', 'Results are not built yet'),
  ];

  // Cost: estimate of the next task, actual, failed runs, the cap.
  const spend = await campaignSpend(tx, brandId, campaignId);
  let estimate: Money | null = null;
  if (facts.length) {
    try { estimate = await estimateBrief(brandId, campaignId, facts); } catch { estimate = null; }
  }
  const cap = campaign.budgetNpr;
  const used = cap && Number(cap) > 0 ? Math.min(100, Math.round((Number(spend.actualNpr) / Number(cap)) * 100)) : null;
  const overBudget = !!campaign.capBlockedAt || (cap !== null && Number(spend.actualNpr) >= Number(cap) && Number(cap) > 0);

  // Risks and claims, each from a record that exists.
  const risks: { severity: Severity; text: string; source: string }[] = [];
  for (const c of strategy?.prohibitedClaims ?? []) risks.push({ severity: 'danger', text: `Never claim: ${c}`, source: 'Strategy, prohibited claims' });
  for (const s of ((draft ?? approved)?.body as BriefBody | undefined)?.risk ?? []) risks.push({ severity: 'warn', text: s.text, source: 'Brief, risk' });
  for (const d of blocking) risks.push({ severity: 'danger', text: `${d.blockingCount} blocking ${d.blockingCount === 1 ? 'check' : 'checks'} on the ${d.channel} post for ${d.day}`, source: 'Studio checks' });
  const cited = new Set<string>(drafts.flatMap((d) => d.factIds));
  for (const f of facts) if (cited.has(f.id) && f.expiresAt && new Date(f.expiresAt).getTime() - now.getTime() < SOON_MS)
    risks.push({ severity: 'warn', text: `${factLabel(f)} expires ${f.expiresAt!.slice(0, 10)}`, source: 'Brand facts' });
  const left = ((draft?.leftOut ?? []) as unknown[]).length;
  if (left) risks.push({ severity: 'info', text: `${left} brief ${left === 1 ? 'statement was' : 'statements were'} left out for want of an approved fact`, source: 'Brief' });

  // Primary KPI: the campaign's own, else the strategy's primary row.
  const primary = strategy?.kpis.find((k) => k.role === 'primary') ?? null;

  const segments = campaign.segmentId ? await listSubjects(tx, brandId, 'segment') : [];
  const segment = segments.find((s) => s.id === campaign.segmentId) ?? null;
  const segmentFacts = segment ? facts.filter((f) => f.subjectId === segment.id) : [];

  const assetIds = new Set(drafts.flatMap((d) => d.assetIds));
  const library = assetIds.size ? (await listAssets(tx, brandId, { archived: 'all' })).filter((a) => assetIds.has(a.id)) : [];

  return {
    campaign, strategy: strategy && { status: strategy.status, version: strategy.version },
    kpi: {
      name: campaign.primaryKpi ?? primary?.name ?? null, target: campaign.kpiTarget ?? primary?.target ?? null, baseline: campaign.kpiBaseline ?? primary?.baseline ?? null,
      fromStrategy: !campaign.primaryKpi && !!primary,
    },
    stages,
    cost: {
      estimate, actual: nprMoney(spend.actualNpr), failed: nprMoney(spend.failedNpr), failedCalls: spend.failedCalls, calls: spend.calls,
      cap: cap === null ? null : nprMoney(cap), usedPercent: used, overBudget, blockedAt: campaign.capBlockedAt, blockedEstimate: campaign.capBlockedNpr,
    },
    pause: { paused: campaign.status === 'paused', pausedAt: campaign.pausedAt, pausedBy: campaign.pausedBy },
    risks,
    timeline: items.map((i) => {
      const d = draftOf.get(i.id) ?? null;
      const p = d ? published.get(d.id) ?? null : null;
      return {
        itemId: i.id, day: i.day, channel: i.channel, format: i.format, idea: i.idea, draftId: d?.id ?? null,
        draft: (d ? d.status : 'none') as 'none' | 'draft' | 'ready',
        approval: (d && approvedIds.has(d.id) ? 'approved' : d?.status === 'ready' ? 'waiting' : 'none') as 'none' | 'waiting' | 'approved',
        publishedAt: p?.publishedAt ?? null, publishedUrl: p?.externalUrl ?? null,
      };
    }),
    audience: { segment: segment && { id: segment.id, name: segment.name }, facts: segmentFacts },
    assets: drafts.flatMap((d) => d.assetIds.filter((a) => library.some((l) => l.id === a)).map((a) => ({ assetId: a, name: library.find((l) => l.id === a)!.name ?? null, draftId: d.id, channel: d.channel, day: d.day }))),
    approvals: ready.map((d) => ({ draftId: d.id, channel: d.channel, day: d.day, state: (approvedIds.has(d.id) ? 'approved' : 'waiting') as 'approved' | 'waiting' })),
  };
}
