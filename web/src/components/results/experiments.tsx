'use client';

import { useState } from 'react';
import { Async, Can, ReadOnlyNote, LiveStatus, MutationError, PageHeader, StateBlock, StatusBadge, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { count, percent, useAct, useExperiments, useVariantChoices, type Experiment } from './lib';

const METRICS = [
  ['engagement_rate', 'Engagement rate (engagement ÷ reach)'], ['ctr', 'Link CTR (clicks ÷ impressions)'], ['reach', 'Reach'], ['impressions', 'Impressions'],
  ['engagement', 'Engagement'], ['clicks', 'Clicks'], ['saves', 'Saves'], ['shares', 'Shares'], ['comments', 'Comments'],
] as const;
const RATE = new Set(['engagement_rate', 'ctr']);
const STATUS = { draft: 'Draft', running: 'Running', concluded: 'Concluded' } as const;
const CONFIDENCE = { no_data: 'Not yet', not_enough_data: 'Not enough data', no_clear_difference: 'No clear winner', likely_difference: 'Likely real', not_tested: 'Not tested' } as const;

export function ExperimentsView() {
  const brandId = useBrandId()!;
  const q = useExperiments(brandId);
  return (
    <>
      <ReadOnlyNote need="editor" />
      <PageHeader
        title="Experiments"
        description="An A/B record: a hypothesis, two drafts as variants and one metric. The result is worked out from the numbers on Results, with a plain note on how sure it is."
      />
      <div className="grid gap-6">
        <Can need="editor"><NewExperiment brandId={brandId} /></Can>
        <Async q={q} what="experiments" rows={3}>
          {(list) =>
            list.length === 0 ? (
              <StateBlock state="empty" title="No experiments yet">Write a hypothesis, pick two drafts and a metric. Nothing here is sample data.</StateBlock>
            ) : (
              <ul className="grid gap-4">{list.map((e) => <li key={e.id}><Card e={e} brandId={brandId} /></li>)}</ul>
            )
          }
        </Async>
      </div>
    </>
  );
}

function NewExperiment({ brandId }: { brandId: string }) {
  const choices = useVariantChoices(brandId);
  const [hypothesis, setHypothesis] = useState('');
  const [metric, setMetric] = useState<(typeof METRICS)[number][0]>('engagement_rate');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const create = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/results/experiments', { params: { path: { brandId } }, body: { hypothesis, metric, variantA: a, variantB: b } })));
  const list = choices.data ?? [];
  return (
    <form
      className="panel grid gap-3 p-4 md:grid-cols-2"
      aria-label="New experiment"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(undefined, { onSuccess: () => { setHypothesis(''); setA(''); setB(''); } });
      }}
    >
      <label className="field md:col-span-2"><span className="label">Hypothesis</span><input className="input" value={hypothesis} maxLength={400} placeholder="A short video beats a carousel" onChange={(e) => setHypothesis(e.target.value)} /></label>
      <label className="field"><span className="label">Variant A</span>
        <select className="input" value={a} onChange={(e) => setA(e.target.value)}><option value="">Pick a draft</option>{list.map((d) => <option key={d.draftId} value={d.draftId}>{d.label} ({d.channel}, {d.day})</option>)}</select>
      </label>
      <label className="field"><span className="label">Variant B</span>
        <select className="input" value={b} onChange={(e) => setB(e.target.value)}><option value="">Pick a draft</option>{list.map((d) => <option key={d.draftId} value={d.draftId}>{d.label} ({d.channel}, {d.day})</option>)}</select>
      </label>
      <label className="field"><span className="label">Metric</span>
        <select className="input" value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>{METRICS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      </label>
      <div className="flex items-end"><button type="submit" className="btn btn-primary" disabled={!hypothesis.trim() || !a || !b || a === b || create.isPending}>{create.isPending ? 'Saving…' : 'Create experiment'}</button></div>
      <div className="md:col-span-2"><MutationError error={create.error} /><LiveStatus message={create.isSuccess ? 'Experiment created.' : ''} /></div>
    </form>
  );
}

const show = (e: Experiment, v: Experiment['a']) => (v.value == null ? '–' : RATE.has(e.metric) ? percent({ value: v.value, numerator: 0, denominator: 0 }) : count(v.value));

function Card({ e, brandId }: { e: Experiment; brandId: string }) {
  const start = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/results/experiments/{id}/start', { params: { path: { brandId, id: e.id } } })));
  const [concluding, setConcluding] = useState(false);
  const [text, setText] = useState('');
  const conclude = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/results/experiments/{id}/conclude', { params: { path: { brandId, id: e.id } }, body: { conclusion: text } })));
  return (
    <article className="panel grid gap-3 p-5" aria-label={`${e.code}: ${e.hypothesis}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-0.5"><p className="text-xs font-semibold text-muted">{e.code} · {METRICS.find(([k]) => k === e.metric)![1]}</p><h2 className="text-lg font-semibold break-words">{e.hypothesis}</h2></div>
        <StatusBadge status={e.status === 'running' ? 'running' : e.status === 'concluded' ? 'approved' : 'waiting'} label={STATUS[e.status]} />
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        {([['A', e.a], ['B', e.b]] as const).map(([k, v]) => (
          <div key={k} className="grid gap-0.5 rounded-lg border border-line p-3">
            <dt className="text-xs font-semibold text-muted">Variant {k}{e.result.leader === k ? ' · ahead' : ''}: {v.label ?? 'Draft'}</dt>
            <dd className="num text-xl font-semibold">{show(e, v)}</dd>
            <dd className="text-xs text-muted">{v.posts} post{v.posts === 1 ? '' : 's'}, {v.withNumbers} with numbers{v.denominator != null ? ` · ${count(v.denominator)} ${e.metric === 'ctr' ? 'impressions' : 'reached'}` : ''}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm"><span className="font-semibold">{CONFIDENCE[e.result.state]}.</span> {e.result.note}</p>
      {e.startsOn ? <p className="text-xs text-muted">Started {e.startsOn}{e.endsOn ? `, ended ${e.endsOn}` : ''}. Posts published in this window are compared.</p> : null}
      {e.conclusion ? <p className="text-sm"><span className="font-semibold">Decision:</span> {e.conclusion}</p> : null}
      <MutationError error={start.error ?? conclude.error} />
      <Can need="editor">
        {e.status === 'draft' ? <div><button type="button" className="btn btn-primary" disabled={start.isPending} onClick={() => start.mutate()}>Start<span className="sr-only"> {e.code}</span></button></div> : null}
        {e.status === 'running' ? (
          concluding ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); conclude.mutate(); }}>
              <label className="field min-w-0 flex-1"><span className="label">Decision (optional)</span><input className="input" value={text} maxLength={600} onChange={(x) => setText(x.target.value)} /></label>
              <button type="submit" className="btn btn-primary" disabled={conclude.isPending}>Conclude</button>
              <button type="button" className="btn btn-quiet" onClick={() => setConcluding(false)}>Cancel</button>
            </form>
          ) : <div><button type="button" className="btn btn-secondary" onClick={() => setConcluding(true)}>Conclude<span className="sr-only"> {e.code}</span></button></div>
        ) : null}
      </Can>
    </article>
  );
}
