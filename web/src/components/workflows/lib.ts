import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type WorkflowRun = Schemas['WorkflowRun'];
export type WorkflowDetail = Schemas['WorkflowDetail'];

const ACTIVE = new Set(['running', 'awaiting_approval', 'publishing']);

export const useRuns = (brandId: string) =>
  useQuery({
    queryKey: ['workflows', brandId, 'list'],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/runs', { params: { path: { brandId }, query: { limit: 100 } } })),
    // Runs in progress change under the screen: look again while one is active.
    refetchInterval: (q) => (q.state.data?.some((r) => ACTIVE.has(r.state)) ? 5000 : false),
  });

export const useRunDetail = (brandId: string, id: string | null) =>
  useQuery({
    queryKey: ['workflows', brandId, 'detail', id],
    enabled: id !== null,
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/runs/{id}', { params: { path: { brandId, id: id! } } })),
  });

export const runAction = (brandId: string, id: string, verb: 'cancel' | 'retry') =>
  unwrap(api.POST(verb === 'cancel' ? '/api/brands/{brandId}/runs/{id}/cancel' : '/api/brands/{brandId}/runs/{id}/retry', { params: { path: { brandId, id } } }));

/** A run's state as a status the shared badge knows, with the word the owner reads. Publish send states are the job's. */
export function badgeOf(r: Pick<WorkflowRun, 'kind' | 'state'>): { status: string; label?: string } {
  if (r.kind !== 'publish') return { status: r.state };
  switch (r.state) {
    case 'scheduled': return { status: 'waiting', label: 'Scheduled' };
    case 'publishing': return { status: 'running', label: 'Sending' };
    case 'awaiting_manual': return { status: 'waiting', label: 'Waiting for a manual post' };
    case 'published': return { status: 'completed', label: 'Published' };
    case 'unknown': return { status: 'blocked', label: 'Outcome unknown' };
    case 'failed': return { status: 'failed_final' };
    default: return { status: r.state };
  }
}

export const KIND_LABEL: Record<WorkflowRun['kind'], string> = {
  import: 'Brand', plan: 'Plan', studio: 'Studio', research_watch: 'Research', research_discovery: 'Research', publish: 'Publish',
};
