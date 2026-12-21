import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type AuditEvent = Schemas['AuditEvent'];
export type AuditFilter = { actor: string; action: string; result: '' | AuditEvent['result']; from: string; to: string };
export const NO_FILTER: AuditFilter = { actor: '', action: '', result: '', from: '', to: '' };

export const useAudit = (brandId: string, f: AuditFilter, limit: number) =>
  useQuery({
    queryKey: ['audit', brandId, 'list', f, limit],
    queryFn: () =>
      unwrap(
        api.GET('/api/brands/{brandId}/audit', {
          params: {
            path: { brandId },
            query: { limit, actor: f.actor.trim() || undefined, action: f.action.trim() || undefined, result: f.result || undefined, from: f.from || undefined, to: f.to || undefined },
          },
        }),
      ),
  });

export const useChain = (brandId: string) =>
  useQuery({
    queryKey: ['audit', brandId, 'chain'],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/audit/verify', { params: { path: { brandId } } })),
    staleTime: 0,
  });

/** What the policy decided, in words: the result and the reason the server kept. */
export const RESULT = {
  ok: { label: 'Allowed', tone: 'bg-success-bg text-success' },
  denied: { label: 'Denied', tone: 'bg-danger/10 text-danger' },
  failed: { label: 'Failed', tone: 'bg-highlight/40 text-ink' },
} as const;
