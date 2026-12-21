'use client';

import { useState } from 'react';
import { MutationError } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { OBJECTIVES, npr, useAct, type Detail, type Overview } from './lib';

import type { paths } from '@/lib/api/schema';

type Body = NonNullable<paths['/api/brands/{brandId}/paid/campaigns']['post']['requestBody']>['content']['application/json'];
type Obj = Body['objective'];

/** A campaign plan: objective, audience from a segment, approved creatives, budget and dates. Saving an edit makes a new revision, which needs a new approval. */
export function PlanForm({ brandId, o, initial, onDone }: { brandId: string; o: Overview; initial?: Detail; onDone: (id: string) => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? '', objective: (initial?.objective ?? 'leads') as Obj, segmentId: initial?.audience.segmentId ?? '', locations: initial?.audience.locations ?? '',
    ageMin: initial?.audience.ageMin != null ? String(initial.audience.ageMin) : '', ageMax: initial?.audience.ageMax != null ? String(initial.audience.ageMax) : '',
    languages: initial?.audience.languages.join(', ') ?? 'en', daily: initial ? String(initial.dailyBudgetNpr) : '', total: initial ? String(initial.totalBudgetNpr) : '',
    startsOn: initial?.startsOn ?? '', endsOn: initial?.endsOn ?? '', allowed: initial?.allowedCostNpr != null ? String(initial.allowedCostNpr) : '',
  });
  const [picked, setPicked] = useState<string[]>(initial?.creatives.map((c) => c.draftId) ?? []);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  const body = (): Body => ({
    name: f.name, objective: f.objective,
    audience: {
      segmentId: f.segmentId || null, locations: f.locations, ageMin: f.ageMin ? Number(f.ageMin) : null, ageMax: f.ageMax ? Number(f.ageMax) : null,
      languages: f.languages.split(',').map((s) => s.trim()).filter(Boolean),
    },
    creativeDraftIds: picked, dailyBudgetNpr: Number(f.daily), totalBudgetNpr: Number(f.total), startsOn: f.startsOn, endsOn: f.endsOn, allowedCostNpr: f.allowed ? Number(f.allowed) : null,
  });
  const save = useAct(brandId, async () =>
    initial
      ? unwrap(api.PATCH('/api/brands/{brandId}/paid/campaigns/{id}', { params: { path: { brandId, id: initial.id } }, body: body() }))
      : unwrap(api.POST('/api/brands/{brandId}/paid/campaigns', { params: { path: { brandId } }, body: body() })),
  );
  const valid = f.name.trim() && f.locations.trim() && /^\d+$/.test(f.daily) && /^\d+$/.test(f.total) && f.startsOn && f.endsOn;
  return (
    <form
      className="panel grid gap-4 p-4"
      aria-label={initial ? 'Edit the plan' : 'New campaign plan'}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: (d) => onDone((d as Detail).id) });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="field"><span className="label">Name</span><input className="input" value={f.name} maxLength={120} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="field">
          <span className="label">Objective</span>
          <select className="input" value={f.objective} onChange={(e) => set('objective', e.target.value)}>{OBJECTIVES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        </label>
        <label className="field">
          <span className="label">Audience segment</span>
          <select className="input" value={f.segmentId} onChange={(e) => set('segmentId', e.target.value)}>
            <option value="">No segment</option>
            {o.segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field"><span className="label">Where the ads are shown</span><input className="input" value={f.locations} placeholder="Kathmandu Valley" onChange={(e) => set('locations', e.target.value)} /></label>
        <label className="field"><span className="label">Youngest age</span><input className="input num" inputMode="numeric" value={f.ageMin} onChange={(e) => set('ageMin', e.target.value)} /></label>
        <label className="field"><span className="label">Oldest age</span><input className="input num" inputMode="numeric" value={f.ageMax} onChange={(e) => set('ageMax', e.target.value)} /></label>
        <label className="field sm:col-span-2"><span className="label">Languages (codes, comma separated)</span><input className="input" value={f.languages} onChange={(e) => set('languages', e.target.value)} /></label>
      </div>
      <fieldset className="grid gap-2">
        <legend className="label">Creatives: approved drafts only</legend>
        {o.creatives.length === 0 ? <p className="text-sm text-muted">No approved draft yet. Approve a draft in Approve, then add it here.</p> : null}
        {o.creatives.map((c) => (
          <label key={c.draftId} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={picked.includes(c.draftId)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.draftId] : picked.filter((x) => x !== c.draftId))} />
            {c.title} <span className="text-muted">· {c.channel}</span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="field"><span className="label">Daily budget (NPR)</span><input className="input num" inputMode="numeric" value={f.daily} onChange={(e) => set('daily', e.target.value)} /></label>
        <label className="field"><span className="label">Total budget, the campaign's cap (NPR)</span><input className="input num" inputMode="numeric" value={f.total} onChange={(e) => set('total', e.target.value)} /></label>
        <label className="field"><span className="label">Most one result may cost (NPR)</span><input className="input num" inputMode="numeric" value={f.allowed} onChange={(e) => set('allowed', e.target.value)} /></label>
        <label className="field"><span className="label">Start</span><input className="input" type="date" value={f.startsOn} onChange={(e) => set('startsOn', e.target.value)} /></label>
        <label className="field"><span className="label">End</span><input className="input" type="date" value={f.endsOn} onChange={(e) => set('endsOn', e.target.value)} /></label>
      </div>
      <p className="text-xs text-muted">Limits right now: {npr(o.limits.dailyCapNpr)} a day, {npr(o.limits.campaignCapNpr)} a campaign, {npr(o.remainingNpr)} still free in the account. A plan over a limit can be saved but cannot be approved.</p>
      <MutationError error={save.error} />
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={!valid || save.isPending}>{initial ? 'Save a new revision' : 'Save plan'}</button>
      </div>
    </form>
  );
}
