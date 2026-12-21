'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Async, Can, MutationError, PageHeader, ReadOnlyNote, StateBlock, StatusBadge, useBrandId } from '@/components/app';
import { JourneyDetail } from './detail';
import { Suppressions } from './suppressions';
import { actions, triggerText, useAct, useList, type Journey } from './lib';

export function Journeys() {
  const brandId = useBrandId()!;
  const q = useList(brandId);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <PageHeader
        title="Journeys"
        description="Automated email follow-up that only reaches people who agreed to hear from us. Every email is approved first, every send checks consent, and nothing starts until an Approver starts it."
        actions={
          <Can need="editor">
            <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> New journey</button>
          </Can>
        }
      />
      <ReadOnlyNote need="editor" />
      {adding ? <NewJourney brandId={brandId} onDone={(id) => { setAdding(false); if (id) setSelected(id); }} /> : null}
      <Async q={q} what="journeys">
        {(list) => (
          <div className="grid gap-6">
            {list.journeys.length === 0 ? (
              <StateBlock state="empty" title="No journeys yet">
                Start from the lead welcome template. A journey cannot start without a consent record for the people it emails. Nothing here is sample data: empty means no real journey exists yet.
              </StateBlock>
            ) : (
              <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
                <ul aria-label={`Journeys (${list.journeys.length})`} className="panel divide-y divide-line overflow-hidden">
                  {list.journeys.map((j) => <Row key={j.id} j={j} on={selected === j.id} pick={() => setSelected(j.id)} />)}
                </ul>
                {selected ? <JourneyDetail brandId={brandId} id={selected} /> : (
                  <StateBlock state="empty" size="inline" title="Pick a journey">Choose one on the left to see its steps, its emails and the check before it starts.</StateBlock>
                )}
              </div>
            )}
            <Suppressions brandId={brandId} />
          </div>
        )}
      </Async>
    </>
  );
}

const Row = ({ j, on, pick }: { j: Journey; on: boolean; pick: () => void }) => (
  <li>
    <button type="button" aria-current={on} onClick={pick} className={`grid w-full gap-1 px-3 py-2.5 text-left ${on ? 'bg-[color-mix(in_oklab,var(--theme-brand)_8%,transparent)]' : ''}`}>
      <span className="flex items-center justify-between gap-2 text-sm font-semibold">{j.name} <StatusBadge status={j.state} /></span>
      <span className="text-sm text-muted">{triggerText(j.trigger)}</span>
      <span className="text-xs text-muted">{j.metrics.sent} sent · {j.metrics.refused} refused · {j.metrics.optOuts} opt-outs</span>
    </button>
  </li>
);

function NewJourney({ brandId, onDone }: { brandId: string; onDone: (id?: string) => void }) {
  const [name, setName] = useState('Welcome journey: new lead');
  const [stage, setStage] = useState('new');
  const create = useAct(brandId, () => actions(brandId).create({ name, trigger: { type: 'stage', stage }, from: 'lead-welcome' }));
  return (
    <form className="panel mb-6 grid gap-3 p-4" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined, { onSuccess: (j) => onDone(j.id) }); }}>
      <h2 className="text-base font-semibold">New journey</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="field"><span className="label">Name</span><input className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span className="label">Starts when a lead enters the stage</span><input className="input" required maxLength={60} value={stage} onChange={(e) => setStage(e.target.value)} /></label>
      </div>
      <p className="text-sm text-muted">It starts paused, with a welcome email that needs approval before anything can send.</p>
      <MutationError error={create.error} />
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create journey'}</button>
        <button type="button" className="btn btn-quiet" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}
