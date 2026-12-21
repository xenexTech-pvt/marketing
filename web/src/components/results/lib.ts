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

export type Funnel = Schemas['ResultFunnel'];
export type Experiment = Schemas['Experiment'];
export type CostTab = Schemas['ResultCost'];

const byDays = <T,>(name: string, path: '/api/brands/{brandId}/results/funnel' | '/api/brands/{brandId}/results/competitors' | '/api/brands/{brandId}/results/cost') =>
  (brandId: string, days: number) =>
    useQuery({
      queryKey: [...root(brandId), name, days],
      queryFn: () => unwrap(api.GET(path, { params: { path: { brandId }, query: { days } } })) as Promise<T>,
    });
export const useFunnel = byDays<Funnel>('funnel', '/api/brands/{brandId}/results/funnel');
export const useCompetitorShare = byDays<Schemas['ResultCompetitors']>('competitors', '/api/brands/{brandId}/results/competitors');
export const useCost = byDays<CostTab>('cost', '/api/brands/{brandId}/results/cost');

export const useExperiments = (brandId: string) =>
  useQuery({ queryKey: [...root(brandId), 'experiments'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/results/experiments', { params: { path: { brandId } } })) });
export const useVariantChoices = (brandId: string) =>
  useQuery({ queryKey: [...root(brandId), 'variants'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/results/experiments/variants', { params: { path: { brandId } } })) });

/** NPR as the owner reads it; null is a dash. */
export const npr = (v: string | null | undefined): string => (v == null ? '–' : `NPR ${Number(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
