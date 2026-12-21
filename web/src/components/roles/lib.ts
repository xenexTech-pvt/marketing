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

export type RolePrompts = Schemas['RolePrompts'];
export type PromptVersion = Schemas['PromptVersion'];

const p = (brandId: string) => ({ params: { path: { brandId } } });
export const usePrompts = (brandId: string) =>
  useQuery({ queryKey: ['roles', brandId, 'prompts'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/roles/prompts', p(brandId))) });
export const savePrompt = (brandId: string, role: AiRole['key'], system: string, note: string | null) =>
  unwrap(api.PUT('/api/brands/{brandId}/roles/prompt', { ...p(brandId), body: { role, system, note } }));
export const rollbackPrompt = (brandId: string, role: AiRole['key'], version: number) =>
  unwrap(api.POST('/api/brands/{brandId}/roles/prompt/rollback', { ...p(brandId), body: { role, version } }));
export const setBudget = (brandId: string, role: AiRole['key'], capNpr: string | null) =>
  unwrap(api.PUT('/api/brands/{brandId}/roles/budget', { ...p(brandId), body: { role, capNpr } }));
