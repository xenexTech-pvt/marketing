'use client';

import { useState } from 'react';
import { Can, LiveStatus, MutationError } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { useAct, useTags } from './lib';

/** The competitor's tags: shown to everyone, changed by an Editor. Tags filter the competitor list on the overview. */
export function TagEditor({ brandId, competitorId }: { brandId: string; competitorId: string }) {
  const q = useTags(brandId);
  const [text, setText] = useState('');
  const mine = q.data?.[competitorId] ?? [];
  const save = useAct(brandId, (tags: string[]) =>
    unwrap(api.PUT('/api/brands/{brandId}/research/competitors/{competitorId}/tags', { params: { path: { brandId, competitorId } }, body: { tags } })),
  );
  return (
    <section aria-labelledby="tags-h" className="grid gap-2">
      <h2 id="tags-h" className="text-xl font-semibold">Tags</h2>
      {mine.length === 0 ? <p className="text-sm text-muted">No tags yet. Tags such as “regional” or “price-led” let you filter the competitor list.</p> : (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
          {mine.map((t) => (
            <li key={t} className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)] py-0.5 pr-1 pl-2.5 text-sm">
              {t}
              <Can need="editor">
                <button type="button" className="btn btn-quiet" disabled={save.isPending} onClick={() => save.mutate(mine.filter((x) => x !== t))}>
                  Remove<span className="sr-only"> tag {t}</span>
                </button>
              </Can>
            </li>
          ))}
        </ul>
      )}
      <Can need="editor">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) save.mutate([...mine, text], { onSuccess: () => setText('') });
          }}
        >
          <label className="field">
            <span className="label">Add a tag</span>
            <input className="input" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-secondary" disabled={!text.trim() || save.isPending}>Add tag</button>
        </form>
      </Can>
      <MutationError error={save.error} />
      <LiveStatus message={save.isSuccess ? 'Tags saved.' : ''} />
    </section>
  );
}
