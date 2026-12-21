import { useQuery } from '@tanstack/react-query';
import { useAct as useBrandAct } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Overview = Schemas['ResultOverview'];
export type Post = Schemas['ResultPost'];
export type Rollup = Schemas['ResultRollup'];
export type Rate = Schemas['ResultRate'];
export type Learning = Schemas['Learning'];

export const METRICS = [
  ['reach', 'Reach'], ['impressions', 'Impressions'], ['engagement', 'Engagement'], ['clicks', 'Clicks'], ['saves', 'Saves'], ['shares', 'Shares'], ['comments', 'Comments'],
] as const;
export type MetricKey = (typeof METRICS)[number][0];

const root = (b: string) => ['results', b] as const;
export const useAct = <V = void, R = unknown>(b: string, fn: (v: V) => Promise<R>) => useBrandAct(root(b), fn);

export const useResults = (brandId: string, days: number) =>
  useQuery({
    queryKey: [...root(brandId), 'overview', days],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/results', { params: { path: { brandId }, query: { days } } })),
  });

export const useLearnings = (brandId: string) =>
  useQuery({
    queryKey: [...root(brandId), 'learnings'],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/results/learnings', { params: { path: { brandId } } })),
  });

/** A count as the owner reads it; a number the source did not report is a dash, never a zero. */
export const count = (n: number | null | undefined): string => (n == null ? '–' : n.toLocaleString('en'));
export const percent = (r: Rate): string => (r.value == null ? '–' : `${(r.value * 100).toFixed(1)}%`);
export const metricName = (k: string): string => METRICS.find(([m]) => m === k)?.[1] ?? k;
