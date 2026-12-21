'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Async, Can, LiveStatus, MutationError, PageHeader, ReadOnlyNote, StateBlock, StatusBadge, useBrandId, WriteScope } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { nprText } from '@/lib/money';
import { useAct, useStrategy, type Kpi, type Strategy, type StrategyInput } from './lib';

const ROLES: { value: Kpi['role']; label: string }[] = [
  { value: 'goal', label: 'Business goal' }, { value: 'kpi', label: 'KPI' }, { value: 'primary', label: 'Primary KPI' }, { value: 'guardrail', label: 'Guardrail' },
];
const AMOUNT = /^\d+(\.\d{1,2})?$/;
const lines = (xs: string[]) => xs.join('\n');
const unlines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const orNull = (s: string) => (s.trim() === '' ? null : s.trim());
const newId = () => `k${Math.random().toString(36).slice(2, 9)}`;
const num = (s: string | null) => (s === null ? null : Number(s).toFixed(2));

type Form = { goal: string; goalOwner: string; startsOn: string; endsOn: string; kpis: Kpi[]; category: string; promise: string; differentiators: string; prohibitedClaims: string;
  offer: string; offerTerms: string; marginFloorPct: string; totalBudgetNpr: string; paidMediaNpr: string; aiCapNpr: string };

const fromStrategy = (s: Strategy | null): Form => ({
  goal: s?.goal ?? '', goalOwner: s?.goalOwner ?? '', startsOn: s?.startsOn ?? '', endsOn: s?.endsOn ?? '', kpis: s?.kpis ?? [],
  category: s?.category ?? '', promise: s?.promise ?? '', differentiators: lines(s?.differentiators ?? []), prohibitedClaims: lines(s?.prohibitedClaims ?? []),
  offer: s?.offer ?? '', offerTerms: s?.offerTerms ?? '', marginFloorPct: s?.marginFloorPct ?? '', totalBudgetNpr: s?.totalBudgetNpr ?? '', paidMediaNpr: s?.paidMediaNpr ?? '', aiCapNpr: s?.aiCapNpr ?? '',
});
const toInput = (f: Form): StrategyInput => ({
  goal: f.goal, goalOwner: f.goalOwner, startsOn: orNull(f.startsOn), endsOn: orNull(f.endsOn), kpis: f.kpis,
  category: f.category, promise: f.promise, differentiators: unlines(f.differentiators), prohibitedClaims: unlines(f.prohibitedClaims),
  offer: f.offer, offerTerms: f.offerTerms, marginFloorPct: orNull(f.marginFloorPct), totalBudgetNpr: orNull(f.totalBudgetNpr), paidMediaNpr: orNull(f.paidMediaNpr), aiCapNpr: orNull(f.aiCapNpr),
});

const depth = (kpis: Kpi[], k: Kpi): number => { let d = 0; for (let p = k.parentId; p; d++) p = kpis.find((x) => x.id === p)?.parentId ?? null; return d; };

export function StrategyView() {
  const brandId = useBrandId()!;
  const q = useStrategy(brandId);
  return (
    <>
      <PageHeader title="Strategy" description="Business goal to KPI tree to positioning, offer and budget. Campaign briefs start from an approved plan." />
      <ReadOnlyNote need="owner" />
      <Async q={q} what="strategy">{({ strategy }) => <Inner key={strategy?.id ?? 'none'} brandId={brandId} s={strategy} />}</Async>
    </>
  );
}

function Inner({ brandId, s }: { brandId: string; s: Strategy | null }) {
  const [started, setStarted] = useState(false);
  if (!s && !started)
    return (
      <StateBlock state="empty" title="No objectives set" action={<Can need="owner"><button type="button" className="btn btn-primary" onClick={() => setStarted(true)}>Set the first objective</button></Can>}>
        Start with one business goal and its measurable target. Nothing here is sample data.
      </StateBlock>
    );
  return <Editor brandId={brandId} s={s} />;
}

