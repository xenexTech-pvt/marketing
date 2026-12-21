// A/B records. An experiment names a hypothesis, two drafts as variants and one metric; its result is computed from the
// Results numbers of the posts those drafts became, and stored nowhere. The significance note says plainly when it
// cannot say anything: too few people reached, a count instead of a rate, or posts with no numbers.
import { desc, eq, sql } from 'drizzle-orm';
import { currentActor } from '../../auth/context.ts';
import { experiments } from '../../db/schema/results.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { cleanCut, stripInvisible } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { getDraft, listDrafts } from '../studio/index.ts';
import { type MetricKey } from './metrics.ts';
import { postsWithMetrics, type Post } from './overview.ts';

export type Experiment = typeof experiments.$inferSelect;
type Metric = Experiment['metric'];

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const MIN_BASE = 100; // people (reach or impressions) a variant needs before a rate says anything
const RATES: Partial<Record<Metric, [MetricKey, MetricKey]>> = { engagement_rate: ['engagement', 'reach'], ctr: ['clicks', 'impressions'] };

/** The standard normal's upper-tail area, by the Abramowitz and Stegun polynomial (error under 1e-7). */
function upperTail(z: number): number {
  const t = 1 / (1 + 0.2316419 * z);
  const d = 0.3989422804 * Math.exp((-z * z) / 2);
  return d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
}

/** Two-sided p-value of a two-proportion z-test; null when it cannot be computed. */
export function twoProportionP(x1: number, n1: number, x2: number, n2: number): number | null {
  if (n1 <= 0 || n2 <= 0) return null;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return null;
  return Math.min(1, 2 * upperTail(Math.abs(x1 / n1 - x2 / n2) / se));
}

type Variant = { draftId: string; label: string | null; posts: number; withNumbers: number; value: number | null; numerator: number | null; denominator: number | null };

function variant(draftId: string, label: string | null, posts: Post[], metric: Metric): Variant {
  const mine = posts.filter((p) => p.draftId === draftId);
  const base = { draftId, label, posts: mine.length, withNumbers: mine.filter((p) => p.metrics).length };
  const rate = RATES[metric];
  if (rate) {
    const both = mine.filter((p) => p.metrics && p.metrics[rate[0]] != null && p.metrics[rate[1]] != null);
    const numerator = both.reduce((s, p) => s + p.metrics![rate[0]]!, 0);
    const denominator = both.reduce((s, p) => s + p.metrics![rate[1]]!, 0);
    return { ...base, value: denominator > 0 ? numerator / denominator : null, numerator: both.length ? numerator : null, denominator: both.length ? denominator : null };
  }
  const k = metric as MetricKey;
  const reported = mine.filter((p) => p.metrics?.[k] != null);
  const total = reported.length ? reported.reduce((s, p) => s + p.metrics![k]!, 0) : null;
  return { ...base, value: total, numerator: null, denominator: null };
}

export function judge(metric: Metric, a: Variant, b: Variant) {
  const noData = (note: string) => ({ state: 'no_data' as const, leader: null, pValue: null, note });
  if (a.withNumbers === 0 || b.withNumbers === 0 || a.value == null || b.value == null) {
    const missing = [a.withNumbers === 0 ? 'A' : null, b.withNumbers === 0 ? 'B' : null].filter(Boolean);
    return noData(missing.length ? `No numbers yet for variant ${missing.join(' or ')}: publish it and fetch or type its numbers on Results.` : 'The posts did not report this metric, so there is nothing to compare.');
  }
  const rate = RATES[metric];
  if (!rate) {
    return {
      state: 'not_tested' as const, leader: a.value === b.value ? null : a.value > b.value ? ('A' as const) : ('B' as const), pValue: null,
      note: 'These are sums of single posts, and a post that reached more people gets more of everything, so no significance is claimed. Choose engagement rate or CTR to get a test.',
    };
  }
  const n1 = a.denominator ?? 0, n2 = b.denominator ?? 0;
  if (n1 < MIN_BASE || n2 < MIN_BASE) {
    const what = metric === 'ctr' ? 'impressions' : 'people reached';
    return { state: 'not_enough_data' as const, leader: null, pValue: null, note: `Not enough yet: each variant needs at least ${MIN_BASE} ${what} before a difference means anything (A has ${n1}, B has ${n2}).` };
  }
  const p = twoProportionP(a.numerator ?? 0, n1, b.numerator ?? 0, n2);
  if (p == null) return { state: 'no_clear_difference' as const, leader: null, pValue: null, note: 'The two variants are identical, so there is no difference to find.' };
  const leader = a.value === b.value ? null : a.value > b.value ? ('A' as const) : ('B' as const);
  const pText = p < 0.001 ? 'under 0.1%' : `${(p * 100).toFixed(1)}%`;
  return p < 0.05 && leader
    ? { state: 'likely_difference' as const, leader, pValue: p, note: `Variant ${leader} is ahead and the gap is unlikely to be chance (a gap this big would turn up by chance about ${pText} of the time). It is a guide, not proof: the same people may have seen both posts.` }
    : { state: 'no_clear_difference' as const, leader: null, pValue: p, note: `No clear winner: a gap this big would turn up by chance about ${pText} of the time. More posts or more reach would tell more.` };
}

