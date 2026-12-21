'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Async, Can, PageHeader, ReadOnlyNote, StateBlock, StatusBadge, useBrandId } from '@/components/app';
import { LimitsPanel } from './limits';
import { PlanForm } from './plan-form';
import { npr, num, objectiveName, usePaid, type Overview } from './lib';

export function PaidView() {
  const brandId = useBrandId()!;
  const q = usePaid(brandId);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Paid media"
        description="Plan paid campaigns with hard spend limits. Nothing is launched without an approver approving the exact creatives, audience, budget and dates, and nothing here spends money by itself."
        actions={<Can need="editor"><button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>New plan</button></Can>}
      />
      <ReadOnlyNote need="editor" />
      <Async q={q} what="paid media" rows={4}>
        {(o) => (
          <div className="grid gap-6">
            <Connection o={o} />
            {adding ? <NewPlan brandId={brandId} o={o} onClose={() => setAdding(false)} /> : null}
            <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
              <Campaigns o={o} brandId={brandId} />
              <LimitsPanel brandId={brandId} limits={o.limits} committed={o.committedNpr} remaining={o.remainingNpr} />
            </div>
          </div>
        )}
      </Async>
    </>
  );
}

function NewPlan({ brandId, o, onClose }: { brandId: string; o: Overview; onClose: () => void }) {
  const router = useRouter();
  return (
    <div className="grid gap-2">
      <PlanForm brandId={brandId} o={o} onDone={(id) => router.push(`/app/b/${brandId}/paid/${id}`)} />
      <div><button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button></div>
    </div>
  );
}

function Connection({ o }: { o: Overview }) {
  if (o.connection.connected) return <p className="text-sm text-muted">Ad platform connected: {o.connection.platform}.</p>;
  return (
    <StateBlock state="unavailable" size="inline" title="No ad account connected">
      {o.connection.note} Numbers are typed in from the platform&apos;s own screen, with a note on where they came from.
    </StateBlock>
  );
}

function Campaigns({ o, brandId }: { o: Overview; brandId: string }) {
  const t = o.totals;
  if (o.campaigns.length === 0)
    return (
      <StateBlock state="empty" title="No campaign plans yet">
        Plan a campaign from approved drafts. Plans stay as drafts until an Owner has set the limits and an approver has approved them. Nothing here is sample data.
      </StateBlock>
    );
  return (
    <section className="grid gap-4" aria-label="Campaigns">
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Ad results so far">
        <Stat term="Spend" note="all campaigns, as reported">{npr(t.spendNpr)}</Stat>
        <Stat term="Clicks" note="a dash means not reported">{num(t.clicks)}</Stat>
        <Stat term="Cost per lead" note={t.leads ? `${t.leads} leads` : 'no leads reported'}>{npr(t.costPerLeadNpr)}</Stat>
        <Stat term="Cost per conversion" note={t.conversions ? `${t.conversions} conversions` : 'none reported'}>{npr(t.costPerConversionNpr)}</Stat>
      </dl>
      <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted"><tr><th className="p-2">Campaign</th><th className="p-2">Status</th><th className="p-2">Budget</th><th className="p-2">Spent</th><th className="p-2">Dates</th></tr></thead>
          <tbody>
            {o.campaigns.map((c) => (
              <tr key={c.id} className="border-t border-line align-top">
                <td className="p-2"><Link className="font-medium underline" href={`/app/b/${brandId}/paid/${c.id}`}>{c.name}</Link><div className="text-xs text-muted">{objectiveName(c.objective)}</div></td>
                <td className="p-2">
                  <StatusBadge status={c.status === 'draft' && c.approved ? 'approved' : c.status === 'launched' ? 'active' : c.status} />
                  {c.capReached ? <div className="text-xs text-danger">Total budget spent</div> : null}
                </td>
                <td className="num p-2">{npr(c.dailyBudgetNpr)} a day<div className="text-xs text-muted">{npr(c.totalBudgetNpr)} total</div></td>
                <td className="num p-2">{npr(c.spendNpr)}</td>
                <td className="num p-2 text-xs">{c.startsOn} to {c.endsOn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Stat({ term, note, children }: { term: string; note: string; children: React.ReactNode }) {
  return (
    <div className="panel grid gap-1 p-4">
      <dt className="text-sm text-muted">{term}</dt>
      <dd className="num text-xl font-semibold">{children}</dd>
      <dd className="text-xs text-muted">{note}</dd>
    </div>
  );
}
