import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type ModelsView = Schemas['ModelsView'];
export type ModelInfo = Schemas['ModelInfo'];
export type Integration = Schemas['Integration'];
export type IntegrationStatus = Schemas['IntegrationStatus'];

export const root = (b: string) => ['settings', b] as const;
const p = (brandId: string) => ({ params: { path: { brandId } } });

export const useModels = (b: string) =>
  useQuery({ queryKey: [...root(b), 'models'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/settings/models', p(b))) });
export const useIntegrations = (b: string) =>
  useQuery({ queryKey: [...root(b), 'integrations'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/settings/integrations', p(b))) });

export type SecretInfo = Schemas['SecretInfo'];
export const useSecrets = (b: string) =>
  useQuery({ queryKey: [...root(b), 'secrets'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/settings/secrets', p(b))) });
