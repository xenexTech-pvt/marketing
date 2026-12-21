'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Async, CostConfirm, LiveStatus, MoneyText, MutationError, StateBlock, Time, Can } from '@/components/app';
import { StatusBadge } from '@/components/app/status-badge';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { downloadText } from '@/lib/csv';
import { useAct, useCosts, type Brief } from './lib';

type Level = Schemas['ResearchConfidence'];
const OBJECTIVES = ['awareness', 'consideration', 'conversion', 'activation', 'retention', 'referral', 'reputation', 'recruitment', 'partner'] as const;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const TONE: Record<Level, string> = { high: 'bg-success-bg text-success', medium: 'bg-[color-mix(in_oklab,var(--theme-highlight)_32%,transparent)] text-ink', low: 'bg-[color-mix(in_oklab,var(--theme-ink)_7%,transparent)] text-muted' };
const pill = 'inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap';
const bid = (b: string, id: string) => ({ params: { path: { brandId: b, id } } });

export function BriefDetail({ brandId, brief: b }: { brandId: string; brief: Brief }) {
  const costs = useCosts(brandId);
  const confirm = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/research/briefs/{id}/confirm', bid(brandId, b.id))));
  const cancel = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/research/briefs/{id}/cancel', bid(brandId, b.id))));
  const retry = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/research/briefs/{id}/retry', bid(brandId, b.id))));
  const stale = b.sources.filter((s) => s.stale).length;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6" aria-label="Research brief">
      <section aria-labelledby="brief-h" className="panel grid gap-3 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 id="brief-h" className="text-lg font-semibold">Research brief</h2>
          <StatusBadge status={b.state} />
        </div>
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          <div className="grid gap-0.5 sm:col-span-2"><dt className="text-muted">Question</dt><dd className="font-medium [overflow-wrap:anywhere]">{b.question}</dd></div>
          {b.scope ? <div className="grid gap-0.5 sm:col-span-2"><dt className="text-muted">Scope</dt><dd className="[overflow-wrap:anywhere]">{b.scope}</dd></div> : null}
          <div className="flex justify-between gap-3 sm:block"><dt className="text-muted">Budget cap</dt><dd className="font-medium">NPR {Number(b.budgetCapNpr).toLocaleString('en-IN')}</dd></div>
          <div className="flex justify-between gap-3 sm:block"><dt className="text-muted">Freshness</dt><dd className="font-medium">Sources from the last {b.freshnessMonths} months</dd></div>
          {b.actual ? <div className="flex justify-between gap-3 sm:block"><dt className="text-muted">Cost</dt><dd className="font-medium"><MoneyText value={b.actual} /></dd></div> : null}
          {b.finishedAt ? <div className="flex justify-between gap-3 sm:block"><dt className="text-muted">Finished</dt><dd className="font-medium"><Time iso={b.finishedAt} /></dd></div> : null}
        </dl>
      </section>

      <MutationError error={confirm.error ?? cancel.error ?? retry.error} />

      {b.state === 'awaiting_approval' && b.estimate ? (
        <Async q={costs} what="budget">
          {(c) => (
            <Can need="owner"><CostConfirm estimate={b.estimate!} remaining={c.remaining} pending={confirm.isPending} onConfirm={() => confirm.mutate()} onCancel={() => cancel.mutate()}>
              {confirm.isPending ? 'Starting research…' : `Answering from ${b.counts.evidence ?? 0} evidence items, within your cap of NPR ${Number(b.budgetCapNpr).toLocaleString('en-IN')}.`}
            </CostConfirm></Can>
          )}
        </Async>
      ) : null}

      {b.state === 'running' ? (
        <div><Can need="editor"><button className="btn btn-secondary" disabled={cancel.isPending} onClick={()=>cancel.mutate()}>Cancel research</button></Can><StateBlock state="loading" size="inline" title="Researching">Other screens stay usable while this runs. The findings appear here when it finishes.</StateBlock></div>
      ) : null}

      {b.state === 'failed_retryable' || b.state === 'failed_final' ? (
        <StateBlock
          state="error"
          size="inline"
          title="The research did not finish"
          action={b.state === 'failed_retryable' ? <Can need="editor"><button type="button" className="btn btn-primary" onClick={() => retry.mutate()} disabled={retry.isPending}>Retry</button></Can> : undefined}
        >
          {b.error} {b.state === 'failed_retryable' ? 'Retrying prices it again and asks you to confirm.' : 'Asking again would give the same answer; reword the question.'}
        </StateBlock>
      ) : null}

      {b.state === 'cancelled' ? <p className="text-sm text-muted">Cancelled. A request already sent can still incur a charge.</p> : null}

      {b.state === 'completed' ? (
        <>
          {stale ? (
            <p role="status" className="rounded-lg border border-line-strong bg-[color-mix(in_oklab,var(--theme-highlight)_30%,transparent)] px-4 py-2.5 text-sm font-medium">
              {stale} of {b.sources.length} source{b.sources.length === 1 ? ' is' : 's are'} older than your {b.freshnessMonths} month freshness rule. Findings that rely on {stale === 1 ? 'it are' : 'them are'} marked stale.
            </p>
          ) : null}
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
              <Findings brief={b} />
              <SourceRegister brief={b} />
            </div>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
              <section aria-labelledby="lim-h" className="panel grid gap-2 p-5">
                <h2 id="lim-h" className="text-lg font-semibold">Assumptions and limits</h2>
                {b.assumptions.length + b.limits.length === 0 ? <p className="text-sm text-muted">None listed.</p> : (
                  <ul className="grid list-disc gap-1.5 pl-5 text-sm [overflow-wrap:anywhere]">
                    {b.assumptions.map((a, i) => <li key={`a${i}`}><span className="text-muted">Assumed: </span>{a}</li>)}
                    {b.limits.map((l, i) => <li key={`l${i}`}>{l}</li>)}
                  </ul>
                )}
              </section>
              <UseResearch brandId={brandId} brief={b} />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Findings({ brief: b }: { brief: Brief }) {
  return (
    <section aria-labelledby="find-h" className="panel grid gap-3 p-5">
      <h2 id="find-h" className="text-lg font-semibold">Findings</h2>
      {b.findings.length === 0 ? (
        <p className="text-sm text-muted">The evidence did not support any finding. See the limits for what is missing.</p>
      ) : (
        <ul className="grid gap-3">
          {b.findings.map((f) => (
            <li key={f.id}>
              <article aria-label={f.title} className="grid gap-1.5 rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{f.title}</h3>
                  <span className="flex flex-wrap gap-1.5">
                    {f.hypothesis ? <span className={`${pill} bg-[color-mix(in_oklab,var(--theme-brand)_12%,transparent)] text-brand`}>Hypothesis</span> : <span className={`${pill} ${TONE[f.confidence]}`}>Confidence {f.confidence}</span>}
                    {f.stale ? <span className={`${pill} ${TONE.low}`}>Stale</span> : null}
                  </span>
                </div>
                <p className="text-sm text-muted [overflow-wrap:anywhere]">{f.detail}</p>
                <p className="text-xs text-muted">Sources: {f.sourceIds.join(', ')}{f.hypothesis ? '. Fewer than two sources, so treated as a hypothesis, not a fact.' : ''}</p>
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SourceRegister({ brief: b }: { brief: Brief }) {
  return (
    <section aria-labelledby="src-h" className="panel grid gap-3 p-5">
      <h2 id="src-h" className="text-lg font-semibold">Source register</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
          <caption className="sr-only">Sources the findings cite</caption>
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              {['ID', 'Source', 'Type', 'Captured', 'Trust', 'Freshness'].map((h) => <th key={h} scope="col" className="px-2 py-2 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {b.sources.map((s) => (
              <tr key={s.id} className="border-b border-line align-top last:border-0">
                <td className="num px-2 py-2 font-mono text-xs">{s.id}</td>
                <td className="px-2 py-2 [overflow-wrap:anywhere]">
                  {s.url ? <a href={s.url} target="_blank" rel="noreferrer noopener" className="link">{s.name}<span className="sr-only"> (opens the source)</span></a> : s.name}
                </td>
                <td className="px-2 py-2">{s.type}</td>
                <td className="px-2 py-2">{s.capturedAt ? <Time iso={s.capturedAt} /> : 'Undated'}</td>
                <td className="px-2 py-2"><span className={`${pill} ${TONE[s.trust]}`}>{cap(s.trust)}</span></td>
                <td className="px-2 py-2">{s.stale ? <span className={`${pill} ${TONE.low}`}>Stale</span> : 'Fresh'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function UseResearch({ brandId, brief: b }: { brandId: string; brief: Brief }) {
  const [objective, setObjective] = useState<(typeof OBJECTIVES)[number]>('awareness');
  const [problem, setProblem] = useState('');
  const toCampaign = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/research/briefs/{id}/campaign', { ...bid(brandId, b.id), body: { objective } })));
  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    setExporting(true);
    setProblem('');
    try {
      const res = await fetch(`/api/brands/${brandId}/research/briefs/${b.id}/export`);
      if (!res.ok) throw new Error();
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'research.csv';
      downloadText(name, await res.text());
    } catch {
      setProblem('The export could not be made. Try again.');
    } finally {
      setExporting(false);
    }
  };
  const campaignId = toCampaign.data?.campaignId ?? b.campaignId;
  return (
    <section aria-labelledby="use-h" className="panel grid gap-3 p-5">
      <h2 id="use-h" className="text-lg font-semibold">Use this research</h2>
      {campaignId ? (
        <Link href={`/app/b/${brandId}/plan/campaigns/${campaignId}`} className="btn btn-primary">Open the campaign</Link>
      ) : (
        <>
          <div className="field">
            <label htmlFor="to-obj" className="label">Campaign objective</label>
            <select id="to-obj" className="input" value={objective} onChange={(e) => setObjective(e.target.value as typeof objective)}>
              {OBJECTIVES.map((o) => <option key={o} value={o}>{cap(o)}</option>)}
            </select>
          </div>
          <Can need="editor"><button type="button" className="btn btn-primary" disabled={toCampaign.isPending || b.findings.length === 0} onClick={() => toCampaign.mutate()}>
            {toCampaign.isPending ? 'Creating…' : 'Turn into campaign brief'}
          </button></Can>
          <p className="text-sm text-muted">Creates a draft campaign that carries these findings. Hypotheses stay labelled as hypotheses. Nothing is drafted or published.</p>
        </>
      )}
      <button type="button" className="btn btn-secondary" disabled={exporting} onClick={() => void exportCsv()}>{exporting ? 'Exporting…' : 'Export as CSV'}</button>
      <MutationError error={toCampaign.error} />
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
      <LiveStatus message={toCampaign.isSuccess ? 'Created a draft campaign.' : ''} />
    </section>
  );
}
