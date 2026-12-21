// The read side: what went out, its numbers, and the roll-ups by channel and campaign. A post with no numbers is
// listed as such; a roll-up sums only what was reported and says how many posts it rests on.
import { eq } from 'drizzle-orm';
import { resultMetrics, resultSyncs } from '../../db/schema/results.ts';
import type { Tx } from '../../db/tenant.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { getDraft as studioDraft } from '../studio/index.ts';
import { listCampaigns } from '../plan/index.ts';
import { paidSummary } from '../paid/index.ts';
import { liveReads, listPublished, summary as publishSummary } from '../publish/index.ts';
import { metaConfigured } from './ingest.ts';
import { METRICS, type MetricKey, type Metrics } from './metrics.ts';

export type Rate = { value: number | null; numerator: number; denominator: number };
export type Rollup = {
  key: string; label: string; posts: number; withNumbers: number;
  engagementRate: Rate; ctr: Rate;
} & Record<MetricKey, number | null>;

export type Post = {
  jobId: string; draftId: string; title: string | null; kind: string | null; platform: string; accountName: string | null; externalUrl: string | null;
  publishedAt: string; manual: boolean; campaignId: string | null; campaignName: string | null;
  metrics: Metrics | null; source: 'meta' | 'manual' | null; note: string | null; measuredAt: string | null;
};

const DAY = 86_400_000;

const rate = (rows: Post[], num: MetricKey, den: MetricKey): Rate => {
  const both = rows.filter((r) => r.metrics && r.metrics[num] != null && r.metrics[den] != null);
  const numerator = both.reduce((s, r) => s + r.metrics![num]!, 0);
  const denominator = both.reduce((s, r) => s + r.metrics![den]!, 0);
  return { value: denominator > 0 ? numerator / denominator : null, numerator, denominator };
};

/** Sums of each reported number (null when no post reported it) and the two rates. */
export function rollup(key: string, label: string, rows: Post[]): Rollup {
  const sums = Object.fromEntries(METRICS.map((k) => {
    const reported = rows.filter((r) => r.metrics?.[k] != null);
    return [k, reported.length ? reported.reduce((s, r) => s + r.metrics![k]!, 0) : null];
  })) as Record<MetricKey, number | null>;
  return { key, label, posts: rows.length, withNumbers: rows.filter((r) => r.metrics).length, ...sums, engagementRate: rate(rows, 'engagement', 'reach'), ctr: rate(rows, 'clicks', 'impressions') };
}

const group = (rows: Post[], key: (p: Post) => string, label: (p: Post) => string) =>
  [...Map.groupBy(rows, key)].map(([k, g]) => rollup(k, label(g[0]!), g)).sort((a, b) => b.posts - a.posts || a.label.localeCompare(b.label));

/** The posts published in the range, each with its stored numbers and what it was (its idea, its campaign). */
export async function postsWithMetrics(tx: Tx, brandId: string, range: { from: Date; to: Date }): Promise<Post[]> {
  const published = await listPublished(tx, brandId, range);
  if (!published.length) return [];
  const stored = new Map((await tx.select().from(resultMetrics).where(eq(resultMetrics.brandId, brandId))).map((r) => [r.jobId, r]));
  const campaigns = new Map((await listCampaigns(tx, brandId)).map((c) => [c.id, c.name]));
  const drafts = new Map<string, { idea: string | null; kind: string | null; campaignId: string | null }>();
  for (const p of published) {
    if (drafts.has(p.draftId)) continue;
    try {
      const d = await studioDraft(tx, brandId, p.draftId, []);
      drafts.set(p.draftId, { idea: d.planItem?.idea || null, kind: d.kind, campaignId: d.campaignId });
    } catch {
      drafts.set(p.draftId, { idea: null, kind: null, campaignId: null });
    }
  }
  return published.map((p): Post => {
    const m = stored.get(p.jobId);
    const d = drafts.get(p.draftId)!;
    const campaignId = m?.campaignId ?? d.campaignId;
    return {
      jobId: p.jobId, draftId: p.draftId, title: d.idea, kind: d.kind, platform: p.platform ?? 'unknown', accountName: p.accountName, externalUrl: p.externalUrl,
      publishedAt: p.publishedAt!.toISOString(), manual: p.manual, campaignId, campaignName: campaignId ? campaigns.get(campaignId) ?? null : null,
      metrics: m ? (Object.fromEntries(METRICS.map((k) => [k, m[k]])) as Metrics) : null, source: m?.source ?? null, note: m?.note ?? null, measuredAt: m?.measuredAt.toISOString() ?? null,
    };
  }).reverse();
}

export async function overview(tx: Tx, brandId: string, days: number, now = new Date()) {
  const range = { from: new Date(now.getTime() - days * DAY), to: new Date(now.getTime() + 1000) };
  const posts = await postsWithMetrics(tx, brandId, range);
  const [sync] = await tx.select().from(resultSyncs).where(eq(resultSyncs.brandId, brandId));

  // Publishing reliability: posts that went out and were reconciled, over every publish action that ended (not still waiting).
  const counts = (await publishSummary(tx, brandId, liveReads, await approvedFacts(tx, brandId), now)).counts;
  const published = counts.published;
  const intended = published + counts.failed + counts.unknown + counts.blocked;

  return {
    days, from: range.from.toISOString(), to: range.to.toISOString(), metaConfigured: metaConfigured(),
    sync: sync ? { lastAttemptAt: sync.lastAttemptAt?.toISOString() ?? null, lastSuccessAt: sync.lastSuccessAt?.toISOString() ?? null, lastError: sync.lastError, fetched: sync.fetched, skipped: sync.skipped, failed: sync.failed } : null,
    posts,
    totals: rollup('all', 'All posts', posts),
    byChannel: group(posts, (p) => p.platform, (p) => p.platform),
    byCampaign: group(posts, (p) => p.campaignId ?? '', (p) => p.campaignName ?? 'No campaign'),
    reliability: { published, intended, rate: intended > 0 ? published / intended : null },
    // Ad spend and what it bought in the same range, from Paid; null when no ad numbers exist for it.
    paid: await paidFor(tx, brandId, range),
  };
}

async function paidFor(tx: Tx, brandId: string, range: { from: Date; to: Date }) {
  const p = await paidSummary(tx, brandId, range);
  return p.days === 0 ? null : p;
}
