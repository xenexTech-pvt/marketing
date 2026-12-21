'use client';

import { useQuery } from '@tanstack/react-query';
import { useAct as useBrandAct } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Contact = Schemas['CrmContact'];
export type Detail = Schemas['CrmContactDetail'];
export type Stage = Schemas['CrmStage'];
export type Channel = Schemas['CrmConsentChannel'];

const root = (b: string) => ['crm', b] as const;
const at = (brandId: string, id: string) => ({ params: { path: { brandId, id } } });

export const STAGES: [Stage, string][] = [
  ['new', 'New'], ['contacted', 'Contacted'], ['engaged', 'Engaged'], ['qualified', 'Qualified'], ['opportunity', 'Opportunity'], ['customer', 'Customer'], ['nurture', 'Nurture'], ['disqualified', 'Disqualified'],
];
export const STAGE_LABEL = Object.fromEntries(STAGES) as Record<Stage, string>;
export const CHANNELS: [Channel, string][] = [['whatsapp', 'WhatsApp'], ['email', 'Email'], ['sms', 'SMS'], ['phone', 'Phone']];
export const CHANNEL_LABEL = Object.fromEntries(CHANNELS) as Record<Channel, string>;
export const METHODS: [Schemas['CrmConsentMethod'], string][] = [
  ['form', 'Form'], ['whatsapp_click', 'WhatsApp click-to-chat'], ['inbox_message', 'Inbox message'], ['verbal', 'Said on a call'], ['written', 'In writing'], ['import', 'List import'], ['other', 'Other'],
];
export const SOURCE_LABEL: Record<Schemas['CrmSource'], string> = { inbox: 'Inbox', form: 'Form', manual: 'Added by hand', import: 'CSV import' };

export const useList = (b: string, stage: Stage | null) =>
  useQuery({ queryKey: [...root(b), 'list', stage], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/crm', { params: { path: { brandId: b }, query: stage ? { stage } : {} } })), refetchInterval: 60_000 });

export const useDetail = (b: string, id: string) =>
  useQuery({ queryKey: [...root(b), 'contact', id], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/crm/contacts/{id}', at(b, id))) });

/** A write that refreshes everything the module caches for the brand. */
export const useAct = <V = void, R = unknown>(b: string, fn: (v: V) => Promise<R>) => useBrandAct(root(b), fn);

export const actions = (b: string, id: string) => ({
  stage: (stage: Stage, reason?: string) => unwrap(api.POST('/api/brands/{brandId}/crm/contacts/{id}/stage', { ...at(b, id), body: { stage, reason } })),
  assign: (assignee: string | null) => unwrap(api.POST('/api/brands/{brandId}/crm/contacts/{id}/assign', { ...at(b, id), body: { assignee } })),
  next: (nextAction: string | null) => unwrap(api.PUT('/api/brands/{brandId}/crm/contacts/{id}/next-action', { ...at(b, id), body: { nextAction } })),
  note: (body: string) => unwrap(api.POST('/api/brands/{brandId}/crm/contacts/{id}/notes', { ...at(b, id), body: { body } })),
  consent: (c: Schemas['CrmNewConsent']) => unwrap(api.POST('/api/brands/{brandId}/crm/contacts/{id}/consents', { ...at(b, id), body: c })),
});

export const SLA_LABEL = { none: '', on_time: 'On time', due_soon: 'Due soon', breach: 'Past SLA' } as const;
