'use client';

import { useState } from 'react';
import { MutationError } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { METRICS, useAct, type MetricKey, type Post } from './lib';

/** The owner's numbers for one post, copied from the platform's own screen, with a note saying where they came from. */
export function ManualForm({ brandId, post, onDone }: { brandId: string; post: Post; onDone: () => void }) {
  const [v, setV] = useState<Record<MetricKey, string>>(() =>
    Object.fromEntries(METRICS.map(([k]) => [k, post.metrics?.[k] != null ? String(post.metrics[k]) : ''])) as Record<MetricKey, string>,
  );
  const [note, setNote] = useState(post.source === 'manual' ? post.note ?? '' : '');
  const save = useAct(brandId, async () => {
    const body: Record<string, number | string> = { note };
    for (const [k] of METRICS) if (v[k].trim() !== '') body[k] = Number(v[k]);
    await unwrap(api.PUT('/api/brands/{brandId}/results/jobs/{id}/metrics', { params: { path: { brandId, id: post.jobId } }, body: body as never }));
  });
  const valid = METRICS.every(([k]) => v[k].trim() === '' || /^\d+$/.test(v[k].trim())) && METRICS.some(([k]) => v[k].trim() !== '') && note.trim() !== '';
  return (
    <form
      className="grid gap-3 rounded-lg border border-line bg-surface p-4"
      aria-label={`Numbers for ${post.title ?? 'this post'}`}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: onDone });
      }}
    >
      <p className="text-sm text-muted">Type what the platform shows. Leave a box empty when the platform does not show it: an empty box is saved as not reported, not as zero.</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {METRICS.map(([k, name]) => (
          <label key={k} className="field">
            <span className="label">{name}</span>
            <input className="input num" inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          </label>
        ))}
      </div>
      <label className="field">
        <span className="label">Where these numbers came from</span>
        <input className="input" value={note} maxLength={300} placeholder="Meta Business Suite, 21 Dec" onChange={(e) => setNote(e.target.value)} />
      </label>
      <MutationError error={save.error} />
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={!valid || save.isPending}>Save numbers</button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
