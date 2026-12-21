'use client';

import { useBrand } from '@/components/app';
import type { Schemas } from '@/lib/api/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, FileText, ImageOff, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Async, Can, CostConfirm, MoneyText, MutationError, PageHeader, ReadOnlyNote, RunProgress, StateBlock, StatusBadge, useBrandId, WeekNav } from '@/components/app';
import { api, unwrap, type Money } from '@/lib/api/client';
import { cancelRun, fetchRun, retryRun, runKey, useAct, useAssets, useOverview, LANGUAGE_LABEL, type Overview, type OverviewItem } from './lib';
import { ChannelPick, Issues, MediaPicker, ownIssues, toBody, type OwnMedia } from './own';
import { addDays, formatYmd, weekRange } from '@/lib/time';
import { label } from '@/lib/labels';

export function Dashboard() {
  const brandId = useBrandId()!;
  const router = useRouter();
  const week = useSearchParams().get('week') ?? undefined;
  const media = useSearchParams().get('media');
  const overview = useOverview(brandId, week);
  const go = (w?: string) => router.push(`/app/b/${brandId}/studio${w ? `?week=${w}` : ''}`);
  return (
    <>
      <PageHeader title="Studio" description="Each approved plan item becomes a draft: the copy, and the picture or video where the format needs one." actions={<Link className="btn btn-primary" href={`/app/b/${brandId}/studio?media=`}>New post</Link>} />
      {media !== null ? <Composer key={media} brandId={brandId} initial={media.split(',').filter(Boolean)} /> : null}
      <Async q={overview} what="studio week">{(o) => <><OwnPosts brandId={brandId} own={o.own} /><Week brandId={brandId} o={o} onWeek={go} /></>}</Async>
    </>
  );
}

