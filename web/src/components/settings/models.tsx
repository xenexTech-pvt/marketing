'use client';

import { useState } from 'react';
import { Async, Can, ReadOnlyNote, useCan, MoneyText, MutationError, PageHeader, StatusBadge, useAct, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { root, useModels, type ModelInfo, type ModelsView } from './lib';

type Task = ModelsView['tasks'][number];

export function Models() {
  const brandId = useBrandId()!;
  const q = useModels(brandId);
  return (
    <>
      <PageHeader title="Models" description="Which model does which work for this brand, at what price. Keys live on the server: this screen shows only whether each one is present." />
      <Async q={q} what="models" rows={4}>{(v) => <Body brandId={brandId} v={v} />}</Async>
    </>
  );
}

function Body({ brandId, v }: { brandId: string; v: ModelsView }) {
  const used = v.cap.cap.npr === '0.00' ? 0 : Math.min(100, (Number(v.cap.spent.npr) * 100) / Number(v.cap.cap.npr));
  return (
    <div className="grid gap-6">
      <ReadOnlyNote need="owner" />
      <section className="panel grid gap-3 p-4" aria-labelledby="tasks-h">
        <h2 id="tasks-h" className="text-lg font-semibold">Model for each task</h2>
        <ul className="grid gap-4">{v.tasks.map((t) => <li key={t.task}><TaskRow brandId={brandId} t={t} models={v.models} /></li>)}</ul>
      </section>

      <section className="panel grid gap-3 p-4" aria-labelledby="cap-h">
        <h2 id="cap-h" className="text-lg font-semibold">Monthly cap</h2>
        <p className="text-sm text-muted">
          One cap for the whole account, shared by every brand and every model below. {v.cap.source === 'owner' ? <>An Owner set it; clearing it returns to the server's NPR {v.cap.serverDefault} (<code>AI_MONTHLY_CAP_NPR</code>).</> : <>It is the server's default (<code>AI_MONTHLY_CAP_NPR</code>) until an Owner sets one.</>} The Cost screen shows where the money went.
        </p>
        <CapEditor brandId={brandId} v={v} />
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div><dt className="text-muted">Spent this month</dt><dd className="font-semibold"><MoneyText value={v.cap.spent} /></dd></div>
          <div><dt className="text-muted">Left</dt><dd className="font-semibold"><MoneyText value={v.cap.remaining} /></dd></div>
          <div><dt className="text-muted">Cap</dt><dd className="font-semibold"><MoneyText value={v.cap.cap} /></dd></div>
        </dl>
        <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Share of the monthly cap used" aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-brand" style={{ width: `${used}%` }} />
        </div>
      </section>

      <ModelTable title="Text models" models={v.models.filter((m) => m.kind === 'text')} unit="Per 1M tokens, in / out" />
      <ModelTable title="Picture models" models={v.models.filter((m) => m.kind === 'image')} unit="Per picture" />
    </div>
  );
}

function CapEditor({ brandId, v }: { brandId: string; v: ModelsView }) {
  const [text, setText] = useState(v.cap.source === 'owner' ? v.cap.cap.npr : '');
  const save = useAct(root(brandId), (cap: string | null) => unwrap(api.PUT('/api/brands/{brandId}/settings/cap', { params: { path: { brandId } }, body: { capNpr: cap } })));
  const valid = /^\d{1,10}(\.\d{1,2})?$/.test(text);
  return (
    <Can need="owner">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(text); }}>
        <label className="grid gap-1 text-xs text-muted">
          <span>Monthly cap in NPR</span>
          <input className="input w-40" inputMode="decimal" value={text} placeholder={v.cap.serverDefault} aria-invalid={text !== '' && !valid} onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={!valid || save.isPending}>Save cap</button>
        {v.cap.source === 'owner' ? <button type="button" className="btn btn-secondary" disabled={save.isPending} onClick={() => { setText(''); save.mutate(null); }}>Use the server default</button> : null}
        <MutationError error={save.error} />
      </form>
    </Can>
  );
}

function TaskRow({ brandId, t, models }: { brandId: string; t: Task; models: ModelInfo[] }) {
  const options = models.filter((m) => (t.task === 'images' ? m.kind === 'image' : m.kind === 'text'));
  const save = useAct(root(brandId), (model: string | null) => unwrap(api.PUT('/api/brands/{brandId}/settings/models', { params: { path: { brandId } }, body: { task: t.task, model } })));
  const id = `task-${t.task}`;
  const owner = useCan('owner');
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="label">{t.label}</label>
        <span className="text-xs text-muted">{t.effective ? <>Runs on <span className="font-mono">{t.effective}</span>{t.usingDefault ? ' (server model)' : ''}</> : 'No model can run this: set one up on the server'}</span>
      </div>
      <select id={id} className="input" value={t.choice ?? ''} disabled={save.isPending || !owner} onChange={(e) => save.mutate(e.target.value || null)}>
        <option value="">Server model</option>
        {options.map((m) => <option key={m.id} value={m.id} disabled={!m.configured}>{m.id}{m.configured ? '' : ' (key missing)'}</option>)}
      </select>
      <p className="hint">{t.description}</p>
      {t.fallback ? <p role="status" className="text-xs text-danger" data-fallback={t.task}>{t.fallback}</p> : null}
      <MutationError error={save.error} />
    </div>
  );
}

function ModelTable({ title, models, unit }: { title: string; models: ModelInfo[]; unit: string }) {
  return (
    <section className="panel grid min-w-0 gap-3 p-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              {['Model', unit, 'Licence', 'Key'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <tr key={m.id} className="border-b border-line align-top last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-medium"><span className="font-mono text-xs">{m.id}</span>{m.serverDefault ? <span className="ml-2 text-xs text-muted">server default</span> : null}</th>
                <td className="num py-2 pr-3">{m.price.output ? <>USD {m.price.input.usd} / {m.price.output.usd}</> : <>USD {m.price.input.usd}</>}<span className="sr-only"> (NPR {m.price.input.npr})</span></td>
                <td className="py-2 pr-3 text-muted">{m.licence}</td>
                <td className="py-2 pr-3"><StatusBadge status={m.configured ? 'active' : 'draft'} label={m.configured ? 'Present' : 'Missing'} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
