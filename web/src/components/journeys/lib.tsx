'use client';

import { useQuery } from '@tanstack/react-query';
import { useAct as useBrandAct } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Journey = Schemas['Journey'];
export type Detail = Schemas['JourneyDetail'];
export type Template = Schemas['JourneyTemplate'];
export type Step = Schemas['JourneyStep'];
export type Trigger = Schemas['JourneyTrigger'];
export type Check = Schemas['JourneyCheck'];

const root = (b: string) => ['journeys', b] as const;
const path = (brandId: string, id: string) => ({ params: { path: { brandId, id } } });
const tpath = (brandId: string, id: string, templateId: string) => ({ params: { path: { brandId, id, templateId } } });

export const useList = (b: string) => useQuery({ queryKey: [...root(b), 'list'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/journeys', { params: { path: { brandId: b } } })) });
export const useDetail = (b: string, id: string) => useQuery({ queryKey: [...root(b), 'one', id], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/journeys/{id}', path(b, id))) });
export const useCheck = (b: string, id: string) => useQuery({ queryKey: [...root(b), 'check', id], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/journeys/{id}/check', path(b, id))) });
export const useSuppressions = (b: string) => useQuery({ queryKey: [...root(b), 'suppressions'], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/journeys/suppressions', { params: { path: { brandId: b } } })) });

/** A write that refreshes everything the module caches for the brand. */
export const useAct = <V = void, R = unknown>(b: string, fn: (v: V) => Promise<R>) => useBrandAct(root(b), fn);

export const actions = (b: string) => ({
  create: (body: Schemas['JourneyCreate']) => unwrap(api.POST('/api/brands/{brandId}/journeys', { params: { path: { brandId: b } }, body })),
  update: (id: string, body: Schemas['JourneyUpdate']) => unwrap(api.PUT('/api/brands/{brandId}/journeys/{id}', { ...path(b, id), body })),
  start: (id: string) => unwrap(api.POST('/api/brands/{brandId}/journeys/{id}/start', path(b, id))),
  pause: (id: string) => unwrap(api.POST('/api/brands/{brandId}/journeys/{id}/pause', path(b, id))),
  editTemplate: (id: string, templateId: string, body: Schemas['JourneyTemplateUpdate']) => unwrap(api.PUT('/api/brands/{brandId}/journeys/{id}/templates/{templateId}', { ...tpath(b, id, templateId), body })),
  approveTemplate: (id: string, templateId: string, body: Schemas['JourneyTemplateApprove']) => unwrap(api.POST('/api/brands/{brandId}/journeys/{id}/templates/{templateId}/approve', { ...tpath(b, id, templateId), body })),
  suppress: (email: string) => unwrap(api.POST('/api/brands/{brandId}/journeys/suppressions', { params: { path: { brandId: b } }, body: { email } })),
  unsuppress: (id: string) => unwrap(api.DELETE('/api/brands/{brandId}/journeys/suppressions/{id}', path(b, id))),
});

export const triggerText = (t: Trigger): string => (t.type === 'stage' ? `Enters stage ${t.stage}` : t.type === 'form' ? `Submits ${t.form}` : `Date: ${t.field}`);
export const waitText = (m: number): string => (m === 0 ? 'No wait' : m % 1440 === 0 ? `Wait ${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `Wait ${m / 60} h` : `Wait ${m} min`);
export const hour = (n: number): string => `${String(n).padStart(2, '0')}:00`;
