'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Async, PageHeader, StateBlock, Time, useBrandId } from '@/components/app';
import { label } from '@/lib/labels';
import { count, npr, useCost } from './lib';
import { PeriodSelect } from './period';

export function CostView() {
  const brandId = useBrandId()!;
  const [days, setDays] = useState(30);
  const q = useCost(brandId, days);
  return (
    <>
      <PageHeader title="Cost" description="What the posts cost to make, and what each result cost. A figure is a dash where there is no spend or nothing to divide by." actions={<PeriodSelect days={days} onChange={setDays} />} />
      <Async q={q} what="cost" rows={4}>
        {(c) =>
          c.posts.length === 0 && c.calls === 0 ? (
            <StateBlock state="empty" title="No spend or posts in this period" action={<Link href={`/app/b/${brandId}/costs`} className="btn btn-secondary">Open Cost and usage</Link>}>
              Cost per post and per result appear once posts are published and their making has a recorded cost.
            </StateBlock>
          ) : (
            <div className="grid gap-6">
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-5" aria-label="Cost this period">
                <Stat term="AI spend" note={`${c.calls} call${c.calls === 1 ? '' : 's'}`}>{npr(c.spendNpr)}</Stat>
                <Stat term="Per post" note="spend on the posts that have a cost">{npr(c.perPostNpr)}</Stat>
                <Stat term="Per click" note="spend ÷ clicks of those posts">{npr(c.perClickNpr)}</Stat>
                <Stat term="Per 1,000 reached" note="spend ÷ reach of those posts">{npr(c.perThousandReachNpr)}</Stat>
                <Stat term="Per lead" note={c.leads == null ? 'no leads typed in' : `AI spend ÷ ${count(c.leads)} leads`}>{npr(c.perLeadNpr)}</Stat>
              </dl>
              <section className="grid gap-2" aria-label="Spend per post">
                <h2 className="text-base font-semibold">Spend per post</h2>
                <div className="panel overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-muted"><tr><th className="p-2">Post</th><th className="p-2">Spend</th><th className="p-2">Reach</th><th className="p-2">Clicks</th></tr></thead>
                    <tbody>
                      {c.posts.map((p) => (
                        <tr key={p.jobId} className="border-t border-line">
                          <td className="p-2"><div className="font-medium">{p.title ?? 'Post'}</div><div className="text-xs text-muted">{label(p.platform)} · <Time iso={p.publishedAt} /></div></td>
                          <td className="num p-2" title={p.spendNpr == null ? 'No cost was recorded for this post' : undefined}>{npr(p.spendNpr)}</td>
                          <td className="num p-2">{count(p.reach)}</td>
                          <td className="num p-2">{count(p.clicks)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <p className="text-sm text-muted">{c.note}</p>
            </div>
          )
        }
      </Async>
    </>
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
