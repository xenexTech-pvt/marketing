'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Async, BackLink, Can, MutationError, PageHeader, StatusBadge, Time, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { PlanForm } from './plan-form';
import { npr, num, objectiveName, useAct, useCampaign, usePaid, type Detail } from './lib';

export function CampaignView() {
  const brandId = useBrandId()!;
  const { campaignId } = useParams<{ campaignId: string }>();
  const q = useCampaign(brandId, campaignId);
  const o = usePaid(brandId);
  return (
    <>
      <BackLink href={`/app/b/${brandId}/paid`}>Back to Paid media</BackLink>
      <Async q={q} what="campaign" rows={4}>
        {(c) => <Body c={c} brandId={brandId} connected={o.data?.connection.connected ?? false} overview={o.data} />}
      </Async>
    </>
  );
}

function Body({ c, brandId, connected, overview }: { c: Detail; brandId: string; connected: boolean; overview: ReturnType<typeof usePaid>['data'] }) {
  const [editing, setEditing] = useState(false);
  const path = { brandId, id: c.id };
  const approve = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/paid/campaigns/{id}/approve', { params: { path }, body: { payloadHash: c.payloadHash } })));
  const launch = useAct(brandId, (platformCampaignId: string) => unwrap(api.POST('/api/brands/{brandId}/paid/campaigns/{id}/launch', { params: { path }, body: platformCampaignId ? { platformCampaignId } : {} })));
  const pause = useAct(brandId, (reason: string) => unwrap(api.POST('/api/brands/{brandId}/paid/campaigns/{id}/pause', { params: { path }, body: { reason } })));
  const resume = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/paid/campaigns/{id}/resume', { params: { path } })));
  const [platformId, setPlatformId] = useState('');
  const [reason, setReason] = useState('');
  return (
    <div className="grid gap-6">
      <PageHeader
        title={c.name}
        description={`${objectiveName(c.objective)} on ${c.platform}. Revision ${c.revision}, last changed by ${c.editedBy.split('|')[1] ?? c.editedBy}.`}
        actions={<StatusBadge status={c.status === 'launched' ? 'active' : c.status} />}
      />
      {c.advice ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger bg-[color-mix(in_oklab,var(--theme-danger)_10%,transparent)] p-3 text-sm text-danger">
          <span>{c.advice.kind === 'stop' ? 'Stop: ' : 'Pause advised: '}{c.advice.message}</span>
          {c.status === 'launched' ? (
            <Can need="approver"><button type="button" className="btn btn-secondary" disabled={pause.isPending} onClick={() => pause.mutate(c.advice!.message.slice(0, 200))}>Pause campaign</button></Can>
          ) : null}
        </div>
      ) : null}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="grid gap-6">
          {editing && overview ? (
            <PlanForm brandId={brandId} o={overview} initial={c} onDone={() => setEditing(false)} />
          ) : (
            <section className="panel grid gap-3 p-4" aria-label="Plan">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-base font-semibold">Plan</h2>
                {c.canEdit ? <Can need="editor"><button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>Edit plan</button></Can> : null}
              </div>
              <dl className="grid gap-2 text-sm">
                <Row k="Audience">{c.audience.segmentName ? `${c.audience.segmentName}, ` : ''}{c.audience.locations}{c.audience.ageMin != null || c.audience.ageMax != null ? `, ages ${c.audience.ageMin ?? '?'} to ${c.audience.ageMax ?? '?'}` : ''}{c.audience.languages.length ? `, ${c.audience.languages.join(' and ')}` : ''}</Row>
                <Row k="Daily budget">{npr(c.dailyBudgetNpr)}</Row>
                <Row k="Total budget (campaign cap)">{npr(c.totalBudgetNpr)}</Row>
                <Row k="Dates">{c.startsOn} to {c.endsOn}</Row>
                <Row k="Most one result may cost">{npr(c.allowedCostNpr)}</Row>
                <Row k="Creatives">{c.creatives.length ? c.creatives.map((x) => `${x.title} (v${x.version})`).join(', ') : 'None yet'}</Row>
              </dl>
            </section>
          )}
          <Results c={c} brandId={brandId} />
        </div>
        <div className="grid gap-6">
          <section className="panel grid gap-3 p-4" aria-label="Checklist">
            <h2 className="text-base font-semibold">Before launch</h2>
            <ul className="grid gap-2 text-sm">
              {c.checklist.map((i) => (
                <li key={i.label} className="grid gap-0.5">
                  <span className="flex items-center gap-2"><StatusBadge status={i.state === 'done' ? 'approved' : i.state} label={i.state === 'done' ? 'Done' : undefined} />{i.label}</span>
                  {i.detail ? <span className="pl-1 text-xs text-muted">{i.detail}</span> : null}
                </li>
              ))}
            </ul>
          </section>
          {c.status === 'draft' ? (
            <Can need="approver">
              <section className="panel grid gap-3 p-4" aria-label="Approval and launch">
                {c.problems.length ? <ul className="grid gap-1 text-sm text-danger">{c.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
                {!c.approved ? (
                  <>
                    <p className="text-xs text-muted">You approve exactly this revision: its creatives and files, audience, budget and dates. Any edit needs a new approval. The person who last edited it cannot approve it.</p>
                    <button type="button" className="btn btn-primary" disabled={c.problems.length > 0 || approve.isPending} onClick={() => approve.mutate()}>Approve this exact plan</button>
                    <MutationError error={approve.error} />
                  </>
                ) : (
                  <>
                    <p className="text-sm">Approved by {c.approvedBy?.split('|')[1] ?? c.approvedBy}{c.approvalExpiresAt ? <>, valid until <Time iso={c.approvalExpiresAt} /></> : null}.</p>
                    {!connected ? (
                      <label className="field">
                        <span className="label">Campaign id from the ad platform</span>
                        <input className="input" value={platformId} onChange={(e) => setPlatformId(e.target.value)} />
                        <span className="text-xs text-muted">No platform is connected. Create this campaign there with the budget and dates above, then record it here. Nothing is sent from this app.</span>
                      </label>
                    ) : null}
                    <button type="button" className="btn btn-primary" disabled={launch.isPending || (!connected && !platformId.trim())} onClick={() => launch.mutate(platformId.trim())}>{connected ? 'Launch' : 'Record the launch'}</button>
                    <MutationError error={launch.error} />
                  </>
                )}
              </section>
            </Can>
          ) : (
            <Can need="approver">
              <section className="panel grid gap-3 p-4" aria-label="Control">
                <p className="text-sm">{c.launchMode === 'manual' ? 'Launched by hand' : 'Launched'} by {c.launchedBy?.split('|')[1] ?? c.launchedBy}, platform id <span className="num">{c.platformCampaignId}</span>.</p>
                {c.status === 'launched' ? (
                  <>
                    <label className="field"><span className="label">Reason to pause</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                    <button type="button" className="btn btn-secondary" disabled={reason.trim().length < 3 || pause.isPending} onClick={() => pause.mutate(reason.trim())}>Pause</button>
                    <MutationError error={pause.error} />
                  </>
                ) : null}
                {c.status === 'paused' ? (
                  <>
                    {c.pausedReason ? <p className="text-xs text-muted">Paused: {c.pausedReason}</p> : null}
                    <button type="button" className="btn btn-secondary" disabled={c.capReached || resume.isPending} onClick={() => resume.mutate()}>Resume</button>
                    <MutationError error={resume.error} />
                  </>
                ) : null}
              </section>
            </Can>
          )}
          <p className="text-xs text-muted">Limits: {npr(c.remainingNpr)} still free in the account, {npr(c.committedNpr)} committed to other campaigns.</p>
        </div>
      </div>
    </div>
  );
}

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="flex justify-between gap-4"><dt className="shrink-0 text-muted">{k}</dt><dd className="text-right font-medium">{children}</dd></div>
);

