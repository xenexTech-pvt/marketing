'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Async, PageHeader, ReadOnlyNote, StateBlock, Time, useBrandId } from '@/components/app';
import { TYPE_LABEL, useChangedToday, useCompetitors, useObservations, useRuns, useTags, useTargets } from './lib';
import { ObservationCard } from './observation-card';
import { RunPanel } from './run-panel';
import { SchedulePanel } from './schedule-panel';

export function Overview() {
  const brandId = useBrandId()!;
  const competitors = useCompetitors(brandId);
  return (
    <>
      <PageHeader title="Research" description="What your competitors changed on their pages, with the words before and after." />
      <ReadOnlyNote need="editor" />
      <Async q={competitors} what="competitors">
        {(list) =>
          list.length === 0 ? (
            <StateBlock
              state="empty"
              title="No competitors to watch yet"
              action={
                <span className="flex flex-wrap gap-2">
                  <Link href={`/app/b/${brandId}/research/discover`} className="btn btn-primary">Find competitors</Link>
                  <Link href={`/app/b/${brandId}/brand/review`} className="btn btn-secondary">Add one by hand</Link>
                </span>
              }
            >
              Prachaar can search the web and the map for businesses like yours. Choose the ones to watch, then pick the pages to read.
            </StateBlock>
          ) : (
            <Body brandId={brandId} competitors={list} />
          )
        }
      </Async>
    </>
  );
}

function Body({ brandId, competitors }: { brandId: string; competitors: { id: string; name: string; site: string | null }[] }) {
  const targets = useTargets(brandId);
  const tags = useTags(brandId).data ?? {};
  const changed = useChangedToday(brandId).data;
  const [tag, setTag] = useState<string | null>(null);
  const allTags = [...new Set(Object.values(tags).flat())].sort();
  const shown = tag ? competitors.filter((c) => tags[c.id]?.includes(tag)) : competitors;
  const changedIds = new Set(changed?.competitors.map((c) => c.competitorId));
  return (
    <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid gap-10">
        <RunPanel brandId={brandId} hasTargets={(targets.data?.length ?? 0) > 0} />
        <ChangedToday brandId={brandId} rows={(changed?.competitors ?? []).filter((r) => !tag || tags[r.competitorId]?.includes(tag))} loaded={!!changed} />
        <Changes brandId={brandId} only={tag ? new Set(shown.map((c) => c.id)) : null} />
      </div>
      <aside className="grid gap-10" aria-label="Competitors and schedule">
        <section aria-labelledby="comp-h" className="grid gap-3">
          <h2 id="comp-h" className="text-xl font-semibold">Competitors</h2>
          {allTags.length ? (
            <div role="group" aria-label="Filter by tag" className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={tag === null} className={`btn ${tag === null ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTag(null)}>All</button>
              {allTags.map((t) => (
                <button key={t} type="button" aria-pressed={tag === t} className={`btn ${tag === t ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTag(tag === t ? null : t)}>{t}</button>
              ))}
            </div>
          ) : null}
          {shown.length === 0 ? <p className="text-sm text-muted">No competitor has the tag “{tag}”.</p> : null}
          <ul className="panel divide-y divide-line">
            {shown.map((c) => (
              <li key={c.id}>
                <Link href={`/app/b/${brandId}/research/competitors/${c.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[color-mix(in_oklab,var(--theme-ink)_4%,transparent)]">
                  <span className="grid min-w-0 gap-0.5">
                    <span className="font-semibold break-words">{c.name}</span>
                    {c.site ? <span className="text-sm break-all text-muted">{c.site.replace(/^https?:\/\//, '')}</span> : null}
                    {tags[c.id]?.length || changedIds.has(c.id) ? (
                      <span className="flex flex-wrap gap-1 pt-0.5">
                        {changedIds.has(c.id) ? <span className="rounded-full bg-[color-mix(in_oklab,var(--theme-highlight)_30%,transparent)] px-2 py-0.5 text-xs font-medium">Changed today</span> : null}
                        {tags[c.id]?.map((t) => <span key={t} className="rounded-full bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)] px-2 py-0.5 text-xs text-muted">{t}</span>)}
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Link href={`/app/b/${brandId}/research/discover`} className="btn btn-secondary">Find more competitors</Link>
            <Link href={`/app/b/${brandId}/research/opportunities`} className="btn btn-secondary">See opportunities</Link>
          </div>
        </section>
        <SchedulePanel brandId={brandId} />
      </aside>
    </div>
  );
}

function ChangedToday({ brandId, rows, loaded }: { brandId: string; rows: import('./lib').Changed['competitors']; loaded: boolean }) {
  if (!loaded) return null;
  return (
    <section aria-labelledby="today-h" className="grid gap-3">
      <h2 id="today-h" className="text-xl font-semibold">Changed today</h2>
      {rows.length === 0 ? (
        <StateBlock state="empty" size="inline" title="No competitor changed in the last day">Pages that did not change cost nothing. Changes from earlier runs are listed below.</StateBlock>
      ) : (
        <ul className="panel divide-y divide-line">
          {rows.map((r) => (
            <li key={r.competitorId} className="grid gap-0.5 px-4 py-3">
              <Link href={`/app/b/${brandId}/research/competitors/${r.competitorId}`} className="font-semibold underline decoration-line-strong hover:decoration-current">{r.name}</Link>
              <span className="text-sm break-words">{TYPE_LABEL[r.latestType]}: {r.latestSummary}</span>
              <span className="text-xs text-muted">{r.count} change{r.count === 1 ? '' : 's'} · latest <Time iso={r.latestAt} /></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Changes({ brandId, only }: { brandId: string; only: Set<string> | null }) {
  const observations = useObservations(brandId);
  const runs = useRuns(brandId);
  const lastDone = runs.data?.find((r) => r.state === 'completed');
  return (
    <section aria-labelledby="changes-h" className="grid gap-3">
      <h2 id="changes-h" className="text-xl font-semibold">What changed</h2>
      <Async q={observations} what="changes">
        {(everything) => {
          const all = only ? everything.filter((o) => only.has(o.competitorId)) : everything;
          if (all.length === 0)
            return (
              <StateBlock state="empty" title="No changes yet">
                {lastDone ? 'The last run found no real change on the watched pages. Unchanged pages cost nothing.' : 'Once the baseline has run, each real change on a watched page appears here.'}
              </StateBlock>
            );
          const fresh = all.filter((o) => o.runId === lastDone?.id);
          const earlier = all.filter((o) => o.runId !== lastDone?.id);
          return (
            <>
              {lastDone ? (
                <>
                  <h3 className="text-sm font-semibold text-muted">Since the last run</h3>
                  {fresh.length ? <Cards list={fresh} brandId={brandId} /> : <StateBlock state="empty" size="inline" title="Nothing new in the last run" />}
                </>
              ) : null}
              {earlier.length ? (
                <>
                  {lastDone ? <h3 className="pt-3 text-sm font-semibold text-muted">Earlier</h3> : null}
                  <Cards list={earlier} brandId={brandId} />
                </>
              ) : null}
            </>
          );
        }}
      </Async>
    </section>
  );
}

function Cards({ list, brandId }: { list: import('./lib').Observation[]; brandId: string }) {
  return (
    <ul className="grid gap-4">
      {list.map((o) => <li key={o.id}><ObservationCard o={o} brandId={brandId} /></li>)}
    </ul>
  );
}