function Week({ brandId, o, onWeek }: { brandId: string; o: Overview; onWeek: (w?: string) => void }) {
  const client = useQueryClient();
  const [confirm, setConfirm] = useState<{ ids: string[]; estimate: Money; remaining: Money; count: number } | null>(null);
  const [runId, setRunId] = useState<string | null>(o.latestRun?.state === 'running' ? o.latestRun.id : null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const estimate = useAct(brandId, (ids: string[]) =>
    unwrap(
      api.POST('/api/brands/{brandId}/studio/drafts/estimate', { params: { path: { brandId } }, body: { planItemIds: ids } }),
    ).then((e) => setConfirm({ ids, ...e })),
  );
  const start = useAct(brandId, (ids: string[]) =>
    unwrap(api.POST('/api/brands/{brandId}/studio/drafts', { params: { path: { brandId } }, body: { planItemIds: ids } })).then(
      (r) => {
        setConfirm(null);
        setRunId(r.id);
      },
    ),
  );
  useEffect(() => {
    if (confirm) confirmRef.current?.querySelector('h2')?.scrollIntoView({ block: 'nearest' });
  }, [confirm]);

  const undrafted = o.items.filter((i) => !i.draft);
  const days = [...new Set(o.items.map((i) => i.item.day))];
  const prev = addDays(o.weekStart, -7);
  const next = addDays(o.weekStart, 7);

  return (
    <div className="grid gap-6">
      <ReadOnlyNote need="editor" />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-y border-line py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <WeekNav prev={{ onClick: () => onWeek(prev) }} next={{ onClick: () => onWeek(next) }} today={{ onClick: () => onWeek() }} />
          <p className="font-semibold" aria-live="polite">
            <span className="sr-only">Week of </span>
            {weekRange(o.weekStart)}
          </p>
        </div>
        <p className="text-sm text-muted">
          Studio copy this month:{' '}
          <strong className="font-semibold text-ink">
            <MoneyText value={o.monthCost} />
          </strong>
        </p>
      </div>

      {!o.planApproved ? (
        <StateBlock
          state="empty"
          title="This week has no approved plan"
          action={
            <Link className="btn btn-primary" href={`/app/b/${brandId}/plan?week=${o.weekStart}`}>
              Open the Plan calendar
            </Link>
          }
        >
          Studio drafts only what a plan has approved. Approve this week in Plan, then come back and draft its items.
        </StateBlock>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">{o.items.length} planned {o.items.length === 1 ? 'post' : 'posts'}<span className="ml-2 text-base font-normal text-muted">{undrafted.length === 0 ? 'all drafted' : `${undrafted.length} to draft`}</span></h2>
            <Can need="editor">
              <button
                type="button"
                className="btn btn-primary"
                disabled={undrafted.length === 0 || !o.ready.facts || estimate.isPending || !!confirm}
                onClick={() => estimate.mutate(undrafted.map((i) => i.item.id))}
              >
                <Sparkles className="size-4" aria-hidden />Draft all{undrafted.length ? ` (${undrafted.length})` : ''}
              </button>
            </Can>
          </div>
          {!o.ready.facts ? (
            <StateBlock
              state="partial"
              size="inline"
              title="Drafting needs an approved fact"
              action={
                <Link className="btn btn-secondary" href={`/app/b/${brandId}/brand/review`}>
                  Review facts
                </Link>
              }
            >
              Every claim in a draft must point at a fact you approved. Approve at least one in Brand first.
            </StateBlock>
          ) : null}
          <MutationError error={estimate.error ?? start.error} />

          {confirm ? (
            <div ref={confirmRef}>
              <CostConfirm
                estimate={confirm.estimate}
                remaining={confirm.remaining}
                pending={start.isPending}
                onConfirm={() => start.mutate(confirm.ids)}
                onCancel={() => setConfirm(null)}
              >
                Writing the copy for {confirm.count} {confirm.count === 1 ? 'item' : 'items'}. Images and video are rendered here at no
                cost.
              </CostConfirm>
            </div>
          ) : null}

          {runId ? (
            <GenerateRun
              brandId={brandId}
              runId={runId}
              onSettled={() => client.invalidateQueries({ queryKey: ['studio', brandId, 'overview'] })}
            />
          ) : null}

          {o.items.length === 0 ? (
            <StateBlock state="empty" title="The approved plan has no items">
              Add items to this week in Plan, then draft them here.
            </StateBlock>
          ) : (
            days.map((day) => (
              <section key={day} aria-labelledby={`day-${day}`} className="grid gap-3">
                <h3 id={`day-${day}`} className="text-sm font-semibold tracking-wide text-muted uppercase">
                  {formatYmd(day, { weekday: 'long', day: 'numeric', month: 'short' })}
                </h3>
                <ul className="grid gap-3 lg:grid-cols-2">
                  {o.items
                    .filter((i) => i.item.day === day)
                    .map((i) => (
                      <li key={i.item.id}>
                        <ItemCard
                          brandId={brandId}
                          i={i}
                          canDraft={o.ready.facts && !estimate.isPending && !confirm}
                          onDraft={() => estimate.mutate([i.item.id])}
                        />
                      </li>
                    ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}
    </div>
  );
}

function GenerateRun({ brandId, runId, onSettled }: { brandId: string; runId: string; onSettled: () => void }) {
  const key = runKey(brandId, runId);
  const run = useQuery({ queryKey: key, queryFn: () => fetchRun(brandId, runId) });
  const state = run.data?.state;
  const settle = useEffectEvent(onSettled);
  useEffect(() => {
    if (state && state !== 'running' && state !== 'awaiting_approval') settle();
  }, [state]);
  const c = run.data?.counts;
  return (
    <div className="grid gap-2">
      <RunProgress
        queryKey={key}
        fetchRun={() => fetchRun(brandId, runId)}
        onCancel={() => cancelRun(brandId, runId)}
        onRetry={() => retryRun(brandId, runId)}
        label="Writing drafts"
      />
      {state === 'completed' && c ? (
        <p className="text-sm text-muted" role="status">
          {c.drafted ?? 0} drafted{c.failed ? `, ${c.failed} failed` : ''}.
          {run.data?.actual ? (
            <>
              {' '}
              Cost <MoneyText value={run.data.actual} />.
            </>
          ) : null}
        </p>
      ) : null}
      {(c?.failures ?? []).map((f) => (
        <p key={f.planItemId} className="text-sm text-danger break-words">
          Could not draft one item: {f.message}
        </p>
      ))}
      {(c?.missingLanguages ?? []).map((m) => (
        <p key={m.planItemId} className="text-sm text-muted">
          One draft has no copy yet in {m.languages.join(', ')}. Open it and write that language.
        </p>
      ))}
    </div>
  );
}

function ItemCard({ brandId, i, canDraft, onDraft }: { brandId: string; i: OverviewItem; canDraft: boolean; onDraft: () => void }) {
  const { item, draft } = i;
  const title = `${label(item.channel)} ${label(item.kind).toLowerCase()}`;
  return (
    <article aria-label={title} className="panel grid h-full grid-cols-[auto_1fr] gap-4 p-4">
      <Thumb url={draft?.thumbnailUrl ?? null} drafted={!!draft} textOnly={item.kind === 'post'} alt={`First image of the ${title}`} />
      <div className="grid min-w-0 content-between gap-3">
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-sm font-semibold">{title}</p>
            {draft ? (
              <StatusBadge
                status={draft.status === 'ready' ? 'completed' : 'draft'}
                label={draft.status === 'ready' ? 'Ready' : undefined}
              />
            ) : (
              <StatusBadge status="not_drafted" />
            )}
            {draft && draft.blockingCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-danger">
                <CircleAlert className="size-3.5" aria-hidden />
                {draft.blockingCount} blocking
              </span>
            ) : null}
          </div>
          <p className="break-words">{item.idea}</p>
          {item.cta ? <p className="text-sm break-words text-muted">Call to action: {item.cta}</p> : null}
        </div>
        <div>
          {draft ? (
            <Link className="btn btn-secondary" href={`/app/b/${brandId}/studio/drafts/${draft.id}`}>
              <FileText className="size-4" aria-hidden />
              Open draft<span className="sr-only">: {item.idea}</span>
            </Link>
          ) : (
            <Can need="editor">
              <button type="button" className="btn btn-secondary" disabled={!canDraft} onClick={onDraft}>
                <Sparkles className="size-4" aria-hidden />Draft<span className="sr-only">: {item.idea}</span>
              </button>
            </Can>
          )}
        </div>
      </div>
    </article>
  );
}

function Thumb({ url, drafted, textOnly, alt }: { url: string | null; drafted: boolean; textOnly: boolean; alt: string }) {
  return (
    <div className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-md bg-surface text-muted">
      {url ? (
        <img src={url} alt={alt} className="size-full object-contain" />
      ) : (
        <span className="grid place-items-center gap-1 px-2 text-center text-xs">
          <ImageOff className="size-5" aria-hidden />
          {textOnly ? 'Text only' : drafted ? 'Not rendered' : 'No draft'}
        </span>
      )}
    </div>
  );
}

/** A post made of the owner's own photos or one video: no plan item, no model. */
function Composer({ brandId, initial }: { brandId: string; initial: string[] }) {
  const router = useRouter();
  const brand = useBrand(brandId);
  const assets = useAssets(brandId);
  const [media, setMedia] = useState<OwnMedia[]>(() => initial.map((assetId) => ({ assetId, alt: '' })));
  const [channels, setChannels] = useState<string[]>([]);
  const [text, setText] = useState<Record<string, { caption: string; hashtags: string; cta: string }>>({});
  const issues = ownIssues(media, channels, assets.data ?? []);
  const save = useAct(brandId, async () => {
    const body: Schemas['StudioOwnCreate'] = {
      media: toBody(media, assets.data ?? []),
      channels: channels as Schemas['StudioOwnCreate']['channels'],
      copies: (brand.data?.languages ?? []).map((language) => {
        const t = text[language] ?? { caption: '', hashtags: '', cta: '' };
        return { language, factIds: [], caption: t.caption.trim(), hashtags: t.hashtags.split(/[\s,]+/).map((h) => h.replace(/^#+/, '')).filter(Boolean), cta: t.cta.trim() };
      }),
    };
    const v = await unwrap(api.POST('/api/brands/{brandId}/studio/drafts/own', { params: { path: { brandId } }, body }));
    router.push(`/app/b/${brandId}/studio/drafts/${v.draft.id}`);
  });
  return (
    <form aria-label="New post from your own media" className="panel mb-6 grid gap-5 p-5" onSubmit={(e) => { e.preventDefault(); if (!issues.length) save.mutate(); }}>
      <div className="grid gap-1">
        <h2 className="text-lg font-semibold">New post from your own photos or video</h2>
        <p className="max-w-[65ch] text-sm text-muted">Choose up to ten photos or one video from the library. They are posted exactly as uploaded; no model is used.</p>
      </div>
      <MediaPicker brandId={brandId} value={media} onChange={setMedia} />
      <ChannelPick value={channels} onChange={setChannels} />
      <Async q={brand} what="brand">
        {(b) => (
          <>
            {b.languages.map((l) => {
              const t = text[l] ?? { caption: '', hashtags: '', cta: '' };
              const set = (part: Partial<typeof t>) => setText({ ...text, [l]: { ...t, ...part } });
              return (
                <fieldset key={l} className="grid gap-3">
                  <legend className="font-semibold">{LANGUAGE_LABEL[l] ?? l}</legend>
                  <div className="field"><label className="label" htmlFor={`own-${l}-caption`}>Caption in {LANGUAGE_LABEL[l] ?? l}</label><textarea id={`own-${l}-caption`} className="input" rows={4} lang={l} value={t.caption} onChange={(e) => set({ caption: e.target.value })} /></div>
                  <div className="field"><label className="label" htmlFor={`own-${l}-tags`}>Hashtags in {LANGUAGE_LABEL[l] ?? l}</label><input id={`own-${l}-tags`} className="input" lang={l} value={t.hashtags} onChange={(e) => set({ hashtags: e.target.value })} /><p className="hint">Separate with spaces. No # needed.</p></div>
                  <div className="field"><label className="label" htmlFor={`own-${l}-cta`}>Call to action in {LANGUAGE_LABEL[l] ?? l}</label><input id={`own-${l}-cta`} className="input" lang={l} value={t.cta} onChange={(e) => set({ cta: e.target.value })} /></div>
                </fieldset>
              );
            })}
          </>
        )}
      </Async>
      <Issues issues={issues} />
      <MutationError error={save.error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={save.isPending || !brand.data || issues.length > 0}>{save.isPending ? 'Saving…' : 'Save draft'}</button>
        <Link className="btn btn-quiet" href={`/app/b/${brandId}/studio`}>Cancel</Link>
      </div>
    </form>
  );
}

/** The brand's own posts, newest first: they belong to no week. */
function OwnPosts({ brandId, own }: { brandId: string; own: Overview['own'] }) {
  if (!own.length) return null;
  return (
    <section aria-labelledby="own-h" className="mb-8 grid gap-3">
      <h2 id="own-h" className="text-lg font-semibold">Your own posts ({own.length})</h2>
      <ul className="grid gap-2">
        {own.map((d) => (
          <li key={d.id}>
            <Link href={`/app/b/${brandId}/studio/drafts/${d.id}`} className="panel flex items-center gap-3 p-3 hover:border-line-strong">
              {d.thumbnailUrl ? <img src={d.thumbnailUrl} alt="" className="size-14 shrink-0 rounded object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded bg-surface"><ImageOff className="size-5 text-muted" aria-hidden /></span>}
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="font-medium break-words">{d.excerpt || 'No caption yet'}</span>
                <span className="text-xs text-muted">{d.channels.map((c) => label(c)).join(', ')} · {d.hasVideo ? 'Video' : `${d.mediaCount} ${d.mediaCount === 1 ? 'photo' : 'photos'}`}</span>
              </span>
              {d.blockingCount ? <span className="text-xs font-medium text-danger">{d.blockingCount} {d.blockingCount === 1 ? 'check blocks' : 'checks block'} Ready</span> : null}
              <StatusBadge status={d.status === 'ready' ? 'completed' : 'draft'} label={d.status === 'ready' ? 'Ready' : 'Draft'} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