function Results({ c, brandId }: { c: Detail; brandId: string }) {
  const [f, setF] = useState({ day: '', spend: '', impressions: '', clicks: '', leads: '', conversions: '', note: '' });
  const save = useAct(brandId, () => {
    const n = (s: string) => (s.trim() === '' ? null : Number(s));
    return unwrap(api.PUT('/api/brands/{brandId}/paid/campaigns/{id}/results', {
      params: { path: { brandId, id: c.id } },
      body: { day: f.day, spendNpr: Number(f.spend), impressions: n(f.impressions), clicks: n(f.clicks), leads: n(f.leads), conversions: n(f.conversions), note: f.note },
    }));
  });
  const ints = [f.spend, f.impressions, f.clicks, f.leads, f.conversions].every((s, i) => (i === 0 ? /^\d+$/.test(s.trim()) : s.trim() === '' || /^\d+$/.test(s.trim())));
  const t = c.totals;
  return (
    <section className="grid gap-3" aria-label="Results">
      <h2 className="text-base font-semibold">Results</h2>
      {c.status === 'draft' ? <p className="text-sm text-muted">Results appear after the campaign launches.</p> : (
        <>
          <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Campaign totals">
            {([['Spend', npr(t.spendNpr)], ['Impressions', num(t.impressions)], ['Clicks', num(t.clicks)], ['Cost per lead', npr(t.costPerLeadNpr)]] as const).map(([k, v]) => (
              <div key={k} className="panel grid gap-1 p-3"><dt className="text-xs text-muted">{k}</dt><dd className="num text-lg font-semibold">{v}</dd></div>
            ))}
          </dl>
          {c.results.length ? (
            <div className="panel overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted"><tr><th className="p-2">Day</th><th className="p-2">Spend</th><th className="p-2">Impressions</th><th className="p-2">Clicks</th><th className="p-2">Leads</th><th className="p-2">Source</th></tr></thead>
                <tbody>{c.results.map((r) => (
                  <tr key={r.day} className="border-t border-line"><td className="num p-2">{r.day}</td><td className="num p-2">{npr(r.spendNpr)}</td><td className="num p-2">{num(r.impressions)}</td><td className="num p-2">{num(r.clicks)}</td><td className="num p-2">{num(r.leads)}</td>
                    <td className="p-2 text-xs text-muted">{r.source === 'platform' ? 'From the platform' : `Typed: ${r.note}`}</td></tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted">No numbers yet. Type a day from the platform&apos;s own screen.</p>}
          <Can need="editor">
            <form className="panel grid gap-3 p-4" aria-label="Enter a day's numbers" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <label className="field"><span className="label">Day</span><input className="input" type="date" value={f.day} min={c.startsOn} max={c.endsOn} onChange={(e) => setF({ ...f, day: e.target.value })} /></label>
                {([['spend', 'Spend (NPR)'], ['impressions', 'Impressions'], ['clicks', 'Clicks'], ['leads', 'Leads'], ['conversions', 'Conversions']] as const).map(([k, n]) => (
                  <label key={k} className="field"><span className="label">{n}</span><input className="input num" inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
                ))}
              </div>
              <label className="field"><span className="label">Where these numbers came from</span><input className="input" value={f.note} maxLength={300} placeholder="Meta Ads Manager, 21 Dec" onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
              <p className="text-xs text-muted">Leave a box empty when the platform does not show it: it is saved as not reported, not as zero.</p>
              <MutationError error={save.error} />
              <div><button type="submit" className="btn btn-primary" disabled={!f.day || !f.note.trim() || !ints || save.isPending}>Save numbers</button></div>
            </form>
          </Can>
        </>
      )}
    </section>
  );
}
