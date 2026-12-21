// S08 Strategy: one record per brand holding the objective and KPI tree, positioning, offer and budget.
// Approval covers all of it. A change to a budget figure sends an approved strategy back to draft, and while it is
// back (because of the budget) nothing that spends AI money starts: see spendBlocker.
import { eq } from 'drizzle-orm';
import { strategies, type KpiNode } from '../../db/schema/plan.ts';
import type { Tx } from '../../db/tenant.ts';
import { BudgetError, ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { brandCosts } from '../costs/index.ts';
import { isDay } from './dates.ts';
import { currentActor } from '../../auth/context.ts';

export type Strategy = typeof strategies.$inferSelect;
export type StrategyInput = {
  goal: string; goalOwner: string; startsOn: string | null; endsOn: string | null; kpis: KpiNode[];
  category: string; promise: string; differentiators: string[]; prohibitedClaims: string[];
  offer: string; offerTerms: string; marginFloorPct: string | null;
  totalBudgetNpr: string | null; paidMediaNpr: string | null; aiCapNpr: string | null;
};

const MAX_KPIS = 40;
const BUDGET_FIELDS = ['totalBudgetNpr', 'paidMediaNpr', 'aiCapNpr'] as const;

export async function getStrategy(tx: Tx, brandId: string): Promise<Strategy | null> {
  const [row] = await tx.select().from(strategies).where(eq(strategies.brandId, brandId));
  return row ?? null;
}

const money = (v: string | null) => (v === null ? null : Number(v).toFixed(2));
const same = (a: string | null, b: string | null) => money(a) === money(b);
const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);

/** Throws a ValidationError for a tree that is not a tree, or numbers that cannot be true together. */
export function checkStrategy(i: StrategyInput): void {
  if (i.startsOn && !isDay(i.startsOn)) throw new ValidationError('startsOn is YYYY-MM-DD');
  if (i.endsOn && !isDay(i.endsOn)) throw new ValidationError('endsOn is YYYY-MM-DD');
  if (i.startsOn && i.endsOn && i.endsOn < i.startsOn) throw new ValidationError('The end date is before the start date');
  if (i.kpis.length > MAX_KPIS) throw new ValidationError(`At most ${MAX_KPIS} rows in the KPI tree`);
  const index = new Map<string, number>();
  i.kpis.forEach((k, n) => {
    if (index.has(k.id)) throw new ValidationError(`KPI id listed twice: ${k.id}`);
    index.set(k.id, n);
  });
  i.kpis.forEach((k, n) => {
    if (k.parentId === null) return;
    const p = index.get(k.parentId);
    // A parent must come earlier in the list: that makes a cycle impossible and gives the tree its order.
    if (p === undefined || p >= n) throw new ValidationError(`"${k.name}" must come after the row it sits under`);
  });
  if (i.kpis.filter((k) => k.role === 'primary').length > 1) throw new ValidationError('Only one row can be the primary KPI');
  if (i.kpis.some((k) => k.role === 'goal' && k.parentId !== null)) throw new ValidationError('A goal is a top row');
  if (i.marginFloorPct !== null && (Number(i.marginFloorPct) < 0 || Number(i.marginFloorPct) > 100)) throw new ValidationError('The margin floor is 0 to 100 percent');
  const total = i.totalBudgetNpr === null ? null : Number(i.totalBudgetNpr);
  if (total !== null && (i.paidMediaNpr !== null ? Number(i.paidMediaNpr) : 0) + (i.aiCapNpr !== null ? Number(i.aiCapNpr) : 0) > total)
    throw new ValidationError('Paid media and the AI cap together are more than the total marketing budget');
  if (total === null && (i.paidMediaNpr !== null || i.aiCapNpr !== null)) throw new ValidationError('Set the total marketing budget first');
}

/**
 * Saves the strategy (every save is a new revision). An approved one stays approved when only words or targets change; a change to the total budget,
 * paid media or the AI cap returns it to draft and records the figures before and after.
 */
