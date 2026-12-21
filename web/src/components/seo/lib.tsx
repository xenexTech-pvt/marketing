'use client';

import { useQuery } from '@tanstack/react-query';
import { useAct as useBrandAct } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Overview = Schemas['SeoOverview'];
export type Audit = Schemas['SeoAudit'];
export type Topic = Schemas['SeoTopic'];
export type Answer = Schemas['SeoAnswer'];

const root = (b: string) => ['seo', b] as const;
const path = (brandId: string, id: string) => ({ params: { path: { brandId, id } } });

/** The overview; while an audit runs it is read every three seconds, else once a minute. */
export const useOverview = (b: string) =>
  useQuery({
    queryKey: [...root(b), 'overview'],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/seo', { params: { path: { brandId: b } } })),
    refetchInterval: (q) => (q.state.data?.audit?.state === 'running' ? 3_000 : 60_000),
  });

export const useAct = <V = void, R = unknown>(b: string, fn: (v: V) => Promise<R>) => useBrandAct(root(b), fn);

export const actions = (b: string) => ({
  audit: () => unwrap(api.POST('/api/brands/{brandId}/seo/audits', { params: { path: { brandId: b } } })),
  cancel: (id: string) => unwrap(api.POST('/api/brands/{brandId}/seo/audits/{id}/cancel', path(b, id))),
  retry: (id: string) => unwrap(api.POST('/api/brands/{brandId}/seo/audits/{id}/retry', path(b, id))),
  topics: () => unwrap(api.POST('/api/brands/{brandId}/seo/topics/generate', { params: { path: { brandId: b } } })),
  setStatus: (v: { id: string; status: 'proposed' | 'planned' | 'dismissed' }) =>
    unwrap(api.PUT('/api/brands/{brandId}/seo/topics/{id}/status', { ...path(b, v.id), body: { status: v.status } })),
  brief: (id: string) => unwrap(api.POST('/api/brands/{brandId}/seo/topics/{id}/brief', path(b, id))),
  studio: (id: string) => unwrap(api.POST('/api/brands/{brandId}/seo/briefs/{id}/studio', path(b, id))),
  geo: () => unwrap(api.POST('/api/brands/{brandId}/seo/geo/check', { params: { path: { brandId: b } } })),
  logAnswer: (body: Schemas['SeoAnswerCreate']) => unwrap(api.POST('/api/brands/{brandId}/seo/answers', { params: { path: { brandId: b } }, body })),
  deleteAnswer: (id: string) => unwrap(api.DELETE('/api/brands/{brandId}/seo/answers/{id}', path(b, id))),
});