function Editor({ brandId, s }: { brandId: string; s: Strategy | null }) {
  const [f, setF] = useState<Form>(() => fromStrategy(s));
  const saved = fromStrategy(s);
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);
  const save = useAct(brandId, () => unwrap(api.PUT('/api/brands/{brandId}/plan/strategy', { params: { path: { brandId } }, body: toInput(f) })));
  const approve = useAct(brandId, (version: number) => unwrap(api.POST('/api/brands/{brandId}/plan/strategy/approve', { params: { path: { brandId } }, body: { version } })));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const setKpi = (id: string, patch: Partial<Kpi>) => set('kpis', f.kpis.map((k) => (k.id === id ? { ...k, ...patch } : k)));
  const removeKpi = (id: string) => {
    const gone = f.kpis.find((k) => k.id === id)!;
    set('kpis', f.kpis.filter((k) => k.id !== id).map((k) => (k.parentId === id ? { ...k, parentId: gone.parentId } : k)));
  };

  const bad = [f.totalBudgetNpr, f.paidMediaNpr, f.aiCapNpr].some((v) => v !== '' && !AMOUNT.test(v))
    || (f.marginFloorPct !== '' && !(/^\d{1,3}(\.\d{1,2})?$/.test(f.marginFloorPct) && Number(f.marginFloorPct) <= 100))
    || (f.startsOn && f.endsOn && f.endsOn < f.startsOn) || f.kpis.some((k) => !k.name.trim());
  const sum = Number(f.paidMediaNpr || 0) + Number(f.aiCapNpr || 0);
  const over = f.totalBudgetNpr !== '' && sum > Number(f.totalBudgetNpr);
  const noTotal = f.totalBudgetNpr === '' && (f.paidMediaNpr !== '' || f.aiCapNpr !== '');
  const budgetEdit = !!s && s.status === 'approved' && (num(orNull(f.totalBudgetNpr)) !== num(s.totalBudgetNpr) || num(orNull(f.paidMediaNpr)) !== num(s.paidMediaNpr) || num(orNull(f.aiCapNpr)) !== num(s.aiCapNpr));
  // The server's form of what was saved (trimmed, money to two places) becomes the form, so it is not left looking unsaved.
  const doSave = () => save.mutate(undefined, { onSuccess: (r) => setF(fromStrategy(r)) });

  return (
    <div className="grid gap-6">
      {s?.budgetChange ? (
        <div role="alert" className="panel border-danger/40 p-4 text-sm font-medium">
          Budget changed from {s.budgetChange.from ? nprText(s.budgetChange.from) : 'not set'} to {s.budgetChange.to ? nprText(s.budgetChange.to) : 'not set'} after approval. The plan is back to draft and tasks that spend are paused until it is approved again.
        </div>
      ) : null}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <WriteScope need="owner" quiet><form id="strategy-form" aria-label="Strategy" className="grid gap-6" onSubmit={(e) => { e.preventDefault(); doSave(); }}>
          <section aria-labelledby="kpi-h" className="panel grid gap-4 p-5">
            <h2 id="kpi-h" className="text-lg font-semibold">Objective and KPI tree</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="field sm:col-span-2"><label htmlFor="s-goal" className="label">Business goal</label>
                <input id="s-goal" className="input" maxLength={300} value={f.goal} onChange={(e) => set('goal', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-owner" className="label">Owner</label>
                <input id="s-owner" className="input" maxLength={120} value={f.goalOwner} onChange={(e) => set('goalOwner', e.target.value)} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="field"><label htmlFor="s-start" className="label">From</label>
                  <input id="s-start" type="date" className="input" value={f.startsOn} onChange={(e) => set('startsOn', e.target.value)} /></div>
                <div className="field"><label htmlFor="s-end" className="label">To</label>
                  <input id="s-end" type="date" className="input" value={f.endsOn} onChange={(e) => set('endsOn', e.target.value)} /></div>
              </div>
            </div>
            {f.kpis.length === 0 ? <p className="text-sm text-muted">No rows yet. Add the goal, then the KPIs that move it.</p> : (
              <ol aria-label="KPI tree" className="grid gap-3">
                {f.kpis.map((k, n) => (
                  <li key={k.id} style={{ marginLeft: `${Math.min(depth(f.kpis, k), 3) * 1.5}rem` }} className="grid gap-2 rounded-md border border-line p-3">
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                      <div className="field"><label htmlFor={`k-name-${k.id}`} className="label">Row {n + 1} name</label>
                        <input id={`k-name-${k.id}`} className="input" maxLength={200} value={k.name} onChange={(e) => setKpi(k.id, { name: e.target.value })} /></div>
                      <div className="field"><label htmlFor={`k-target-${k.id}`} className="label">Target<span className="sr-only"> of row {n + 1}</span></label>
                        <input id={`k-target-${k.id}`} className="input" maxLength={100} value={k.target} onChange={(e) => setKpi(k.id, { target: e.target.value })} /></div>
                      <div className="field"><label htmlFor={`k-base-${k.id}`} className="label">Baseline<span className="sr-only"> of row {n + 1}</span></label>
                        <input id={`k-base-${k.id}`} className="input" maxLength={100} value={k.baseline ?? ''} onChange={(e) => setKpi(k.id, { baseline: e.target.value || null })} /></div>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
                      <div className="field"><label htmlFor={`k-role-${k.id}`} className="label">Kind<span className="sr-only"> of row {n + 1}</span></label>
                        <select id={`k-role-${k.id}`} className="input" value={k.role} onChange={(e) => setKpi(k.id, { role: e.target.value as Kpi['role'], ...(e.target.value === 'goal' ? { parentId: null } : {}) })}>
                          {ROLES.map((r) => <option key={r.value} value={r.value} disabled={r.value === 'primary' && f.kpis.some((x) => x.role === 'primary' && x.id !== k.id)}>{r.label}</option>)}
                        </select></div>
                      <div className="field"><label htmlFor={`k-parent-${k.id}`} className="label">Sits under<span className="sr-only"> row {n + 1}</span></label>
                        <select id={`k-parent-${k.id}`} className="input" value={k.parentId ?? ''} disabled={k.role === 'goal'} onChange={(e) => setKpi(k.id, { parentId: e.target.value || null })}>
                          <option value="">Top level</option>
                          {f.kpis.slice(0, n).map((x) => <option key={x.id} value={x.id}>{x.name || 'Unnamed row'}</option>)}
                        </select></div>
                      <div className="field"><label htmlFor={`k-note-${k.id}`} className="label">Note<span className="sr-only"> on row {n + 1}</span></label>
                        <input id={`k-note-${k.id}`} className="input" maxLength={300} value={k.note} onChange={(e) => setKpi(k.id, { note: e.target.value })} /></div>
                    </div>
                    <Can need="owner"><button type="button" className="btn btn-quiet justify-self-start" onClick={() => removeKpi(k.id)}>Remove<span className="sr-only"> row {n + 1}{k.name ? `, ${k.name}` : ''}</span></button></Can>
                  </li>
                ))}
              </ol>
            )}
            <Can need="owner"><button type="button" className="btn btn-secondary justify-self-start" disabled={f.kpis.length >= 40}
              onClick={() => set('kpis', [...f.kpis, { id: newId(), parentId: f.kpis.find((k) => k.role === 'goal')?.id ?? null, name: '', target: '', baseline: null, note: '', role: f.kpis.length ? 'kpi' : 'goal' }])}>
              Add a row
            </button></Can>
          </section>

          <section aria-labelledby="pos-h" className="panel grid gap-4 p-5">
            <h2 id="pos-h" className="text-lg font-semibold">Positioning</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="field"><label htmlFor="s-cat" className="label">Category</label>
                <input id="s-cat" className="input" maxLength={200} value={f.category} onChange={(e) => set('category', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-promise" className="label">Promise</label>
                <textarea id="s-promise" rows={3} maxLength={500} className="input h-auto py-2" value={f.promise} onChange={(e) => set('promise', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-diff" className="label">Differentiators (one per line)</label>
                <textarea id="s-diff" rows={4} className="input h-auto py-2" value={f.differentiators} onChange={(e) => set('differentiators', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-claims" className="label">Prohibited claims (one per line)</label>
                <textarea id="s-claims" rows={4} className="input h-auto py-2" value={f.prohibitedClaims} onChange={(e) => set('prohibitedClaims', e.target.value)} /></div>
            </div>
          </section>

          <section aria-labelledby="off-h" className="panel grid gap-4 p-5">
            <h2 id="off-h" className="text-lg font-semibold">Offer and budget</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="field"><label htmlFor="s-offer" className="label">Offer</label>
                <input id="s-offer" className="input" maxLength={300} value={f.offer} onChange={(e) => set('offer', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-terms" className="label">Terms</label>
                <input id="s-terms" className="input" maxLength={300} value={f.offerTerms} onChange={(e) => set('offerTerms', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-margin" className="label">Margin floor (%)</label>
                <input id="s-margin" inputMode="decimal" className="input" value={f.marginFloorPct} onChange={(e) => set('marginFloorPct', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-total" className="label">Total marketing budget (NPR)</label>
                <input id="s-total" inputMode="decimal" className="input" value={f.totalBudgetNpr} onChange={(e) => set('totalBudgetNpr', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-paid" className="label">Paid media (NPR)</label>
                <input id="s-paid" inputMode="decimal" className="input" value={f.paidMediaNpr} onChange={(e) => set('paidMediaNpr', e.target.value)} /></div>
              <div className="field"><label htmlFor="s-ai" className="label">AI and API cap (NPR)</label>
                <input id="s-ai" inputMode="decimal" className="input" value={f.aiCapNpr} onChange={(e) => set('aiCapNpr', e.target.value)} /></div>
            </div>
            {over ? <p role="alert" className="text-sm text-danger">Paid media and the AI cap together are more than the total budget.</p> : null}
            {noTotal ? <p role="alert" className="text-sm text-danger">Set the total marketing budget first.</p> : null}
            {budgetEdit ? <p role="status" className="text-sm font-medium">Saving a new budget sends the approved plan back to draft. It must be approved again before tasks that spend can run.</p> : null}
          </section>
          <MutationError error={save.error} />
          <div className="flex flex-wrap items-center gap-3">
            <Can need="owner"><button type="submit" className="btn btn-primary" disabled={save.isPending || !dirty || !!bad || over || noTotal}>{save.isPending ? 'Saving…' : 'Save strategy'}</button></Can>
            {dirty ? <span className="text-sm text-muted">Unsaved changes</span> : null}
          </div>
          <LiveStatus message={save.isSuccess && !dirty ? 'Strategy saved.' : ''} />
        </form></WriteScope>

        <aside aria-label="Approval" className="panel grid content-start gap-3 p-5">
          <h2 className="text-lg font-semibold">Approval</h2>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={s?.status ?? 'draft'} />
            {s ? <span className="text-sm text-muted">Revision {s.version}</span> : <span className="text-sm text-muted">Not saved yet</span>}
          </div>
          <p className="text-sm text-muted">
            An approved strategy lets tasks that spend money start. Changing the total budget, paid media or the AI cap returns it to draft.
          </p>
          {s && s.status === 'draft' ? (
            <>
              <Can need="owner"><button type="button" className="btn btn-primary" disabled={dirty || approve.isPending} onClick={() => approve.mutate(s.version)}>{approve.isPending ? 'Approving…' : 'Approve strategy'}</button></Can>
              {dirty ? <p className="text-sm text-muted">Save your changes first, then approve.</p> : null}
            </>
          ) : null}
          {s?.status === 'approved' ? <p className="text-sm">Approved. Campaigns can start from it.</p> : null}
          <MutationError error={approve.error} />
          <Link className="btn btn-quiet justify-self-start" href={`/app/b/${brandId}/plan/campaigns`}>Go to campaigns</Link>
        </aside>
      </div>
    </div>
  );
}
