import { sql } from 'drizzle-orm';
import { modelEntry } from '../../ai/registry.ts';
import { config } from '../../config.ts';
import type { Money } from '../../contracts/common.ts';
import { costEvents } from '../../db/schema/core.ts';
import type { Tx } from '../../db/tenant.ts';
import { monthlyCapNpr } from '../controls/index.ts';

// Money math in BigInt fixed point: a decimal string becomes an integer scaled by 10^scale.
function units(decimal: string, scale: number): bigint {
  const [whole, frac = ''] = decimal.split('.');
  return BigInt(whole! + frac.padEnd(scale, '0').slice(0, scale));
}

/** Rounds a value held at `scale` to `places` decimals, half up, and formats it. */
function format(v: bigint, scale: number, places: number): string {
  const div = 10n ** BigInt(scale - places);
  const r = (v + div / 2n) / div;
  const s = r.toString().padStart(places + 1, '0');
  return places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s;
}

function price(model: string, inputTokens: number, outputTokens: number) {
  const m = modelEntry(model);
  // rate is USD per 1e6 tokens, so tokens * rate * 1e6 is the cost in USD scaled by 1e12.
  const usd12 = BigInt(inputTokens) * units(m.inUsdPerM, 6) + BigInt(outputTokens) * units(m.outUsdPerM, 6);
  const npr14 = usd12 * units(config.USD_NPR, 2);
  return { m, usd12, npr14 };
}

/** The most a call can cost: its input tokens plus its output cap, at the model's list price. */
export function estimateCost(model: string, inputTokens: number, maxOutputTokens: number): Money {
  const { usd12, npr14 } = price(model, inputTokens, maxOutputTokens);
  return { usd: format(usd12, 12, 4), npr: format(npr14, 14, 2) };
}

/** What the tenant may still spend this calendar month (UTC), across all its brands. Never below zero. */
export async function remainingMonthlyCap(tx: Tx): Promise<Money> {
  const cap = (await monthlyCapNpr(tx)).npr;
  const { rows } = await tx.execute<{ npr: string }>(
    sql`select greatest(0, ${cap}::numeric - tenant_month_cost_npr())::numeric(14,2)::text as npr`,
  );
  return nprMoney(rows[0]!.npr);
}

/** An NPR amount with its USD value at USD_NPR, rounded half up to 4 decimals. */
function nprMoney(npr: string): Money {
  const rate = units(config.USD_NPR, 2);
  const usd = (2n * units(npr, 2) * 10n ** 4n + rate) / (2n * rate);
  return { npr: format(units(npr, 2), 2, 2), usd: format(usd, 4, 4) };
}

type CostRecord = {
  /** Set to rewrite the row written earlier with this id (ai.extract reserves, then settles). */
  id?: string;
  brandId: string;
  runType: string;
  runId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  ok: boolean;
};

/** Writes one cost_events row with its rate snapshot. Used by ai.extract and search, not by modules. */
export async function recordCost(tx: Tx, c: CostRecord): Promise<Money> {
  const { m, usd12, npr14 } = price(c.model, c.inputTokens, c.outputTokens);
  const row = {
    brandId: c.brandId,
    runType: c.runType,
    runId: c.runId,
    provider: m.provider,
    model: m.modelId,
    inputTokens: c.inputTokens,
    outputTokens: c.outputTokens,
    ok: c.ok,
    rateInUsd: m.inUsdPerM,
    rateOutUsd: m.outUsdPerM,
    usdNpr: config.USD_NPR,
    costUsd: format(usd12, 12, 6),
    costNpr: format(npr14, 14, 2),
  };
  await tx.insert(costEvents).values({ id: c.id, ...row }).onConflictDoUpdate({ target: costEvents.id, set: row });
  return { usd: format(usd12, 12, 4), npr: format(npr14, 14, 2) };
}

