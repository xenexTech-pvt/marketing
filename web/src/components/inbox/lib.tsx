'use client';

import { useQuery } from '@tanstack/react-query';
import { useAct as useBrandAct } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Item = Schemas['InboxItem'];
export type Detail = Schemas['InboxItemDetail'];
export type Reply = Schemas['InboxReply'];
export type Category = Schemas['InboxCategory'];
export type Status = Schemas['InboxStatus'];

const root = (b: string) => ['inbox', b] as const;
const path = (brandId: string, id: string) => ({ params: { path: { brandId, id } } });

export type View = 'open' | 'waiting' | 'done' | 'spam';

export const useList = (b: string, view: View) =>
  useQuery({
    queryKey: [...root(b), 'list', view],
    queryFn: () =>
      unwrap(api.GET('/api/brands/{brandId}/inbox', { params: { path: { brandId: b }, query: view === 'spam' ? { hidden: 'true' } : { status: view } } })),
    refetchInterval: 60_000,
  });

export const useDetail = (b: string, id: string) =>
  useQuery({ queryKey: [...root(b), 'item', id], queryFn: () => unwrap(api.GET('/api/brands/{brandId}/inbox/items/{id}', path(b, id))) });

/** A write that refreshes everything the module caches for the brand. */
export const useAct = <V = void, R = unknown>(b: string, fn: (v: V) => Promise<R>) => useBrandAct(root(b), fn);

export const actions = (b: string, id: string) => ({
  assign: (assignee: string | null) => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/assign', { ...path(b, id), body: { assignee } })),
  status: (status: Status) => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/status', { ...path(b, id), body: { status } })),
  hide: (hidden: boolean, onPlatform: boolean) => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/hide', { ...path(b, id), body: { hidden, onPlatform } })),
  escalate: (reason: string) => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/escalate', { ...path(b, id), body: { reason } })),
  draft: () => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/reply/draft', path(b, id))),
  edit: (text: string) => unwrap(api.PUT('/api/brands/{brandId}/inbox/items/{id}/reply', { ...path(b, id), body: { text } })),
  approve: (r: { revision: number; payloadHash: string }) => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/reply/approve', { ...path(b, id), body: r })),
  send: () => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/reply/send', path(b, id))),
  resolve: (posted: boolean) => unwrap(api.POST('/api/brands/{brandId}/inbox/items/{id}/reply/resolve-unknown', { ...path(b, id), body: { posted } })),
});

export const CATEGORY: Record<Category, { label: string; tone: 'info' | 'danger' | 'good' | 'neutral' }> = {
  question: { label: 'Question', tone: 'info' }, complaint: { label: 'Complaint', tone: 'danger' }, lead: { label: 'Lead', tone: 'good' },
  spam: { label: 'Spam', tone: 'neutral' }, praise: { label: 'Praise', tone: 'good' }, other: { label: 'Other', tone: 'neutral' },
};

export const HUMAN_ONLY_LABEL: Record<Schemas['InboxHumanOnly'], string> = { safety: 'Safety', legal: 'Legal', privacy: 'Privacy', crisis: 'Crisis' };

/** The time left to answer, or how overdue, in the largest whole unit. */
export function slaLabel(dueIso: string, now: number): { text: string; late: boolean } {
  const ms = new Date(dueIso).getTime() - now;
  const m = Math.floor(Math.abs(ms) / 60_000);
  const span = m >= 1440 ? `${Math.floor(m / 1440)} d` : m >= 60 ? `${Math.floor(m / 60)} h` : `${Math.max(m, 1)} min`;
  return ms < 0 ? { text: `Overdue ${span}`, late: true } : { text: `Reply within ${span}`, late: false };
}

export const REPLY_STATE: Record<Reply['state'], string> = {
  draft: 'Draft, needs approval', approved: 'Approved, not sent', sending: 'Sending', sent: 'Sent', unknown: 'Outcome unknown', failed: 'Failed',
};
