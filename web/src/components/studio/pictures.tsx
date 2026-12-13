'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { CostConfirm, MoneyText, MutationError, RunProgress } from '@/components/app';
import { api, unwrap, type Money, type Schemas } from '@/lib/api/client';
import { cancelRun, fetchRun, picturesKey, retryRun, runKey, useAct, usePictures, type Template } from './lib';

const COUNT = 3;

type Props = {
  brandId: string;
  draftId: string;
  /** The slide's index, from 0, in the saved version; none for a slide added in the form and not saved yet. */
  slide: number | undefined;
  /** How the slide is named on screen: "slide 2", or "the image" on a single image. */
  label: string;
  template: Template;
  /** The slide's brief as the form holds it; the server uses the saved one, so a dirty form cannot generate. */
  brief: string;
  dirty: boolean;
  /** The asset on the slide in the form now. */
  value: string | undefined;
  pictures: Schemas['StudioTemplateList']['pictures'] | undefined;
  onUse: (assetId: string) => void;
};

/**
 * Pictures for one slide: the price first, then a run that makes options from the saved brief, then the owner picks one.
 * Picking makes it a brand asset and puts it in the form, as choosing a photo does; Save makes the version.
 */
export function SlidePictures({ brandId, draftId, slide, label, template, brief, dirty, value, pictures, onUse }: Props) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const list = usePictures(brandId, draftId);
  const estimate = useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/pictures/estimate', { params: { path: { brandId, id: draftId } }, body: { slide: slide ?? 0, count: COUNT } })),
  );
  const start = useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/pictures', { params: { path: { brandId, id: draftId } }, body: { slide: slide ?? 0, count: COUNT } })),
  );
  const use = useAct(brandId, (pictureId: string) =>
    unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/pictures/{pictureId}/asset', { params: { path: { brandId, id: draftId, pictureId } } })),
  );

  if (template === 'quote') return <p className="text-sm text-muted">A quote&apos;s photo is the person quoted, so it can&apos;t be generated.</p>;

  const why = !pictures?.available ? 'Picture generation is not set up on this server.'
    : dirty || slide === undefined ? 'Save your changes first: pictures are made from the saved brief.'
    : !brief.trim() ? `Write a picture brief for ${label} first.`
    : null;
  const options = slide === undefined ? [] : (list.data?.pictures ?? []).filter((p) => p.slide === slide);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button" className="btn btn-secondary" aria-describedby={why ? `${id}-why` : undefined}
          disabled={!!why || asking || estimate.isPending || !!runId}
          onClick={() => estimate.mutate(undefined, { onSuccess: () => setAsking(true) })}
        >
          <Sparkles className="size-4" aria-hidden />Generate pictures<span className="sr-only"> for {label}</span>
        </button>
        {pictures?.perPicture ? (
          <p className="text-sm text-muted"><MoneyText value={pictures.perPicture} /> a picture. An AI model makes it from the brief; the words stay your own.</p>
        ) : null}
      </div>
      {why ? <p id={`${id}-why`} className="text-sm text-muted">{why}</p> : null}
      <MutationError error={estimate.error ?? start.error ?? use.error} />
      {asking && estimate.data ? (
        <CostConfirm
          estimate={estimate.data.estimate} remaining={estimate.data.remaining} pending={start.isPending}
          onCancel={() => setAsking(false)}
          onConfirm={() => start.mutate(undefined, { onSuccess: (r) => { setAsking(false); setRunId(r.id); } })}
        >
          Making {estimate.data.count} pictures for {label}. None goes on the slide until you pick it.
        </CostConfirm>
      ) : null}
      {runId ? <PictureRun brandId={brandId} draftId={draftId} id={runId} perPicture={pictures?.perPicture ?? null} onDone={() => setRunId(null)} /> : null}
      {options.length ? (
        <ul aria-label={`Pictures for ${label}`} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {options.map((p, i) => {
            const name = `Option ${i + 1} for ${label}`;
            const inUse = !!p.assetId && p.assetId === value;
            return (
              <li key={p.id} className="grid content-start gap-1.5">
                <img src={p.url} alt={name} style={{ aspectRatio: `${p.width} / ${p.height}` }} className="w-full rounded-md border border-line object-cover" />
                <button
                  type="button" className="btn btn-secondary" disabled={inUse || use.isPending}
                  onClick={() => use.mutate(p.id, { onSuccess: (a) => onUse(a.id) })}
                >
                  {inUse ? 'In use' : 'Use this picture'}<span className="sr-only"> option {i + 1} for {label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

const times = (m: Money, n: number): Money => ({ npr: (Number(m.npr) * n).toFixed(2), usd: (Number(m.usd) * n).toFixed(4) });

/**
 * Follows a picture run; when it ends the options and the assets are read again. A run that brought fewer pictures than
 * it asked for offers to make the rest, at their price: retrying asks only for those.
 */
function PictureRun({ brandId, draftId, id, perPicture, onDone }: { brandId: string; draftId: string; id: string; perPicture: Money | null; onDone: () => void }) {
  const key = runKey(brandId, id);
  const run = useQuery({ queryKey: key, queryFn: () => fetchRun(brandId, id) });
  const state = run.data?.state;
  const settled = !!state && state !== 'running' && state !== 'awaiting_approval';
  const client = useQueryClient();
  const rest = useMutation({ mutationFn: () => retryRun(brandId, id), onSettled: () => client.invalidateQueries({ queryKey: key }) });
  const missing = state === 'completed' ? (run.data?.counts.asked ?? 0) - (run.data?.counts.pictures ?? 0) : 0;
  useEffect(() => {
    if (!settled) return;
    client.invalidateQueries({ queryKey: picturesKey(brandId, draftId) });
    client.invalidateQueries({ queryKey: ['studio', brandId, 'assets'] });
  }, [settled, client, brandId, draftId]);
  return (
    <div className="grid gap-2">
      <RunProgress queryKey={key} fetchRun={() => fetchRun(brandId, id)} onCancel={() => cancelRun(brandId, id)} onRetry={() => retryRun(brandId, id)} label="Making pictures" />
      {missing > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted">{run.data?.counts.pictures} of {run.data?.counts.asked} pictures arrived.</p>
          <button type="button" className="btn btn-secondary" disabled={rest.isPending} onClick={() => rest.mutate()}>
            Make the missing {missing === 1 ? 'picture' : `${missing} pictures`}{perPicture ? <> (<MoneyText value={times(perPicture, missing)} />)</> : null}
          </button>
        </div>
      ) : null}
      <MutationError error={rest.error} />
      {settled ? <button type="button" className="btn btn-quiet justify-self-start" onClick={onDone}>Dismiss</button> : null}
    </div>
  );
}