/** This month's (UTC) AI spend of one brand: the total, the tenant's cap and what is left, the failed calls' cost, one row per model, per day and per run. */
export async function brandCosts(tx: Tx, brandId: string) {
  const { rows } = await tx.execute<{
    run_type: string; run_id: string; calls: number; failed: number; input: number; output: number;
    usd: string; npr: string; last_at: Date;
  }>(sql`
    select run_type, run_id, count(*)::int as calls, (count(*) filter (where not ok))::int as failed,
      sum(input_tokens)::int as input, sum(output_tokens)::int as output,
      round(sum(cost_usd), 4)::text as usd, sum(cost_npr)::text as npr, max(created_at) as last_at
    from cost_events
    where brand_id = ${brandId} and created_at >= date_trunc('month', now(), 'UTC')
    group by run_type, run_id
    order by max(created_at) desc`);
  const sum = (key: 'usd' | 'npr', scale: number, places: number) =>
    format(rows.reduce((t, r) => t + units(r[key], scale), 0n), scale, places);
  const { rows: modelRows } = await tx.execute<{
    provider: string; model: string; calls: number; failed: number; input: number; output: number;
    usd: string; npr: string;
  }>(sql`
    select provider, model, count(*)::int as calls, (count(*) filter (where not ok))::int as failed,
      sum(input_tokens)::int as input, sum(output_tokens)::int as output,
      round(sum(cost_usd), 4)::text as usd, sum(cost_npr)::text as npr
    from cost_events
    where brand_id = ${brandId} and created_at >= date_trunc('month', now(), 'UTC')
    group by provider, model
    order by sum(cost_npr) desc, model`);
  const { rows: dayRows } = await tx.execute<{ day: string; calls: number; usd: string; npr: string }>(sql`
    select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*)::int as calls,
      round(sum(cost_usd), 4)::text as usd, sum(cost_npr)::text as npr
    from cost_events
    where brand_id = ${brandId} and created_at >= date_trunc('month', now(), 'UTC')
    group by 1
    order by 1`);
  const { rows: failedRows } = await tx.execute<{ usd: string; npr: string }>(sql`
    select coalesce(round(sum(cost_usd), 4), 0)::text as usd, coalesce(sum(cost_npr), 0)::text as npr
    from cost_events
    where brand_id = ${brandId} and not ok and created_at >= date_trunc('month', now(), 'UTC')`);
  return {
    month: new Date().toISOString().slice(0, 7),
    total: { usd: sum('usd', 4, 4), npr: sum('npr', 2, 2) },
    cap: nprMoney((await monthlyCapNpr(tx)).npr),
    remaining: await remainingMonthlyCap(tx),
    failed: { usd: format(units(failedRows[0]!.usd, 4), 4, 4), npr: format(units(failedRows[0]!.npr, 2), 2, 2) },
    models: modelRows.map((r) => ({
      provider: r.provider, model: r.model, calls: r.calls, failedCalls: r.failed,
      inputTokens: r.input, outputTokens: r.output, cost: { usd: r.usd, npr: r.npr },
    })),
    daily: dayRows.map((r) => ({ date: r.day, calls: r.calls, cost: { usd: r.usd, npr: r.npr } })),
    runs: rows.map((r) => ({
      runType: r.run_type, runId: r.run_id, calls: r.calls, failedCalls: r.failed,
      inputTokens: r.input, outputTokens: r.output, cost: { usd: r.usd, npr: r.npr },
      lastAt: new Date(r.last_at).toISOString(),
    })),
  };
}

/** What each run id cost the brand, in NPR with 2 decimals (a run id with no recorded cost is absent). All time, failed calls included. */
export async function costsByRun(tx: Tx, brandId: string, runIds: string[]): Promise<Map<string, string>> {
  if (!runIds.length) return new Map();
  const { rows } = await tx.execute<{ run_id: string; npr: string }>(sql`
    select run_id, sum(cost_npr)::text as npr from cost_events
    where brand_id = ${brandId} and run_id in (${sql.join(runIds.map((r) => sql`${r}`), sql`, `)})
    group by run_id`);
  return new Map(rows.map((r) => [r.run_id, r.npr]));
}

/** The brand's recorded spend between two times, in NPR with 2 decimals, and the number of calls. */
export async function costBetween(tx: Tx, brandId: string, from: Date, to: Date): Promise<{ npr: string; calls: number }> {
  const { rows } = await tx.execute<{ npr: string; calls: number }>(sql`
    select coalesce(sum(cost_npr), 0)::numeric(14,2)::text as npr, count(*)::int as calls from cost_events
    where brand_id = ${brandId} and created_at >= ${from.toISOString()} and created_at < ${to.toISOString()}`);
  return rows[0]!;
}