export async function saveStrategy(tx: Tx, brandId: string, input: StrategyInput): Promise<Strategy> {
  const i: StrategyInput = {
    ...input, goal: input.goal.trim(), goalOwner: input.goalOwner.trim(), category: input.category.trim(), promise: input.promise.trim(),
    offer: input.offer.trim(), offerTerms: input.offerTerms.trim(), differentiators: clean(input.differentiators), prohibitedClaims: clean(input.prohibitedClaims),
    kpis: input.kpis.map((k) => ({ ...k, name: k.name.trim(), target: k.target.trim(), note: k.note.trim(), baseline: k.baseline?.trim() || null })),
  };
  checkStrategy(i);
  const cur = await getStrategy(tx, brandId);
  const v = { ...i, updatedAt: new Date(), version: (cur?.version ?? 0) + 1 };
  if (!cur) {
    const [row] = await tx.insert(strategies).values({ ...v, brandId }).returning();
    await audit(tx, { brandId, actor: currentActor(), action: 'plan.strategy.save', objectType: 'strategy', objectId: row!.id, result: 'ok' });
    return row!;
  }
  const budgetMoved = BUDGET_FIELDS.some((f) => !same(cur[f], i[f]));
  const back = cur.status === 'approved' && budgetMoved;
  const set = back
    ? { ...v, status: 'draft' as const, budgetChange: { from: money(cur.totalBudgetNpr), to: money(i.totalBudgetNpr) } }
    : v;
  const [row] = await tx.update(strategies).set(set).where(eq(strategies.id, cur.id)).returning();
  await audit(tx, {
    brandId, actor: currentActor(), action: back ? 'plan.strategy.return_to_draft' : 'plan.strategy.save', objectType: 'strategy', objectId: cur.id, result: 'ok',
    ...(back ? { reason: 'budget changed after approval' } : {}),
  });
  return row!;
}

/** Approves the draft the owner is looking at. The version moves with every save, so a second tab cannot approve a stale view. */
export async function approveStrategy(tx: Tx, brandId: string, version: number): Promise<Strategy> {
  const cur = await getStrategy(tx, brandId);
  if (!cur) throw new NotFoundError('strategy', brandId);
  if (cur.version !== version) throw new ConflictError('The strategy changed since you opened it. Reload and review it again');
  if (cur.status === 'approved') throw new ConflictError('The strategy is already approved');
  if (!cur.goal && !cur.kpis.length) throw new ValidationError('Set an objective before approving');
  if (cur.totalBudgetNpr === null) throw new ValidationError('Set the total marketing budget before approving');
  const [row] = await tx.update(strategies)
    .set({ status: 'approved', approvedAt: new Date(), budgetChange: null, updatedAt: new Date() })
    .where(eq(strategies.id, cur.id)).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'plan.strategy.approve', objectType: 'strategy', objectId: cur.id, result: 'ok' });
  return row!;
}

/**
 * Throws a BudgetError before a paid task starts when the strategy says it must not: it went back to draft because the
 * budget changed, or the brand's AI spend this month plus the estimate is over the AI cap. A brand with no strategy is not limited here.
 */
export async function spendBlocker(tx: Tx, brandId: string, estimateNpr: string): Promise<void> {
  const s = await getStrategy(tx, brandId);
  if (!s) return;
  if (s.status === 'draft' && s.budgetChange) throw new BudgetError('The budget changed after approval. Approve the strategy again before tasks that spend can run');
  if (s.aiCapNpr !== null && s.status === 'approved') {
    const spent = Number((await brandCosts(tx, brandId)).total.npr);
    if (spent + Number(estimateNpr) > Number(s.aiCapNpr)) throw new BudgetError(`This would take the brand's AI spend this month over the strategy's AI cap of NPR ${money(s.aiCapNpr)}`);
  }
}