async function label(tx: Tx, brandId: string, draftId: string): Promise<string | null> {
  try {
    return (await getDraft(tx, brandId, draftId, [])).planItem?.idea || null;
  } catch {
    return null;
  }
}

export async function view(tx: Tx, brandId: string, e: Experiment, now = new Date()) {
  const from = e.startsOn ? new Date(`${e.startsOn}T00:00:00Z`) : new Date(0);
  const to = e.endsOn ? new Date(new Date(`${e.endsOn}T00:00:00Z`).getTime() + DAY) : new Date(now.getTime() + 1000);
  const posts = e.status === 'draft' ? [] : await postsWithMetrics(tx, brandId, { from, to });
  const a = variant(e.variantA, await label(tx, brandId, e.variantA), posts, e.metric);
  const b = variant(e.variantB, await label(tx, brandId, e.variantB), posts, e.metric);
  const result = e.status === 'draft'
    ? { state: 'no_data' as const, leader: null, pValue: null, note: 'Not started. Start it, publish both variants, and the numbers of the posts made from now on are compared.' }
    : judge(e.metric, a, b);
  return { id: e.id, number: e.number, code: `EXP-${String(e.number).padStart(3, '0')}`, hypothesis: e.hypothesis, metric: e.metric, status: e.status, startsOn: e.startsOn, endsOn: e.endsOn, conclusion: e.conclusion, createdAt: e.createdAt.toISOString(), a, b, result };
}

export async function listExperiments(tx: Tx, brandId: string, now = new Date()) {
  const rows = await tx.select().from(experiments).where(eq(experiments.brandId, brandId)).orderBy(desc(experiments.number));
  return Promise.all(rows.map((e) => view(tx, brandId, e, now)));
}

async function get(tx: Tx, brandId: string, id: string): Promise<Experiment> {
  const [row] = isUuid(id) ? await tx.select().from(experiments).where(sql`${experiments.id} = ${id} and ${experiments.brandId} = ${brandId}`) : [];
  if (!row) throw new NotFoundError('experiment', id);
  return row;
}

export async function createExperiment(tx: Tx, brandId: string, i: { hypothesis: string; metric: Metric; variantA: string; variantB: string }, now = new Date()) {
  const hypothesis = cleanCut(stripInvisible(i.hypothesis), 400);
  if (!hypothesis) throw new ValidationError('State the hypothesis');
  if (i.variantA === i.variantB) throw new ValidationError('The two variants must be different drafts');
  for (const d of [i.variantA, i.variantB]) await getDraft(tx, brandId, d, []); // NotFoundError for another brand's draft
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`experiments:${brandId}`}, 0))`);
  const [{ n }] = (await tx.execute<{ n: number }>(sql`select coalesce(max(number), 0)::int + 1 as n from experiments where brand_id = ${brandId}`)).rows as [{ n: number }];
  const [row] = await tx.insert(experiments).values({ brandId, number: n, hypothesis, metric: i.metric, variantA: i.variantA, variantB: i.variantB }).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'results.experiment.create', objectType: 'experiment', objectId: row!.id, result: 'ok', reason: hypothesis });
  return view(tx, brandId, row!, now);
}

export async function startExperiment(tx: Tx, brandId: string, id: string, now = new Date()) {
  const e = await get(tx, brandId, id);
  if (e.status !== 'draft') throw new ConflictError(`The experiment is ${e.status}`);
  const [row] = await tx.update(experiments).set({ status: 'running', startsOn: ymd(now) }).where(eq(experiments.id, id)).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'results.experiment.start', objectType: 'experiment', objectId: id, result: 'ok' });
  return view(tx, brandId, row!, now);
}

export async function concludeExperiment(tx: Tx, brandId: string, id: string, conclusion: string | undefined, now = new Date()) {
  const e = await get(tx, brandId, id);
  if (e.status !== 'running') throw new ConflictError(`Only a running experiment can be concluded; this one is ${e.status}`);
  const text = conclusion ? cleanCut(stripInvisible(conclusion), 600) : '';
  const [row] = await tx.update(experiments).set({ status: 'concluded', endsOn: ymd(now), conclusion: text || null }).where(eq(experiments.id, id)).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'results.experiment.conclude', objectType: 'experiment', objectId: id, result: 'ok', ...(text ? { reason: text } : {}) });
  return view(tx, brandId, row!, now);
}

/** The drafts that can be a variant: what a person sees to pick one (its first line, its channel and day). */
export async function variantChoices(tx: Tx, brandId: string) {
  const drafts = await listDrafts(tx, brandId, await approvedFacts(tx, brandId));
  return drafts.map((d) => ({
    draftId: d.id, channel: d.channel, day: d.day, status: d.status,
    label: cleanCut(d.content.copies[0]?.sentences.map((s) => s.text).join(' ') ?? '', 80) || `${d.channel} draft`,
  }));
}
