'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { Async, LiveStatus, PageHeader, StateBlock, Time, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { label } from '@/lib/labels';
import { ManualForm } from './manual-form';
import { count, METRICS, percent, useAct, useResults, type Overview, type Post, type Rollup } from './lib';

const RANGES = [7, 30, 90] as const;

export function ResultsView() {
  const brandId = useBrandId()!;
  const [days, setDays] = useState<number>(30);
  const q = useResults(brandId, days);
  const sync = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/results/sync', { params: { path: { brandId } } })));
  return (
    <>
      <PageHeader
        title="Results"
        description="What each published post reached. A number the platform did not report shows as a dash, never as zero, and every number says whether it was fetched or typed."
        actions={
          <>
            <label className="field">
              <span className="sr-only">Period</span>
              <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {RANGES.map((d) => <option key={d} value={d}>Last {d} days</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-secondary" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? 'Fetching…' : 'Fetch numbers now'}</button>
          </>
        }
      />
      <LiveStatus message={sync.isSuccess ? `Fetched ${sync.data.fetched} post${sync.data.fetched === 1 ? '' : 's'}` : ''} />
      <Async q={q} what="results" rows={5}>
        {(o) =>
          o.posts.length === 0 ? (
            <StateBlock state="empty" title="No results yet" action={<Link href={`/app/b/${brandId}/publish`} className="btn btn-primary">Open Publish</Link>}>
              Results appear after the first post is published and its numbers are fetched or typed in. Nothing here is sample data.
            </StateBlock>
          ) : (
            <Body o={o} brandId={brandId} />
          )
        }
      </Async>
    </>
  );
}

function Body({ o, brandId }: { o: Overview; brandId: string }) {
  const t = o.totals;
  const noNumbers = t.withNumbers === 0;
  return (
    <div className="grid gap-6">
      <SyncNotice o={o} />
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="This period">
        <Stat term="Reach" note={`${t.withNumbers} of ${t.posts} posts have numbers`}>{count(t.reach)}</Stat>
        <Stat term="Engagement rate" note={`engagement ÷ reach, ${t.engagementRate.denominator.toLocaleString('en')} reached`}>{percent(t.engagementRate)}</Stat>
        <Stat term="Link CTR" note="clicks ÷ impressions, posts that reported both">{percent(t.ctr)}</Stat>
        <Stat term="Publishing reliability" note={`${o.reliability.published} of ${o.reliability.intended} publish actions reconciled`}>
          {o.reliability.rate == null ? '–' : `${Math.round(o.reliability.rate * 100)}%`}
        </Stat>
      </dl>
      {o.paid ? (
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Paid media">
          <Stat term="Ad spend" note={`${o.paid.campaigns} campaign${o.paid.campaigns === 1 ? '' : 's'}, from Paid media`}>NPR {o.paid.spendNpr.toLocaleString('en')}</Stat>
          <Stat term="Ad clicks" note="a dash means not reported">{count(o.paid.clicks)}</Stat>
          <Stat term="Cost per lead" note={o.paid.leads ? `${o.paid.leads} leads` : 'no leads reported'}>{o.paid.costPerLeadNpr == null ? '–' : `NPR ${o.paid.costPerLeadNpr.toLocaleString('en')}`}</Stat>
          <Stat term="Cost per conversion" note={o.paid.conversions ? `${o.paid.conversions} conversions` : 'none reported'}>{o.paid.costPerConversionNpr == null ? '–' : `NPR ${o.paid.costPerConversionNpr.toLocaleString('en')}`}</Stat>
        </dl>
      ) : null}
      {noNumbers ? (
        <StateBlock state="partial" size="inline" title="No numbers for these posts yet">
          Open a post below and enter its numbers, or wait for the daily fetch. Totals stay empty until a number exists.
        </StateBlock>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <RollupTable title="By channel" rows={o.byChannel} name={(r) => label(r.label)} />
        <RollupTable title="By campaign" rows={o.byCampaign} name={(r) => r.label} />
      </div>
      <PostTable posts={o.posts} brandId={brandId} />
    </div>
  );
}

function SyncNotice({ o }: { o: Overview }) {
  if (!o.metaConfigured)
    return (
      <StateBlock state="unavailable" size="inline" title="Numbers are not fetched automatically">
        Meta is not set up on this server, so numbers come only from what you type in. Posts made by hand never have automatic numbers.
      </StateBlock>
    );
  if (o.sync?.lastError)
    return (
      <StateBlock state="stale" size="inline" title="The last fetch had a problem">
        {o.sync.lastError}. {o.sync.lastSuccessAt ? <>Last good fetch <Time iso={o.sync.lastSuccessAt} />.</> : 'No fetch has worked yet.'}
      </StateBlock>
    );
  return (
    <p className="text-sm text-muted">
      {o.sync?.lastSuccessAt ? <>Numbers last fetched <Time iso={o.sync.lastSuccessAt} />.</> : 'No fetch has run yet; it runs once a day.'}
    </p>
  );
}

function Stat({ term, note, children }: { term: string; note: string; children: React.ReactNode }) {
  return (
    <div className="panel grid gap-1 p-4">
      <dt className="text-sm text-muted">{term}</dt>
      <dd className="num text-2xl font-semibold">{children}</dd>
      <dd className="text-xs text-muted">{note}</dd>
    </div>
  );
}

function RollupTable({ title, rows, name }: { title: string; rows: Rollup[]; name: (r: Rollup) => string }) {
  return (
    <section className="grid gap-2" aria-label={title}>
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted"><tr><th className="p-2">Name</th><th className="p-2">Posts</th><th className="p-2">Reach</th><th className="p-2">Engagement</th><th className="p-2">Rate</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line">
                <td className="p-2 font-medium">{name(r)}</td>
                <td className="num p-2">{r.posts}<span className="text-muted"> ({r.withNumbers} with numbers)</span></td>
                <td className="num p-2">{count(r.reach)}</td>
                <td className="num p-2">{count(r.engagement)}</td>
                <td className="num p-2">{percent(r.engagementRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PostTable({ posts, brandId }: { posts: Post[]; brandId: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="grid gap-2" aria-label="Posts">
      <h2 className="text-base font-semibold">Posts</h2>
      <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr><th className="p-2">Post</th>{METRICS.map(([k, n]) => <th key={k} className="p-2">{n}</th>)}<th className="p-2">Source</th><th className="p-2"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {posts.map((p) => (
              <Fragment key={p.jobId}>
                <tr className="border-t border-line align-top">
                  <td className="p-2">
                    <div className="font-medium">{p.title ?? 'Post'}</div>
                    <div className="text-xs text-muted">{label(p.platform)}{p.accountName ? ` · ${p.accountName}` : ''} · <Time iso={p.publishedAt} />{p.campaignName ? ` · ${p.campaignName}` : ''}</div>
                    {p.externalUrl ? <a className="text-xs underline" href={p.externalUrl} target="_blank" rel="noreferrer">Open the post</a> : null}
                  </td>
                  {METRICS.map(([k]) => <td key={k} className="num p-2" title={p.metrics && p.metrics[k] == null ? 'Not reported' : undefined}>{p.metrics ? count(p.metrics[k]) : '–'}</td>)}
                  <td className="p-2 text-xs text-muted">
                    {p.source === 'meta' ? 'Fetched' : p.source === 'manual' ? `Typed: ${p.note}` : p.manual ? 'Posted by hand: type the numbers' : 'No numbers yet'}
                    {p.measuredAt ? <> · <Time iso={p.measuredAt} /></> : null}
                  </td>
                  <td className="p-2"><button type="button" className="btn btn-quiet" aria-expanded={open === p.jobId} onClick={() => setOpen(open === p.jobId ? null : p.jobId)}>{p.metrics ? 'Edit numbers' : 'Enter numbers'}</button></td>
                </tr>
                {open === p.jobId ? (
                  <tr><td colSpan={METRICS.length + 3} className="p-2"><ManualForm brandId={brandId} post={p} onDone={() => setOpen(null)} /></td></tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
