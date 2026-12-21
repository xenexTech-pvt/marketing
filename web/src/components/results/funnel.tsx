'use client';

import { useState } from 'react';
import { Async, Can, ReadOnlyNote, LiveStatus, MutationError, PageHeader, StateBlock, Time, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { count, npr, useAct, useFunnel, type Funnel } from './lib';
import { PeriodSelect } from './period';

const KINDS = [['leads', 'Leads'], ['customers', 'Customers'], ['orders', 'Orders'], ['revenue_npr', 'Revenue (NPR)']] as const;
const today = () => new Date().toISOString().slice(0, 10);

export function FunnelView() {
  const brandId = useBrandId()!;
  const [days, setDays] = useState(30);
  const q = useFunnel(brandId, days);
  return (
    <>
      <ReadOnlyNote need="editor" />
      <PageHeader
        title="Funnel and revenue"
        description="From people reached to money. Reach and clicks come from post numbers; leads, customers, orders and revenue are only what someone typed in, each with where it came from. Nothing is estimated."
        actions={<PeriodSelect days={days} onChange={setDays} />}
      />
      <Async q={q} what="the funnel" rows={5}>
        {(f) => (
          <div className="grid gap-6">
            <Steps f={f} />
            <Can need="editor"><EntryForm brandId={brandId} /></Can>
            <Entries f={f} brandId={brandId} />
          </div>
        )}
      </Async>
    </>
  );
}

function Steps({ f }: { f: Funnel }) {
  const nothing = f.steps.every((s) => s.value == null);
  if (nothing)
    return (
      <StateBlock state="empty" title="No funnel numbers yet">
        Reach and clicks appear once posts have numbers on the Overview. Type in leads, customers, orders or revenue below when you know them.
      </StateBlock>
    );
  return (
    <section className="grid gap-2" aria-label="Content to revenue">
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-6">
        {f.steps.map((s) => (
          <div key={s.key} className="panel grid gap-1 p-4">
            <dt className="text-sm text-muted">{s.label}</dt>
            <dd className="num text-2xl font-semibold">{s.value == null ? '–' : s.key === 'revenue_npr' ? npr(String(s.value)).replace(/\.00$/, '') : count(s.value)}</dd>
            <dd className="text-xs text-muted">{s.source === 'results' ? 'From post numbers' : s.value == null ? 'Nothing entered' : 'Typed in'}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">Orders from phone and in store are not all tracked. Treat the lower steps as a minimum.</p>
    </section>
  );
}

function EntryForm({ brandId }: { brandId: string }) {
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('leads');
  const [value, setValue] = useState('');
  const [day, setDay] = useState(today());
  const [note, setNote] = useState('');
  const add = useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/results/outcomes', { params: { path: { brandId } }, body: { kind, value: Number(value), day, note } })),
  );
  const valid = /^\d+$/.test(value.trim()) && note.trim() !== '' && day !== '';
  return (
    <form
      className="panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[10rem_8rem_10rem_minmax(0,1fr)_auto] lg:items-end"
      aria-label="Add a figure"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate(undefined, { onSuccess: () => { setValue(''); setNote(''); } });
      }}
    >
      <label className="field"><span className="label">Figure</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>{KINDS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      </label>
      <label className="field"><span className="label">Amount</span><input className="input num" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} /></label>
      <label className="field"><span className="label">Day</span><input className="input" type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></label>
      <label className="field"><span className="label">Where this came from</span><input className="input" value={note} maxLength={300} placeholder="Shop till, week of 14 Dec" onChange={(e) => setNote(e.target.value)} /></label>
      <button type="submit" className="btn btn-primary" disabled={!valid || add.isPending}>{add.isPending ? 'Saving…' : 'Add figure'}</button>
      <div className="sm:col-span-2 lg:col-span-5"><MutationError error={add.error} /><LiveStatus message={add.isSuccess ? 'Figure added.' : ''} /></div>
    </form>
  );
}

function Entries({ f, brandId }: { f: Funnel; brandId: string }) {
  const remove = useAct(brandId, (id: string) => unwrap(api.DELETE('/api/brands/{brandId}/results/outcomes/{id}', { params: { path: { brandId, id } } })));
  if (f.entries.length === 0) return <p className="text-sm text-muted">No figures typed in for this period.</p>;
  return (
    <section className="grid gap-2" aria-label="Typed-in figures">
      <h2 className="text-base font-semibold">Typed-in figures</h2>
      <MutationError error={remove.error} />
      <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted"><tr><th className="p-2">Day</th><th className="p-2">Figure</th><th className="p-2">Amount</th><th className="p-2">Source</th><th className="p-2"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {f.entries.map((o) => (
              <tr key={o.id} className="border-t border-line">
                <td className="p-2">{o.day}</td>
                <td className="p-2">{KINDS.find(([k]) => k === o.kind)![1]}{o.campaignName ? ` · ${o.campaignName}` : ''}</td>
                <td className="num p-2">{count(o.value)}</td>
                <td className="p-2 text-muted">{o.note} · {o.enteredBy} · <Time iso={o.createdAt} /></td>
                <td className="p-2"><Can need="editor"><button type="button" className="btn btn-quiet" disabled={remove.isPending} onClick={() => remove.mutate(o.id)}>Delete<span className="sr-only"> {o.kind} {o.value} on {o.day}</span></button></Can></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
