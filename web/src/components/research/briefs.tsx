'use client';

import { useId, useState } from 'react';
import { Async, MutationError, PageHeader, StateBlock, useBrandId, Can, ReadOnlyNote } from '@/components/app';
import { StatusBadge } from '@/components/app/status-badge';
import { api, unwrap } from '@/lib/api/client';
import { BriefDetail } from './brief-detail';
import { useAct, useBriefs, type Brief } from './lib';

const FRESHNESS = [3, 6, 12, 24];

/** Research briefs: a question with a budget cap, priced first; its findings, source register and limits are on the brief. */
export function Briefs() {
  const brandId = useBrandId()!;
  const q = useBriefs(brandId);
  const [picked, setPicked] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const create = useAct(brandId, (body: { question: string; scope: string; budgetCapNpr: number; freshnessMonths: number }) =>
    unwrap(api.POST('/api/brands/{brandId}/research/briefs', { params: { path: { brandId } }, body })),
  );
  const newBrief = <Can need="editor"><button type="button" className="btn btn-primary" onClick={() => setWriting(true)} disabled={writing}>New research brief</button></Can>;

  return (
    <>
      <PageHeader
        title="Research workspace"
        description="A question, the evidence found, and how far to trust it. Findings always point back to dated sources."
        actions={newBrief}
      />
      <ReadOnlyNote need="editor" />
      {writing ? (
        <BriefForm
          pending={create.isPending}
          error={create.error}
          onCancel={() => { setWriting(false); create.reset(); }}
          onSubmit={(v) => create.mutate(v, { onSuccess: (b) => { setPicked(b.id); setWriting(false); } })}
        />
      ) : null}
      <Async q={q} what="research briefs">
        {(list) => {
          if (list.length === 0)
            return writing ? null : (
              <StateBlock state="empty" title="No research yet" action={newBrief}>
                Ask a question. Prachaar will answer it from your approved facts and what it has collected about competitors, rate each source and list what it could not find. Nothing is sent to a model until you confirm the cost.
              </StateBlock>
            );
          const current = list.find((b) => b.id === picked) ?? list[0]!;
          return (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
              <nav aria-label="Research briefs">
                <ul className="grid gap-2">
                  {list.map((b) => <li key={b.id}><BriefRow brief={b} current={b.id === current.id} onPick={() => setPicked(b.id)} /></li>)}
                </ul>
              </nav>
              <BriefDetail brandId={brandId} brief={current} />
            </div>
          );
        }}
      </Async>
    </>
  );
}

function BriefRow({ brief, current, onPick }: { brief: Brief; current: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-current={current ? 'true' : undefined} onClick={onPick} className={`panel grid w-full gap-1.5 p-3 text-left ${current ? 'border-brand' : ''}`}>
      <span className="line-clamp-3 text-sm font-medium [overflow-wrap:anywhere]">{brief.question}</span>
      <StatusBadge status={brief.state} />
    </button>
  );
}

function BriefForm({ onSubmit, onCancel, pending, error }: { onSubmit: (v: { question: string; scope: string; budgetCapNpr: number; freshnessMonths: number }) => void; onCancel: () => void; pending: boolean; error: Error | null }) {
  const id = useId();
  const [question, setQuestion] = useState('');
  const [scope, setScope] = useState('');
  const [cap, setCap] = useState('300');
  const [months, setMonths] = useState(6);
  const capNum = Number(cap);
  const bad = question.trim().length < 5 ? 'Write the question in at least 5 characters.' : !(capNum > 0) ? 'The budget cap must be more than 0.' : '';
  return (
    <form
      aria-label="New research brief"
      className="panel mb-6 grid gap-4 p-5"
      onSubmit={(e) => { e.preventDefault(); if (!bad) onSubmit({ question: question.trim(), scope: scope.trim(), budgetCapNpr: capNum, freshnessMonths: months }); }}
    >
      <div className="field">
        <label htmlFor={`${id}-q`} className="label">Question</label>
        <textarea id={`${id}-q`} className="input" rows={3} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-s`} className="label">Scope (optional)</label>
        <textarea id={`${id}-s`} className="input" rows={2} maxLength={1000} value={scope} onChange={(e) => setScope(e.target.value)} aria-describedby={`${id}-sh`} />
        <p id={`${id}-sh`} className="text-sm text-muted">Where, who or what the answer should cover.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label htmlFor={`${id}-c`} className="label">Budget cap (NPR)</label>
          <input id={`${id}-c`} className="input" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} aria-describedby={`${id}-ch`} />
          <p id={`${id}-ch`} className="text-sm text-muted">The run is priced first. A price above the cap is refused.</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-f`} className="label">Freshness</label>
          <select id={`${id}-f`} className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {FRESHNESS.map((m) => <option key={m} value={m}>Sources from the last {m} months</option>)}
          </select>
        </div>
      </div>
      {bad && question ? <p className="text-sm text-danger" role="alert">{bad}</p> : null}
      <MutationError error={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={pending || !!bad}>{pending ? 'Pricing…' : 'Price this research'}</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
