import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type AiRole = Schemas['AiRole'];

export const useRoles = (brandId: string) =>
  useQuery({
    queryKey: ['roles', brandId],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/roles', { params: { path: { brandId } } })),
  });

export const setRole = (brandId: string, role: AiRole['key'], enabled: boolean) =>
  unwrap(api.PUT('/api/brands/{brandId}/roles', { params: { path: { brandId } }, body: { role, enabled } }));
