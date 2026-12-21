'use client';

import { useMutation } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, Sparkles } from 'lucide-react';
import { MoneyText, MutationError } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { instantLabel } from '@/lib/time';
import { label } from '@/lib/labels';
import type { DraftView } from './lib';

type Claim = DraftView['claims'][number];
const KIND: Record<Claim['kind'], string> = {
  number: 'Number', price: 'Price', superlative: 'Superlative', guarantee: 'Guarantee', health: 'Health claim', finance: 'Finance claim', credential: 'Credential',
};

/** A caption's length in characters as the server counts it (code points of the NFC form), and the channel's limit. */
export const captionLength = (sentences: { text: string }[]) => Array.from(sentences.map((s) => s.text.trim()).filter(Boolean).join(' ').normalize('NFC')).length;

export function CharCount({ n, limit, channel }: { n: number; limit: number | null; channel: string }) {
  const over = limit !== null && n > limit;
  return (
    <p className={`num text-xs ${over ? 'font-medium text-danger' : 'text-muted'}`} role={over ? 'alert' : undefined}>
      {n}{limit !== null ? ` of ${limit}` : ''} characters{limit !== null ? ` on ${label(channel)}` : `, ${label(channel)} has no limit`}{over ? `: ${n - limit} too many, which blocks Ready` : ''}
    </p>
  );
}

/** The claims found in the text, each backed by a cited approved fact or not, and the brand voice check (advice only). */
export function ChecksPanel({ brandId, v }: { brandId: string; v: DraftView }) {
  const id = v.draft.id;
  const words = v.claims.filter((c) => c.kind !== 'number' && c.kind !== 'price');
  const unbacked = v.claims.filter((c) => !c.backed);
  const ownPhotos = (v.content.media ?? []).filter((m, n) => v.renders.find((r) => r.index === n)?.type !== 'video');
  const alt = [...v.content.slides.filter((s) => s.photoAssetId), ...ownPhotos];
  const altMissing = alt.filter((s) => !s.alt?.trim()).length;
  const voice = useMutation({ mutationFn: () => unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/voice-check', { params: { path: { brandId, id } } })) });
  const result = voice.data ?? null; // the panel is keyed by version, so a new version starts without the old notes

  return (
    <section aria-labelledby="checks-h" className="panel grid gap-3 p-4">
      <h2 id="checks-h" className="text-lg font-semibold">Claims, alt text and voice</h2>
      <ul className="flex flex-wrap gap-1.5 text-xs font-semibold" aria-label="Summary">
        <li className={`rounded-full px-2 py-0.5 ${words.some((c) => !c.backed) ? 'bg-[color-mix(in_oklab,var(--theme-danger)_11%,transparent)] text-danger' : 'bg-success-bg text-success'}`}>
          {words.some((c) => !c.backed) ? 'Blocked: unverified claim' : words.length ? 'Verified claims' : 'No claims to verify'}
        </li>
        {alt.length ? (
          <li className={`rounded-full px-2 py-0.5 ${altMissing ? 'bg-[color-mix(in_oklab,var(--theme-danger)_11%,transparent)] text-danger' : 'bg-success-bg text-success'}`}>
            {altMissing ? `Alt text missing on ${altMissing}` : 'Alt text present'}
          </li>
        ) : null}
      </ul>

      {v.claims.length === 0 ? <p className="text-sm text-muted">No numbers, prices or claiming words were found in the text.</p> : (
        <>
          {unbacked.length ? <p className="text-sm">Remove an unbacked claim, or cite the approved fact that says it. Numbers and prices must be in a cited fact too.</p> : null}
          <ul className="grid gap-2" aria-label="Claims in the text">
            {v.claims.map((c, i) => (
              <li key={i} className={`flex items-start gap-2.5 rounded-md p-2.5 text-sm ${c.backed ? 'bg-success-bg' : 'bg-[color-mix(in_oklab,var(--theme-danger)_9%,transparent)]'}`}>
                {c.backed ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />}
                <div className="grid min-w-0 gap-0.5">
                  <p className="font-semibold break-words">
                    <mark className="rounded bg-transparent px-0 font-semibold underline decoration-2 underline-offset-2">{c.text}</mark>{' '}
                    <span className="text-xs font-medium text-muted">{KIND[c.kind]} · {c.backed ? 'backed by an approved fact' : 'not in any fact this draft cites'}</span>
                  </p>
                  <p className="break-words text-muted">“{c.sentence}”</p>
                  <p className="text-xs text-muted">In {c.where}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="grid gap-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">Brand voice</h3>
          <button type="button" className="btn btn-secondary" disabled={voice.isPending} onClick={() => voice.mutate()}>
            <Sparkles className="size-4" aria-hidden />{voice.isPending ? 'Reading…' : 'Check the voice'}
          </button>
          <span className="text-xs text-muted">Advice only. Uses the model and is priced to this month’s budget.</span>
        </div>
        <MutationError error={voice.error} />
        {result?.skipped ? <p className="text-sm text-muted">{result.skipped}</p> : null}
        {result && !result.skipped ? (
          result.notes.length ? (
            <ul className="grid gap-2" aria-label="Voice notes">
              {result.notes.map((n, i) => (
                <li key={i} className="rounded-md bg-[color-mix(in_oklab,var(--theme-highlight)_26%,transparent)] p-2.5 text-sm">
                  <p className="break-words">{n.note}</p>
                  <p className="text-xs text-muted">In {n.where}</p>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm">The draft follows the brand’s voice rules.</p>
        ) : null}
        {result?.cost ? <p className="text-xs text-muted">This check cost <MoneyText value={result.cost} />.</p> : null}
      </div>
    </section>
  );
}

/** Alt text for a photograph on a saved slide, with a suggestion from the model that the owner reads and keeps or edits. */
export function useAltSuggest(brandId: string, draftId: string) {
  return useMutation({
    mutationFn: (slide: number) => unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/alt/suggest', { params: { path: { brandId, id: draftId } }, body: { slide } })),
  });
}

/** Every version of the draft, newest first. */
export function VersionsPanel({ v }: { v: DraftView }) {
  return (
    <section aria-labelledby="versions-h" className="panel grid gap-2 p-4">
      <h2 id="versions-h" className="text-lg font-semibold">Versions</h2>
      <ul className="grid gap-1.5 text-sm">
        {v.versions.map((x) => (
          <li key={x.version} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span>
              <b className="num">v{x.version}</b> {x.origin === 'model' ? 'Written by the model' : 'Edited by you'}
              {x.version === v.version.version ? <span className="text-muted"> · current</span> : null}
              {x.version === v.draft.readyVersion ? <span className="text-success"> · ready</span> : null}
            </span>
            <span className="num text-muted">{instantLabel(x.createdAt, 'UTC', { year: true })} UTC</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Any edit makes a new version and voids an approval of an older one.</p>
    </section>
  );
}
