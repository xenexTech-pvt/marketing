import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Costs = Schemas['Costs'];

export const useCosts = (brandId: string) =>
  useQuery({
    queryKey: ['costs', brandId],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/costs', { params: { path: { brandId } } })),
    refetchInterval: 60_000,
  });

// Money is summed in whole hundredths of a rupee (exact below 2^53), never as a float amount; only a ratio for a bar is a float.
const cents = (npr: string): number => {
  const [w, f = ''] = npr.split('.');
  return Number(w! + f.padEnd(2, '0').slice(0, 2));
};
export const fromCents = (c: number): string => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
export const addNpr = (values: string[]): string => fromCents(values.reduce((t, v) => t + cents(v), 0));
export const maxNpr = (values: string[]): string => fromCents(values.reduce((m, v) => Math.max(m, cents(v)), 0));
export const ratio = (part: string, whole: string): number => (cents(whole) === 0 ? 0 : (cents(part) * 100) / cents(whole));

/** The days of the UTC month ('2026-11') and how many of them have begun at `now`. */
export function monthDays(month: string, now: Date): { days: number; elapsed: number; dates: string[] } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const current = now.getUTCFullYear() === y && now.getUTCMonth() + 1 === m;
  return {
    days,
    elapsed: current ? now.getUTCDate() : days,
    dates: Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  };
}

/** The month's spend if the days to come cost what the days so far did on average. */
export function projectNpr(total: string, elapsed: number, days: number): string {
  return fromCents(Math.round((cents(total) * days) / Math.max(elapsed, 1)));
}

/** Spend by task (the run's kind): the runs of one type added up. */
export function byTask(runs: Costs['runs']) {
  const map = new Map<string, { runType: string; runs: number; calls: number; failedCalls: number; npr: string[] }>();
  for (const r of runs) {
    const t = map.get(r.runType) ?? { runType: r.runType, runs: 0, calls: 0, failedCalls: 0, npr: [] };
    t.runs += 1;
    t.calls += r.calls;
    t.failedCalls += r.failedCalls;
    t.npr.push(r.cost.npr);
    map.set(r.runType, t);
  }
  return [...map.values()].map((t) => ({ ...t, cost: addNpr(t.npr) })).sort((a, b) => cents(b.cost) - cents(a.cost));
}
