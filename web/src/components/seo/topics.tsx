'use client';

import Link from 'next/link';
import { Can, MoneyText, MutationError, StateBlock, StatusBadge } from '@/components/app';
import { actions, useAct, type Overview, type Topic } from './lib';

const INTENT: Record<Topic['intent'], string> = { informational: 'Learn', commercial: 'Compare', transactional: 'Buy', navigational: 'Find brand' };

export function Topics({ brandId, o }: { brandId: string; o: Overview }) {
  const act = actions(brandId);
  const generate = useAct(brandId, act.topics);
  const status = useAct(brandId, act.setStatus);
  const brief = useAct(brandId, act.brief);
  const studio = useAct(brandId, act.studio);
  const err = generate.error ?? status.error ?? brief.error ?? studio.error;
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[65ch] text-sm text-muted">
          Topics come from the approved facts and the research you accepted. Search volume shows only when a source is configured{o.volumeSource ? ` (${o.volumeSource})` : ': none is, so every volume is Unknown'}.
        </p>
        <Can need="editor">
          <div className="grid justify-items-end gap-1">
            <button type="button" className="btn btn-primary" disabled={generate.isPending} onClick={() => generate.mutate()}>{generate.isPending ? 'Suggesting…' : 'Suggest topics'}</button>
            <span className="text-xs text-muted">One model call, at most <MoneyText value={o.prices.topics} /></span>
          </div>
        </Can>
      </div>
      <MutationError error={err} />
      {generate.data && generate.data.length === 0 ? <p role="status" className="text-sm text-muted">No new topics: every suggestion was already planned or had no approved fact behind it.</p> : null}
      {o.topics.length === 0 ? (
        <StateBlock state="empty" title="No topics yet" action={<Link className="btn btn-secondary" href={`/app/b/${brandId}/brand/review`}>Review facts</Link>}>
          Approve facts under Brand, then suggest topics. A topic with no approved fact behind it is never kept.
        </StateBlock>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                {['Topic', 'Intent', 'Volume', 'Relevance', 'Intent', 'Feasible', 'Convert', 'Evidence', 'Effort', 'Score', ''].map((h, i) => <th key={`${h}${i}`} scope="col" className="px-3 py-2 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {o.topics.map((t) => (
                <TopicRows key={t.id} t={t} brandId={brandId} brief={() => brief.mutate(t.id)} studio={(id) => studio.mutate(id)} status={(s) => status.mutate({ id: t.id, status: s })} price={o.prices.brief} busy={brief.isPending || studio.isPending} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-muted">{o.scoreFormula}. Every part is stored and shown; there is no hidden AI score.</p>
    </div>
  );
}

function TopicRows({ t, brandId, brief, studio, status, price, busy }: {
  t: Topic; brandId: string; brief: () => void; studio: (briefId: string) => void; status: (s: 'proposed' | 'planned' | 'dismissed') => void; price: Overview['prices']['brief']; busy: boolean;
}) {
  const s = t.score;
  return (
    <>
      <tr className="align-top">
        <td className="px-3 py-2"><span className="font-medium">{t.topic}</span><span className="mt-0.5 block text-xs text-muted">{t.rationale}{t.opportunity ? ` From research: ${t.opportunity}.` : ''}</span></td>
        <td className="px-3 py-2">{INTENT[t.intent]}</td>
        <td className="px-3 py-2 text-muted">{t.searchVolume === null ? 'Unknown' : <span className="num text-ink">{t.searchVolume}</span>}</td>
        <td className="num px-3 py-2">{s.relevance}</td>
        <td className="num px-3 py-2">{s.intent}</td>
        <td className="num px-3 py-2">{s.feasibility}</td>
        <td className="num px-3 py-2">{s.conversion}</td>
        <td className="num px-3 py-2">{s.evidence}</td>
        <td className="px-3 py-2">{s.effort}</td>
        <td className="num px-3 py-2 font-semibold">{s.score}</td>
        <td className="px-3 py-2">
          <Can need="editor">
            <div className="flex flex-wrap justify-end gap-1">
              {!t.brief ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={brief} title={`One model call, at most NPR ${price.npr}`}>Write brief</button> : null}
              <button type="button" className="btn btn-quiet" onClick={() => status(t.status === 'planned' ? 'proposed' : 'planned')}>{t.status === 'planned' ? 'Unplan' : 'Plan'}</button>
              <button type="button" className="btn btn-quiet" onClick={() => status('dismissed')}>Dismiss</button>
            </div>
          </Can>
        </td>
      </tr>
      {t.brief ? (
        <tr>
          <td colSpan={11} className="bg-[color-mix(in_oklab,var(--theme-ink)_3%,transparent)] px-3 py-3">
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Brief: {t.brief.title}</h3>
                <div className="flex items-center gap-2">
                  {t.status === 'planned' ? <StatusBadge status="active" label="Planned" /> : null}
                  {t.brief.draftId ? <Link className="btn btn-secondary" href={`/app/b/${brandId}/studio/drafts/${t.brief.draftId}`}>Open in Studio</Link> : <Can need="editor"><button type="button" className="btn btn-primary" disabled={busy} onClick={() => studio(t.brief!.id)}>Send to Studio</button></Can>}
                </div>
              </div>
              <p className="text-sm text-muted">For {t.brief.audience}. Written from {t.factIds.length} approved {t.factIds.length === 1 ? 'fact' : 'facts'}; Studio checks every claim before it can go to Approve.</p>
              <ol className="grid gap-1 text-sm">
                {t.brief.sections.map((x) => (
                  <li key={x.heading}><span className="font-medium">{x.heading}</span>{x.points.length ? <ul className="list-disc pl-5 text-muted">{x.points.map((p) => <li key={p}>{p}</li>)}</ul> : null}</li>
                ))}
              </ol>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
