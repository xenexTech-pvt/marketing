'use client';

import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '@/lib/api/client';

export type Asset = Schemas['Asset'];
export type Library = Schemas['AssetLibrary'];
export type Rights = Schemas['AssetRights'];
export type RightsState = Schemas['RightsState'];
export type Folder = Schemas['AssetFolder'];

export type Filters = { q: string; folder: Folder | ''; state: RightsState | ''; archived: boolean };
export const NO_FILTERS: Filters = { q: '', folder: '', state: '', archived: false };

export const FOLDERS: [Folder, string][] = [
  ['brand_kit', 'Brand kit'], ['product', 'Product'], ['campaigns', 'Campaigns'], ['customer_content', 'Customer content'], ['licensed', 'Licensed'],
];
export const folderName = (f: string | null) => FOLDERS.find(([k]) => k === f)?.[1] ?? 'No folder';

/** The states in the order the filter shows them, with the words used everywhere an asset's rights are named. */
export const STATES: [RightsState, string][] = [
  ['ok', 'Rights OK'], ['expiring', 'Expiring soon'], ['missing', 'No licence'], ['no_consent', 'Missing consent'], ['expired', 'Licence expired'],
];
export const stateName = (s: RightsState) => STATES.find(([k]) => k === s)?.[1] ?? s;

export const CHANNELS = ['facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'whatsapp', 'email', 'website'] as const;

const key = (b: string, f: Filters) => ['kb', b, 'library', f] as const;

export const useLibrary = (b: string, f: Filters) =>
  useQuery({
    queryKey: key(b, f),
    placeholderData: keepPreviousData,
    queryFn: () =>
      unwrap(api.GET('/api/brands/{brandId}/knowledge/library', {
        params: { path: { brandId: b }, query: { q: f.q.trim() || undefined, folder: f.folder || undefined, state: f.state || undefined, archived: f.archived ? 'only' : undefined } },
      })),
  });

/** Refetches the library and everything else that lists assets: the brand book, Sources, and Studio's photo picker. */
export function refreshAssets(client: QueryClient, brandId: string) {
  return Promise.all([client.invalidateQueries({ queryKey: ['kb', brandId] }), client.invalidateQueries({ queryKey: ['studio', brandId, 'assets'] })]);
}

/** Whether the upload is a picture the browser can draw, by its file name (the contract carries no type). */
export const isImage = (a: Pick<Asset, 'source'>) => /\.(png|jpe?g|webp|svg)$/i.test(String(a.source.meta.filename ?? ''));

/** A video asset's length in seconds, when the upload was probed. */
export const videoSeconds = (a: Pick<Asset, 'source'>): number | null => { const v = (a.source.meta as { video?: { seconds?: number } }).video; return v?.seconds ?? null; };
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
