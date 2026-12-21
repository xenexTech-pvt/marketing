import { useQuery } from '@tanstack/react-query';
import { useAct as useBrandAct } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { groupNpr } from '@/lib/money';

export type Overview = Schemas['PaidOverview'];
export type Detail = Schemas['AdCampaign'];
export type Summary = Schemas['AdCampaignSummary'];
export type Totals = Schemas['AdTotals'];
export type Limits = Schemas['PaidLimits'];

const root = (b: string) => ['paid', b] as const;
export const useAct = <V = void, R = unknown>(b: string, fn: (v: V) => Promise<R>) => useBrandAct(root(b), fn);

export const usePaid = (brandId: string) =>
  useQuery({ queryKey: [...root(brandId), 'overview'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/paid', { params: { path: { brandId } } })) });

export const useCampaign = (brandId: string, id: string) =>
  useQuery({
    queryKey: [...root(brandId), 'campaign', id],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/paid/campaigns/{id}', { params: { path: { brandId, id } } })),
  });

/** Whole NPR as running text. */
export const npr = (n: number | null | undefined): string => (n == null ? '–' : `NPR ${groupNpr(String(n))}`);
export const num = (n: number | null | undefined): string => (n == null ? '–' : n.toLocaleString('en'));
export const OBJECTIVES = [['leads', 'Leads'], ['sales', 'Sales'], ['traffic', 'Traffic'], ['awareness', 'Awareness']] as const;
export const objectiveName = (o: string) => OBJECTIVES.find(([k]) => k === o)?.[1] ?? o;
