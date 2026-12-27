'use client';

import { ArrowDown, ArrowUp, Film, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Async } from '@/components/app';
import { label } from '@/lib/labels';
import { useAssets, whyUnavailable, type Asset } from './lib';

/** One picked file of an own post: a library asset and, for a photo, its alt text. */
export type OwnMedia = { assetId: string; alt: string };

const CHANNELS = ['facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'whatsapp', 'email', 'website'] as const;
export type OwnChannel = (typeof CHANNELS)[number];
const MAX_PHOTOS = 10;
type Meta = { video?: { seconds?: number; width?: number; height?: number }; image?: { width?: number; height?: number } };
const metaOf = (a: Asset) => a.source.meta as Meta;

/** A photo of a kind Meta takes as it is (PNG, JPEG, WebP), or a video; SVGs and fonts cannot be posted. */
export const postable = (a: Asset) => !a.archivedAt && a.kind !== 'font' && (a.kind === 'video' || /\.(png|jpe?g|webp)$/i.test(String(a.source.meta.filename ?? '')));
export const lengthOf = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
export const toBody = (media: OwnMedia[], assets: Asset[]) => media.map((m) => ({ assetId: m.assetId, ...(m.alt.trim() && assets.find((a) => a.id === m.assetId)?.kind !== 'video' ? { alt: m.alt.trim() } : {}) }));

/** What stops the post before it is sent to the server: the same counts and mixes the server refuses, said at once. */
export function ownIssues(media: OwnMedia[], channels: string[], assets: Asset[]): string[] {
  const kinds = media.map((m) => assets.find((a) => a.id === m.assetId)?.kind);
  const videos = kinds.filter((k) => k === 'video').length;
  const out: string[] = [];
  if (!channels.length) out.push('Choose at least one channel.');
  if (channels.includes('instagram') && !media.length) out.push('Instagram needs a photo or a video and this post has none; choose another channel.');
  if (videos > 1) out.push('A post takes one video on its own, or photos, not both. This one has two videos.');
  else if (videos && media.length > 1) out.push('A post takes one video on its own, or photos, not both.');
  if (media.length - videos > MAX_PHOTOS) out.push(`${media.length - videos} photos; a post takes at most ${MAX_PHOTOS}.`);
  return out;
}

function Thumb({ a }: { a: Asset }) {
  const src = a.kind === 'video' ? a.posterUrl : a.source.downloadUrl;
  return src ? <img src={src} alt="" className="size-14 shrink-0 rounded object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded bg-surface"><Film className="size-5 text-muted" aria-hidden /></span>;
}

export function Facts({ a }: { a: Asset }) {
  const m = metaOf(a);
  const size = a.kind === 'video' ? m.video : m.image;
  return (
    <span className="num text-xs text-muted">
      {a.kind === 'video' ? `Video${m.video?.seconds ? ` · ${lengthOf(m.video.seconds)}` : ''}` : 'Photo'}{size?.width ? ` · ${size.width} × ${size.height}` : ''}
    </span>
  );
}

/** Alt text for one photo. Optional: a photo without it is said in the checks and still goes out. */
export function AltField({ media, name, onAlt }: { media: OwnMedia; name: string; onAlt: (alt: string) => void }) {
  const id = `alt-${media.assetId}`;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>Alt text for {name}</label>
      <input id={id} className="input" maxLength={500} value={media.alt} onChange={(e) => onAlt(e.target.value)} />
      <p className="hint">Optional. Says what is in the photo, for people who cannot see it.</p>
    </div>
  );
}

/**
 * The files of an own post in posting order, with alt text for photos, and the library to add from. `simple` is the New post
 * screen: no alt text here (it is under More options), the library folded, and nothing said while nothing is chosen.
 */
