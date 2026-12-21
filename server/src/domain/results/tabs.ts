// The Competitors and Cost tabs of Results. Both read other modules only through their index.ts.
import type { Tx } from '../../db/tenant.ts';
import { costBetween, costsByRun } from '../costs/index.ts';
import { activityByCompetitor } from '../research/index.ts';
import { runsByDraft } from '../studio/index.ts';
import { DAY, outcomesBetween } from './outcomes.ts';
import { postsWithMetrics } from './overview.ts';

export async function competitorsTab(tx: Tx, brandId: string, days: number, now = new Date()) {
  const from = new Date(now.getTime() - days * DAY);
  const rows = await activityByCompetitor(tx, brandId, from);
  const total = rows.reduce((s, r) => s + r.observations, 0);
  const own = await postsWithMetrics(tx, brandId, { from, to: new Date(now.getTime() + 1000) });
  return {
    days, total, ownPosts: own.length,
    rows: rows.map((r) => ({ ...r, share: total ? r.observations / total : 0 })),
    note: 'Share of the changes the watch saw (prices, offers, products, messages) in the period. It is not a share of the market or of what people say online: Prachaar does not read competitors\' posts or ads.',
  };
}

const cents = (npr: string) => Math.round(Number(npr) * 100);
const npr = (c: number) => (c / 100).toFixed(2);
const per = (c: number, n: number | null) => (n && n > 0 && c > 0 ? npr(Math.round(c / n)) : null);

/**
 * Spend per post and per result. The only spend Prachaar records is its own AI cost: a post's share is the cost of the
 * runs that made its draft (a run shared by several drafts is split equally). A figure is null where there is no spend or
 * nothing to divide by.
 */
export async function costTab(tx: Tx, brandId: string, days: number, now = new Date()) {
  const from = new Date(now.getTime() - days * DAY);
  const to = new Date(now.getTime() + 1000);
  const posts = await postsWithMetrics(tx, brandId, { from, to });
  const window = await costBetween(tx, brandId, from, to);
  const runs = await runsByDraft(tx, brandId, [...new Set(posts.map((p) => p.draftId))]);
  const cost = await costsByRun(tx, brandId, [...new Set([...runs.values()].flat().map((r) => r.runId))]);
  // A draft that went out on two channels: its cost is split between the posts.
  const perDraft = new Map<string, number>();
  for (const p of posts) perDraft.set(p.draftId, (perDraft.get(p.draftId) ?? 0) + 1);
  const rows = posts.map((p) => {
    const mine = runs.get(p.draftId) ?? [];
    const known = mine.filter((r) => cost.has(r.runId));
    const c = known.reduce((s, r) => s + cents(cost.get(r.runId)!) * r.share, 0) / perDraft.get(p.draftId)!;
    return { p, cents: known.length ? Math.round(c) : null };
  });
  const attributed = rows.reduce((s, r) => s + (r.cents ?? 0), 0);
  const costed = rows.filter((r) => r.cents != null);
  const sumOf = (k: 'reach' | 'clicks', only: typeof rows) => {
    const r = only.filter((x) => x.p.metrics?.[k] != null);
    return r.length ? r.reduce((s, x) => s + x.p.metrics![k]!, 0) : null;
  };
  const clicksBase = costed.filter((r) => r.p.metrics?.clicks != null);
  const reachBase = costed.filter((r) => r.p.metrics?.reach != null);
  const leadRows = (await outcomesBetween(tx, brandId, from, now)).filter((o) => o.kind === 'leads');
  const leads = leadRows.length ? leadRows.reduce((s, o) => s + o.value, 0) : null;
  const reachSum = sumOf('reach', reachBase);
  const per1000 = reachSum && reachSum > 0 && reachBase.length ? npr(Math.round((reachBase.reduce((s, r) => s + r.cents!, 0) / reachSum) * 1000)) : null;
  return {
    days, spendNpr: npr(cents(window.npr)), calls: window.calls, attributedNpr: npr(attributed),
    perPostNpr: costed.length && attributed > 0 ? npr(Math.round(attributed / costed.length)) : null,
    perClickNpr: per(clicksBase.reduce((s, r) => s + r.cents!, 0), sumOf('clicks', clicksBase)),
    perThousandReachNpr: per1000,
    perLeadNpr: per(cents(window.npr), leads),
    leads,
    posts: rows.map(({ p, cents: c }) => ({ jobId: p.jobId, title: p.title, platform: p.platform, publishedAt: p.publishedAt, spendNpr: c == null ? null : npr(c), reach: p.metrics?.reach ?? null, clicks: p.metrics?.clicks ?? null })),
    note: 'Only the AI cost Prachaar records is counted (copy, pictures and checks). No ad spend is recorded, so these are not advertising costs. Cost per lead is the period\'s whole AI spend divided by the leads typed on the Funnel tab.',
  };
}
