// Home: reads every module's summary through its index.ts and ranks what needs the owner. It owns no table.
import type { z } from '@hono/zod-openapi';
import { modules, type Home } from '../../contracts/home.ts';
import { withBrand, type Tx } from '../../db/tenant.ts';
import { queue } from '../approve/index.ts';
import { getBrand } from '../brands/index.ts';
import { todayIn } from '../plan/index.ts';
import { listAudit } from '../audit/index.ts';
import { brandCosts } from '../costs/index.ts';
import { leadsSummary } from '../crm/index.ts';
import { liveReads, summary as publishSummary } from '../publish/index.ts';
import { getDraft, listDrafts, previousVersion, sendBack } from '../studio/index.ts';
import * as collect from './collect.ts';
import { rank } from './rank.ts';

export { routes } from './routes.ts';
export { rank, type Item } from './rank.ts';

export type Readers = { studio: Parameters<typeof queue>[3]; publish: Parameters<typeof publishSummary>[2] };
/** Where Home gets Studio's drafts and the Approve gate from. Tests swap them for fakes, as with fetchGuard. */
export const readers: Readers = {
  studio: { getDraft, listDrafts, previousVersion, sendBack },
  publish: liveReads,
};

type HomeView = z.infer<typeof Home>;
const COLLECT: Record<(typeof modules)[number], (tx: Tx, c: collect.Ctx) => Promise<collect.Collected>> = {
  publish: collect.publish, approve: collect.approve, studio: collect.studio, plan: collect.plan, research: collect.research, brand: collect.brand,
};
const PATH = { publish: 'publish', approve: 'approve', studio: 'studio', plan: 'plan', research: 'research', brand: 'brand' } as const;
const PREFIX = { brand: 'brand_', research: 'research_', plan: 'plan_', studio: 'studio_' } as const;

const scaled = (d: string, places: number) => {
  const [w, f = ''] = d.split('.');
  return BigInt(w! + f.padEnd(places, '0').slice(0, places));
};
const fixed = (v: bigint, places: number) => {
  const s = v.toString().padStart(places + 1, '0');
  return `${s.slice(0, -places)}.${s.slice(-places)}`;
};

type Cost = Awaited<ReturnType<typeof brandCosts>>;

function spendKpi(c: Cost, now: Date): HomeView['kpis']['spend'] {
  const cap = scaled(c.cap.npr, 2);
  const spent = scaled(c.total.npr, 2);
  return {
    month: c.month, spent: c.total, cap: c.cap, percent: cap > 0n ? Number((spent * 100n + cap / 2n) / cap) : 0,
    day: now.getUTCDate(), daysInMonth: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate(),
  };
}

const VERB: Record<string, string> = { ok: '', denied: ' (refused)', failed: ' (failed)' };
/** "fact.reverify" on a fact reads "Fact reverify". Plain words from the stored action, for a feed. */
function summaryOf(e: { action: string; objectType: string; result: string }): string {
  const [what, ...rest] = e.action.split('.');
  const words = [what, ...rest].join(' ').replace(/[_-]/g, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}${VERB[e.result] ?? ''}`;
}

function costs(c: Cost): HomeView['costs'] {
  const sum = (prefix: string) => {
    const rows = c.runs.filter((r) => r.runType.startsWith(prefix));
    return { usd: fixed(rows.reduce((t, r) => t + scaled(r.cost.usd, 4), 0n), 4), npr: fixed(rows.reduce((t, r) => t + scaled(r.cost.npr, 2), 0n), 2) };
  };
  return { month: c.month, total: c.total, byModule: (Object.keys(PREFIX) as (keyof typeof PREFIX)[]).map((module) => ({ module, cost: sum(PREFIX[module]) })) };
}

/** Throws NotFoundError (404) for a brand outside the tenant. A module that fails is named in `partial` and its items are left out. */
export async function home(brandId: string, now = new Date()): Promise<HomeView> {
  const brand = await withBrand(brandId, (tx) => getBrand(tx, brandId));
  const ctx: collect.Ctx = { brandId, now, timezone: brand.timezone, today: todayIn(brand.timezone, now), readers };
  // One transaction per module: a failed statement aborts its transaction, and it must not take another module's reads down.
  const answers = await Promise.all(
    modules.map(async (m) => {
      try {
        return await withBrand(brandId, (tx) => COLLECT[m](tx, ctx));
      } catch (e) {
        console.error(`home: ${m} did not answer`, e);
        return null;
      }
    }),
  );
  const got = modules.map((m, i) => [m, answers[i]] as const);
  const upcoming = (got.find(([m]) => m === 'publish')?.[1]?.extra?.upcoming ?? []) as HomeView['upcoming'];
  const paused = (got.find(([m]) => m === 'approve')?.[1]?.extra?.paused ?? null) as HomeView['paused'];
  const extra = (m: (typeof modules)[number]) => got.find(([x]) => x === m)?.[1]?.extra;
  const cost = await withBrand(brandId, (tx) => brandCosts(tx, brandId)).catch((e) => (console.error('home: costs unreadable', e), null));
  const unresolved = (extra('publish')?.unresolved ?? null) as HomeView['unresolved'] | null;
  const approvals = (extra('approve')?.approvals ?? null) as HomeView['kpis']['approvals'];
  const leads = await withBrand(brandId, (tx) => leadsSummary(tx, brandId, now)).catch((e) => (console.error('home: leads unreadable', e), null));
  const audit = await withBrand(brandId, (tx) => listAudit(tx, brandId, 8)).catch((e) => (console.error('home: audit unreadable', e), []));
  return {
    brand: { id: brand.id, name: brand.name, timezone: brand.timezone },
    now: now.toISOString(),
    items: rank(got.flatMap(([, a]) => a?.items ?? []), now),
    upcoming: upcoming.slice(0, 3),
    partial: got.filter(([, a]) => !a).map(([m]) => m),
    paused,
    modules: got.map(([module, a]) => ({ module, status: a?.status ?? null, href: `/app/b/${brandId}/${PATH[module]}` })),
    kpis: { approvals, leads, spend: cost ? spendKpi(cost, now) : null, unresolved: got.find(([m]) => m === 'publish')?.[1] ? (unresolved ?? []).length : null },
    readiness: (extra('brand')?.readiness ?? null) as HomeView['readiness'],
    unresolved: unresolved ?? [],
    activity: audit.map((e) => ({ id: e.id, at: e.createdAt.toISOString(), actor: e.actor, summary: summaryOf(e), result: e.result as 'ok' | 'denied' | 'failed', href: `/app/b/${brandId}/audit` })),
    costs: cost ? costs(cost) : null,
  };
}
