'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Can, MoneyText, MutationError, StateBlock, StatusBadge } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { label } from '@/lib/labels';
import { formatYmd } from '@/lib/time';
import { nprText } from '@/lib/money';
import { factText, useAct, type Workspace } from './lib';

export const TABS = ['brief', 'assets', 'timeline', 'audience', 'approvals', 'results'] as const;
export type Tab = (typeof TABS)[number];
export const TAB_LABEL: Record<Tab, string> = { brief: 'Brief', assets: 'Assets', timeline: 'Timeline', audience: 'Audience', approvals: 'Approvals', results: 'Results' };

/** The banners above the tabs: paused, and refused for the cap. */
export function Banners({ brandId, id, w }: { brandId: string; id: string; w: Workspace }) {
  const resume = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/plan/campaigns/{id}/resume', { params: { path: { brandId, id } } })));
  return (
    <>
      {w.pause.paused ? (
        <div role="alert" className="panel flex flex-wrap items-center justify-between gap-3 p-4 text-sm font-medium">
          <span>
            Campaign paused{w.pause.pausedBy ? ` by ${w.pause.pausedBy}` : ''}{w.pause.pausedAt ? ` at ${new Date(w.pause.pausedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}.
            Brief drafts are refused and week drafts leave it out until you resume. To stop what is already scheduled, use Pause all in Publish.
          </span>
          <Can need="editor"><button type="button" className="btn btn-primary" disabled={resume.isPending} onClick={() => resume.mutate()}>{resume.isPending ? 'Resuming…' : 'Resume'}</button></Can>
          <MutationError error={resume.error} />
        </div>
      ) : null}
      {w.cost.overBudget && w.cost.cap ? (
        <div role="alert" className="panel border-danger/40 p-4 text-sm font-medium text-danger">
          {w.cost.blockedAt
            ? `A task would take the campaign over its ${nprText(w.cost.cap)} cap. It did not run. Raise the campaign budget to continue.`
            : `The campaign has used its ${nprText(w.cost.cap)} cap. The next paid task will not run. Raise the campaign budget to continue.`}
        </div>
      ) : null}
    </>
  );
}

export function TaskGraph({ w }: { w: Workspace }) {
  return (
    <section aria-labelledby="graph-h" className="panel grid gap-3 p-5">
      <h2 id="graph-h" className="text-lg font-semibold">Task graph</h2>
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {w.stages.map((s, n) => (
          <li key={s.key} data-stage={s.key} className="grid content-start gap-1.5 rounded-md border border-line p-3">
            <p className="text-sm font-semibold"><span className="num text-muted">{n + 1}. </span>{s.label}</p>
            <div><StatusBadge status={s.state === 'not_started' ? 'not_drafted' : s.state === 'done' ? 'completed' : s.state} label={s.state === 'not_started' ? 'Not started' : undefined} /></div>
            {s.detail ? <p className="text-xs text-muted">{s.detail}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CostPanel({ brandId, id, w }: { brandId: string; id: string; w: Workspace }) {
  const c = w.cost;
  const [editing, setEditing] = useState(false);
  const [cap, setCap] = useState(c.cap ?? '');
  const save = useAct(brandId, () => unwrap(api.PATCH('/api/brands/{brandId}/plan/campaigns/{id}', { params: { path: { brandId, id } }, body: { budgetNpr: cap.trim() === '' ? null : cap.trim() } })));
  const badCap = cap.trim() !== '' && !/^\d+(\.\d{1,2})?$/.test(cap.trim());
  const row = (k: string, v: ReactNode) => <div className="flex justify-between gap-3 text-sm"><dt className="text-muted">{k}</dt><dd className="num text-right font-medium">{v}</dd></div>;
  return (
    <section aria-labelledby="cost-h" className="panel grid gap-3 p-5">
      <h2 id="cost-h" className="text-lg font-semibold">Cost</h2>
      <dl className="grid gap-2">
        {row('Estimate for the next draft', c.estimate ? <MoneyText value={c.estimate} /> : 'Not available')}
        {row('Actual so far', nprText(c.actual))}
        {row('Failed runs and retries', `${nprText(c.failed)}${c.failedCalls ? ` (${c.failedCalls} ${c.failedCalls === 1 ? 'call' : 'calls'})` : ''}`)}
        {row('Cap for this campaign', c.cap ? nprText(c.cap) : 'No cap set')}
      </dl>
      {c.usedPercent !== null ? (
        <div role="progressbar" aria-label="Share of the cap used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.usedPercent} className="h-1.5 overflow-hidden rounded-full bg-line">
          <div className={`h-full ${c.overBudget ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${c.usedPercent}%` }} />
        </div>
      ) : null}
      <p className="text-xs text-muted">Estimated and actual are shown apart. Failed runs count as cost, not as approved work. Only brief drafts are counted here; copy and pictures from Studio are not tied to a campaign.</p>
      {editing ? (
        <form aria-label="Campaign cap" className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (!badCap) save.mutate(undefined, { onSuccess: () => setEditing(false) }); }}>
          <div className="field"><label htmlFor="cap-in" className="label">Cap (NPR, empty for none)</label>
            <input id="cap-in" inputMode="decimal" className="input" aria-invalid={badCap} value={cap} onChange={(e) => setCap(e.target.value)} /></div>
          <MutationError error={save.error} />
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={save.isPending || badCap}>{save.isPending ? 'Saving…' : 'Save cap'}</button>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : <Can need="editor"><button type="button" className="btn btn-secondary justify-self-start" onClick={() => { setCap(c.cap ?? ''); setEditing(true); }}>Change the cap</button></Can>}
    </section>
  );
}

export function RisksPanel({ w }: { w: Workspace }) {
  return (
    <section aria-labelledby="risk-h" className="panel grid gap-3 p-5">
      <h2 id="risk-h" className="text-lg font-semibold">Risks and claims</h2>
      {w.risks.length === 0 ? <p className="text-sm text-muted">Nothing is flagged. Risks come from the strategy&apos;s prohibited claims, the brief&apos;s risk section, Studio checks and facts that expire soon.</p> : (
        <ul className="grid gap-2">
          {w.risks.map((r, n) => (
            <li key={n} data-severity={r.severity} className="grid gap-0.5 text-sm">
              <span><span className="font-semibold">{r.severity === 'danger' ? 'Blocked: ' : r.severity === 'warn' ? 'Watch: ' : 'Note: '}</span>{r.text}</span>
              <span className="text-xs text-muted">{r.source}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function KpiPanel({ brandId, id, w }: { brandId: string; id: string; w: Workspace }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState({ name: w.kpi.name ?? '', target: w.kpi.target ?? '', baseline: w.kpi.baseline ?? '' });
  const save = useAct(brandId, () => unwrap(api.PATCH('/api/brands/{brandId}/plan/campaigns/{id}', { params: { path: { brandId, id } }, body: { primaryKpi: v.name.trim() || null, kpiTarget: v.target.trim() || null, kpiBaseline: v.baseline.trim() || null } })));
  const row = (k: string, val: string | null) => <div className="flex justify-between gap-3 text-sm"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{val ?? 'Not set'}</dd></div>;
  return (
    <section aria-labelledby="kpi-h" className="panel grid gap-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="kpi-h" className="text-lg font-semibold">Primary KPI and baseline</h2>
        {w.strategy ? <StatusBadge status={w.strategy.status === 'approved' ? 'approved' : 'draft'} label={`Strategy ${w.strategy.status}`} /> : null}
      </div>
      {editing ? (
        <form aria-label="Primary KPI" className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => setEditing(false) }); }}>
          <div className="field"><label htmlFor="pk-name" className="label">Primary KPI</label><input id="pk-name" className="input" maxLength={200} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="pk-target" className="label">Target</label><input id="pk-target" className="input" maxLength={100} value={v.target} onChange={(e) => setV({ ...v, target: e.target.value })} /></div>
          <div className="field"><label htmlFor="pk-base" className="label">Baseline</label><input id="pk-base" className="input" maxLength={100} value={v.baseline} onChange={(e) => setV({ ...v, baseline: e.target.value })} /></div>
          <div className="sm:col-span-3"><MutationError error={save.error} /></div>
          <div className="flex gap-2 sm:col-span-3">
            <button type="submit" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          <dl className="grid gap-2">{row('Primary KPI', w.kpi.name)}{row('Target', w.kpi.target)}{row('Baseline', w.kpi.baseline)}</dl>
          {w.kpi.fromStrategy ? <p className="text-xs text-muted">Taken from the strategy&apos;s primary KPI. Edit it here to set one for this campaign alone.</p> : null}
          <Can need="editor"><button type="button" className="btn btn-secondary justify-self-start" onClick={() => { setV({ name: w.kpi.name ?? '', target: w.kpi.target ?? '', baseline: w.kpi.baseline ?? '' }); setEditing(true); }}>Edit the KPI</button></Can>
        </>
      )}
    </section>
  );
}

const when = (d: string) => formatYmd(d, { weekday: 'short', day: 'numeric', month: 'short' });

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full min-w-[32rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead><tr className="border-b border-line text-muted">{head.map((h) => <th key={h} scope="col" className="px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n} className="border-b border-line last:border-0">{r.map((c, i) => <td key={i} className="px-4 py-2.5 align-top">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** The tab bodies other than the brief. */
export function TabBody({ tab, w, brandId }: { tab: Exclude<Tab, 'brief'>; w: Workspace; brandId: string }) {
  if (tab === 'timeline')
    return w.timeline.length === 0 ? (
      <StateBlock state="empty" title="No post is planned for this campaign" action={<Link className="btn btn-secondary" href={`/app/b/${brandId}/plan/calendar`}>Open the calendar</Link>}>
        Give a plan item this campaign on the calendar and it shows here with its draft, approval and publishing state.
      </StateBlock>
    ) : (
      <Table caption="Planned posts of this campaign" head={['Day', 'Channel', 'Idea', 'Draft', 'Approval', 'Published']}
        rows={w.timeline.map((t) => [
          when(t.day), label(t.channel), t.idea || <span className="text-muted">No idea yet</span>,
          t.draft === 'none' ? <span className="text-muted">None</span> : <StatusBadge status={t.draft === 'ready' ? 'completed' : 'draft'} label={t.draft === 'ready' ? 'Ready' : 'Draft'} />,
          t.approval === 'none' ? <span className="text-muted">None</span> : <StatusBadge status={t.approval === 'approved' ? 'approved' : 'waiting'} />,
          t.publishedAt ? (t.publishedUrl ? <a className="underline" href={t.publishedUrl} target="_blank" rel="noreferrer">{new Date(t.publishedAt).toLocaleDateString('en-GB')}<span className="sr-only"> (opens the post)</span></a> : new Date(t.publishedAt).toLocaleDateString('en-GB')) : <span className="text-muted">Not yet</span>,
        ])} />
    );
  if (tab === 'assets')
    return w.assets.length === 0 ? (
      <StateBlock state="empty" title="No library asset is used yet" action={<Link className="btn btn-secondary" href={`/app/b/${brandId}/assets`}>Open the asset library</Link>}>
        Photos and files that this campaign&apos;s drafts use appear here, with the post that uses them.
      </StateBlock>
    ) : (
      <Table caption="Assets used by this campaign" head={['Asset', 'Used in']} rows={w.assets.map((a) => [a.name ?? 'Unnamed asset', `${label(a.channel)} post, ${when(a.day)}`])} />
    );
  if (tab === 'audience')
    return (
      <section aria-labelledby="aud-h" className="panel grid gap-3 p-5">
        <h2 id="aud-h" className="text-lg font-semibold">Audience</h2>
        {w.audience.segment ? (
          <>
            <p className="text-sm">Segment: <span className="font-medium">{w.audience.segment.name}</span></p>
            {w.audience.facts.length === 0 ? <p className="text-sm text-muted">No approved fact is recorded about this segment yet.</p> : (
              <ul className="grid gap-1.5 text-sm">{w.audience.facts.map((f) => <li key={f.id} className="break-words">{factText(f)}</li>)}</ul>
            )}
          </>
        ) : <StateBlock state="empty" size="inline" title="No segment chosen">Add customer segments in the brand knowledge, then pick one for this campaign.</StateBlock>}
      </section>
    );
  if (tab === 'approvals')
    return w.approvals.length === 0 ? (
      <StateBlock state="empty" title="Nothing is waiting for approval" action={<Link className="btn btn-secondary" href={`/app/b/${brandId}/approve`}>Open approvals</Link>}>
        Drafts of this campaign that are marked ready show here, approved or waiting.
      </StateBlock>
    ) : (
      <Table caption="Approvals of this campaign" head={['Post', 'State', '']}
        rows={w.approvals.map((a) => [`${label(a.channel)}, ${when(a.day)}`, <StatusBadge key="s" status={a.state === 'approved' ? 'approved' : 'waiting'} />, <Link key="l" className="underline" href={`/app/b/${brandId}/approve`}>Open approvals</Link>])} />
    );
  return (
    <StateBlock state="empty" title="No results yet">
      Results for this campaign appear here once the Results module is built and posts have been published. Nothing is estimated in the meantime.
    </StateBlock>
  );
}
