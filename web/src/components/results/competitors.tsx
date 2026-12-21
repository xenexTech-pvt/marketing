'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Async, PageHeader, StateBlock, useBrandId } from '@/components/app';
import { TYPE_LABEL } from '@/components/research/lib';
import { useCompetitorShare } from './lib';
import { PeriodSelect } from './period';

export function CompetitorsView() {
  const brandId = useBrandId()!;
  const [days, setDays] = useState(30);
  const q = useCompetitorShare(brandId, days);
  return (
    <>
      <PageHeader title="Competitors" description="How much each watched competitor changed in the period, set against what you published. Read from what Research saw." actions={<PeriodSelect days={days} onChange={setDays} />} />
      <Async q={q} what="competitor activity" rows={4}>
        {(d) =>
          d.rows.length === 0 ? (
            <StateBlock state="empty" title="No competitor changes in this period" action={<Link href={`/app/b/${brandId}/research`} className="btn btn-secondary">Open Research</Link>}>
              Share of voice appears once the watch has seen changes on competitors’ pages. Nothing here is sample data.
            </StateBlock>
          ) : (
            <div className="grid gap-4">
              <p className="text-sm text-muted">{d.total} change{d.total === 1 ? '' : 's'} seen across {d.rows.length} competitor{d.rows.length === 1 ? '' : 's'}; you published {d.ownPosts} post{d.ownPosts === 1 ? '' : 's'} in the same period.</p>
              <div className="panel overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted"><tr><th className="p-2">Competitor</th><th className="p-2">Changes seen</th><th className="p-2">Share</th><th className="p-2">Kinds</th></tr></thead>
                  <tbody>
                    {d.rows.map((r) => (
                      <tr key={r.competitorId} className="border-t border-line align-top">
                        <td className="p-2 font-medium"><Link href={`/app/b/${brandId}/research/competitors/${r.competitorId}`} className="underline decoration-line-strong hover:decoration-current">{r.name}</Link></td>
                        <td className="num p-2">{r.observations}</td>
                        <td className="p-2">
                          <div className="flex items-center gap-2"><div className="h-2 w-28 rounded-full bg-[color-mix(in_oklab,var(--theme-ink)_8%,transparent)]" aria-hidden><div className="h-2 rounded-full bg-brand" style={{ width: `${Math.round(r.share * 100)}%` }} /></div><span className="num">{Math.round(r.share * 100)}%</span></div>
                        </td>
                        <td className="p-2 text-muted">{Object.entries(r.types).map(([t, n]) => `${TYPE_LABEL[t as keyof typeof TYPE_LABEL] ?? t} ${n}`).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-sm text-muted">{d.note}</p>
            </div>
          )
        }
      </Async>
    </>
  );
}
