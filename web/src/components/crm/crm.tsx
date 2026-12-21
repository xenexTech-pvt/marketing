'use client';

import { Download, Plus, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Async, Can, MutationError, PageHeader, ReadOnlyNote, StateBlock, useBrandId, useMe } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { Chip, ConsentChips, SlaChip, StageChip } from './chips';
import { ContactDetail } from './detail';
import { ImportPanel } from './import';
import { actions, SOURCE_LABEL, STAGES, useAct, useList, type Stage } from './lib';

export function Crm() {
  const brandId = useBrandId()!;
  const [stage, setStage] = useState<Stage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const q = useList(brandId, stage);
  const exp = useAct(brandId, async () => {
    const r = await unwrap(api.GET('/api/brands/{brandId}/crm/export', { params: { path: { brandId } } }));
    const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: r.filename });
    link.click();
    URL.revokeObjectURL(url);
  });

  return (
    <>
      <PageHeader
        title="CRM and leads"
        description="Who showed interest, where they came from, whether we may contact them, and what happens next."
        actions={
          <>
            <Can need="owner"><button type="button" className="btn btn-secondary" disabled={exp.isPending} onClick={() => exp.mutate()}><Download className="size-4" aria-hidden /> Export CSV</button></Can>
            <Can need="editor">
              <button type="button" className="btn btn-secondary" onClick={() => { setImporting(!importing); setAdding(false); }}><Upload className="size-4" aria-hidden /> Import CSV</button>
              <button type="button" className="btn btn-primary" onClick={() => { setAdding(!adding); setImporting(false); }}><Plus className="size-4" aria-hidden /> Add lead</button>
            </Can>
          </>
        }
      />
      <ReadOnlyNote need="editor" />
      <MutationError error={exp.error} />
      <Async q={q} what="leads">
        {(list) => (
          <div className="grid gap-6">
            {list.counts.breached ? <Breach brandId={brandId} list={list} onPick={setSelected} /> : null}
            {importing ? <ImportPanel brandId={brandId} onClose={() => setImporting(false)} /> : null}
            {adding ? <AddLead brandId={brandId} onDone={(id) => { setAdding(false); setSelected(id); }} /> : null}
            <dl className="flex flex-wrap gap-2" aria-label="Leads by stage">
              {STAGES.filter(([s]) => s !== 'disqualified').map(([s, label]) => (
                <div key={s} className="panel flex min-w-[6.5rem] flex-1 flex-col px-3 py-2"><dt className="text-xs text-muted">{label}</dt><dd className="num text-xl font-semibold">{list.counts.stages[s] ?? 0}</dd></div>
              ))}
            </dl>
            <Candidates brandId={brandId} list={list} onOpen={setSelected} />
            <div role="tablist" aria-label="Stage" className="flex flex-wrap gap-1">
              <button type="button" role="tab" aria-selected={stage === null} className={`btn ${stage === null ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setStage(null)}>All</button>
              {STAGES.map(([s, label]) => <button key={s} type="button" role="tab" aria-selected={stage === s} className={`btn ${stage === s ? 'btn-primary' : 'btn-quiet'}`} onClick={() => { setStage(s); setSelected(null); }}>{label}</button>)}
            </div>
            {list.contacts.length === 0 ? (
              <StateBlock state="empty" title="No leads yet">Leads arrive from forms, WhatsApp and the inbox. Each one needs a source and a consent record. Nothing here is sample data: empty means no real records exist yet.</StateBlock>
            ) : (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
                <div className="panel overflow-x-auto">
                  <table className="w-full min-w-[40rem] text-sm">
                    <caption className="sr-only">Leads</caption>
                    <thead><tr className="text-left text-xs text-muted">{['Lead', 'Source', 'Stage', 'Consent', 'Owner', 'SLA', 'Next action'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-line">
                      {list.contacts.map((c) => (
                        <tr key={c.id} className={selected === c.id ? 'bg-[color-mix(in_oklab,var(--theme-brand)_8%,transparent)]' : ''}>
                          <th scope="row" className="px-3 py-2 text-left font-medium"><button type="button" className="text-left underline-offset-2 hover:underline" aria-current={selected === c.id} onClick={() => setSelected(c.id)}>{c.name}</button> <span className="num text-xs text-muted">{c.score}</span></th>
                          <td className="px-3 py-2">{c.sourceDetail ?? SOURCE_LABEL[c.source]}</td>
                          <td className="px-3 py-2"><StageChip stage={c.stage} /></td>
                          <td className="px-3 py-2"><ConsentChips consent={c.consent} /></td>
                          <td className="px-3 py-2">{c.assignee ?? <Chip tone="danger">Unassigned</Chip>}</td>
                          <td className="px-3 py-2"><SlaChip sla={c.sla} /></td>
                          <td className="px-3 py-2">{c.nextAction ?? <span className="text-muted">None</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {selected ? <ContactDetail brandId={brandId} id={selected} tz={list.timezone} /> : <StateBlock state="empty" size="inline" title="Pick a lead">Choose one to see its consent, score, notes and timeline.</StateBlock>}
              </div>
            )}
          </div>
        )}
      </Async>
    </>
  );
}

function Breach({ brandId, list, onPick }: { brandId: string; list: Schemas['CrmList']; onPick: (id: string) => void }) {
  const me = useMe().data?.user.name;
  const late = list.contacts.find((c) => c.sla.state === 'breach');
  const act = useAct(brandId, (id: string) => actions(brandId, id).assign(me ?? null));
  return (
    <div role="alert" className="panel flex flex-wrap items-center justify-between gap-3 border-danger p-3 text-sm">
      <p><strong>{list.counts.breached === 1 ? '1 lead has' : `${list.counts.breached} leads have`} had no owner for more than 2 hours.</strong> The lead SLA is 2 hours.</p>
      <Can need="editor">
        {late && me ? <button type="button" className="btn btn-primary" disabled={act.isPending} onClick={() => { act.mutate(late.id); onPick(late.id); }}>Assign now</button> : null}
      </Can>
    </div>
  );
}

function Candidates({ brandId, list, onOpen }: { brandId: string; list: Schemas['CrmList']; onOpen: (id: string) => void }) {
  const act = useAct(brandId, (inboxItemId: string) => unwrap(api.POST('/api/brands/{brandId}/crm/contacts/from-inbox', { params: { path: { brandId } }, body: { inboxItemId } })));
  if (list.candidates.length === 0) return null;
  return (
    <section aria-labelledby="cand-h" className="panel grid gap-2 p-4">
      <h2 id="cand-h" className="font-semibold">Inbox leads to convert ({list.candidates.length})</h2>
      <p className="hint">The inbox classified these as leads. Converting one makes a contact with no consent yet.</p>
      <MutationError error={act.error} />
      <ul className="divide-y divide-line">
        {list.candidates.map((c) => (
          <li key={c.inboxItemId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0"><strong>{c.authorName}</strong> <span className="text-muted">on {c.platform}</span><span className="line-clamp-1 text-muted">{c.body}</span></span>
            <Can need="editor"><button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => act.mutate(c.inboxItemId, { onSuccess: (d) => onOpen(d.contact.id) })}>Convert to contact</button></Can>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddLead({ brandId, onDone }: { brandId: string; onDone: (id: string) => void }) {
  const act = useAct(brandId, (b: Schemas['CrmNewContact']) => unwrap(api.POST('/api/brands/{brandId}/crm/contacts', { params: { path: { brandId } }, body: b })));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim() || null;
    act.mutate({ name: String(f.get('name')), email: v('email'), phone: v('phone'), source: f.get('source') as 'manual' | 'form', sourceDetail: v('sourceDetail'), intent: v('intent') }, { onSuccess: (d) => onDone(d.contact.id) });
  };
  return (
    <form aria-label="Add lead" className="panel grid gap-3 p-4" onSubmit={submit}>
      <h2 className="font-semibold">Add a lead</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="field"><span className="label">Name</span><input name="name" className="input" required maxLength={120} /></label>
        <label className="field"><span className="label">Source</span><select name="source" className="input"><option value="manual">Added by hand</option><option value="form">Form</option></select></label>
        <label className="field"><span className="label">Email</span><input name="email" type="email" className="input" maxLength={254} /></label>
        <label className="field"><span className="label">Phone</span><input name="phone" type="tel" className="input" maxLength={32} /></label>
        <label className="field"><span className="label">Which form or post</span><input name="sourceDetail" className="input" maxLength={120} placeholder="Winter landing form" /></label>
        <label className="field"><span className="label">Interest</span><input name="intent" className="input" maxLength={300} placeholder="Asking about gift boxes" /></label>
      </div>
      <p className="hint">An email or phone that already belongs to a contact is refused, so nobody is added twice.</p>
      <MutationError error={act.error} />
      <button type="submit" className="btn btn-primary justify-self-start" disabled={act.isPending}>Add lead</button>
    </form>
  );
}