export function MediaPicker({ brandId, value, onChange, simple }: { brandId: string; value: OwnMedia[]; onChange: (m: OwnMedia[]) => void; simple?: boolean }) {
  const q = useAssets(brandId);
  const move = (i: number, by: number) => { const n = [...value]; [n[i], n[i + by]] = [n[i + by]!, n[i]!]; onChange(n); };
  return (
    <Async q={q} what="asset library">
      {(all) => {
        const usable = all.filter(postable);
        const left = usable.filter((a) => !value.some((m) => m.assetId === a.id));
        const library = (
            <section aria-label="Library" className="grid gap-2">
              {simple ? null : <h3 className="text-sm font-semibold">Library</h3>}
              {usable.length === 0 ? (
                <p className="text-sm text-muted">There are no photos or videos yet. <Link className="underline" href={`/app/b/${brandId}/assets`}>Upload them in Assets</Link>, with their rights.</p>
              ) : left.length === 0 ? <p className="text-sm text-muted">Every file in the library is already chosen.</p> : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {left.map((a) => {
                    const why = whyUnavailable(a);
                    return (
                      <li key={a.id} className="flex items-center gap-2.5 rounded-md border border-line p-2">
                        <Thumb a={a} />
                        <div className="grid min-w-0 flex-1 gap-0.5">
                          <span className="text-sm font-medium break-words">{a.name}</span>
                          <Facts a={a} />
                          {why ? <span className="text-xs text-danger">Unavailable: {why}</span> : null}
                        </div>
                        <button type="button" className="btn btn-secondary" disabled={!!why} onClick={() => onChange([...value, { assetId: a.id, alt: '' }])}><Plus className="size-4" aria-hidden />Add<span className="sr-only"> {a.name}</span></button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {simple ? null : <Link className="text-sm underline" href={`/app/b/${brandId}/assets`}>Upload in Assets</Link>}
            </section>
        );
        return (
          <div className="grid gap-4">
            <section aria-label="Chosen files" className="grid gap-2" hidden={simple && !value.length}>
              {simple ? null : <h3 className="text-sm font-semibold">Chosen, in posting order ({value.length})</h3>}
              {value.length === 0 ? <p className="text-sm text-muted">Nothing chosen yet. Pick up to ten photos or one video below.</p> : (
                <ol className="grid gap-2">
                  {value.map((m, i) => {
                    const a = all.find((x) => x.id === m.assetId);
                    const name = a?.name ?? 'A file that is no longer in the library';
                    return (
                      <li key={m.assetId} className="grid gap-2 rounded-md border border-line p-2.5">
                        <div className="flex items-center gap-2.5">
                          {a ? <Thumb a={a} /> : null}
                          <div className="grid min-w-0 flex-1 gap-0.5">
                            <span className="text-sm font-medium break-words">{i + 1}. {name}</span>
                            {a ? <Facts a={a} /> : null}
                            {a && whyUnavailable(a) ? <span className="text-xs text-danger">{whyUnavailable(a)}</span> : null}
                          </div>
                          <button type="button" className="btn btn-quiet px-2" hidden={simple && value.length < 2} disabled={i === 0} aria-label={`Move ${name} up`} onClick={() => move(i, -1)}><ArrowUp className="size-4" aria-hidden /></button>
                          <button type="button" className="btn btn-quiet px-2" hidden={simple && value.length < 2} disabled={i === value.length - 1} aria-label={`Move ${name} down`} onClick={() => move(i, 1)}><ArrowDown className="size-4" aria-hidden /></button>
                          <button type="button" className="btn btn-quiet px-2" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter((x) => x.assetId !== m.assetId))}><Trash2 className="size-4" aria-hidden /></button>
                        </div>
                        {simple || a?.kind === 'video' ? null : <AltField media={m} name={name} onAlt={(alt) => onChange(value.map((x) => (x.assetId === m.assetId ? { ...x, alt } : x)))} />}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
            {!simple ? library : left.length ? (
              <details><summary className="cursor-pointer text-sm font-medium">Choose from your library ({left.length})</summary><div className="pt-3">{library}</div></details>
            ) : null}
          </div>
        );
      }}
    </Async>
  );
}

export function ChannelPick({ value, onChange }: { value: string[]; onChange: (c: string[]) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
      <legend className="mb-2 font-semibold">Channels</legend>
      {CHANNELS.map((p) => (
        <label key={p} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(p)} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
          {label(p)}
        </label>
      ))}
    </fieldset>
  );
}

/** The problems with the chosen files and channels, as an alert; nothing when there are none. */
export function Issues({ issues }: { issues: string[] }) {
  if (!issues.length) return null;
  return <ul role="alert" aria-label="Problems with this post" className="grid gap-1 text-sm text-danger">{issues.map((m) => <li key={m}>{m}</li>)}</ul>;
}
