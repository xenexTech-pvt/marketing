'use client';

import Link from 'next/link';
import { Async, Can, LiveStatus, MutationError, PageHeader, ReadOnlyNote, StateBlock, StatusBadge, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { count, metricName, useAct, useLearnings, type Learning } from './lib';

export function LearnView() {
  const brandId = useBrandId()!;
  const q = useLearnings(brandId);
  const learn = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/results/learn', { params: { path: { brandId } } })));
  return (
    <>
      <PageHeader
        title="Learn"
        description="What the numbers of recent posts suggest for the next ones. Each learning cites the posts and numbers it rests on. Only the ones you accept are used for planning."
        actions={<Can need="editor"><button type="button" className="btn btn-primary" disabled={learn.isPending} onClick={() => learn.mutate()}>{learn.isPending ? 'Reading the results…' : 'Find learnings'}</button></Can>}
      />
      <ReadOnlyNote need="editor" />
      <MutationError error={learn.error} />
      <LiveStatus message={learn.isSuccess ? (learn.data.created.length ? `${learn.data.created.length} learnings proposed` : 'Nothing new to learn') : ''} />
      {learn.isSuccess && learn.data.created.length === 0 ? (
        <div className="pb-4"><StateBlock state="empty" size="inline" title="Nothing new to propose">The numbers did not support a learning that is new and that cites its evidence.</StateBlock></div>
      ) : null}
      <Async q={q} what="learnings" rows={3}>
        {(items) =>
          items.length === 0 ? (
            <StateBlock state="empty" title="No learnings yet" action={<Link href={`/app/b/${brandId}/results`} className="btn btn-secondary">See the results</Link>}>
              Learning needs the numbers of at least 3 published posts. Fetch or type them on the Overview, then choose Find learnings.
            </StateBlock>
          ) : (
            <ul className="grid gap-3">{items.map((l) => <Card key={l.id} l={l} brandId={brandId} />)}</ul>
          )
        }
      </Async>
    </>
  );
}

function Card({ l, brandId }: { l: Learning; brandId: string }) {
  const decide = useAct(brandId, (status: 'accepted' | 'rejected') =>
    unwrap(api.PATCH('/api/brands/{brandId}/results/learnings/{id}', { params: { path: { brandId, id: l.id } }, body: { status } })));
  return (
    <li className="panel grid gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium">{l.statement}</p>
        <StatusBadge status={l.status === 'accepted' ? 'approved' : l.status === 'proposed' ? 'waiting' : 'rejected'} label={l.status === 'accepted' ? 'Accepted' : l.status === 'proposed' ? 'Proposed' : 'Rejected'} />
      </div>
      <p className="text-sm"><span className="text-muted">Next time: </span>{l.action}</p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">Evidence ({l.evidence.length})</summary>
        <ul className="mt-2 grid gap-1">
          {l.evidence.map((e) => (
            <li key={`${e.ref}-${e.metric}`} className="flex justify-between gap-3"><span>{e.label}</span><span className="num">{metricName(e.metric)} {count(e.value)}</span></li>
          ))}
        </ul>
      </details>
      <MutationError error={decide.error} />
      <Can need="editor"><div className="flex gap-2">
        {l.status !== 'accepted' ? <button type="button" className="btn btn-primary" disabled={decide.isPending} onClick={() => decide.mutate('accepted')}>Accept</button> : null}
        {l.status !== 'rejected' ? <button type="button" className="btn btn-secondary" disabled={decide.isPending} onClick={() => decide.mutate('rejected')}>{l.status === 'accepted' ? 'Stop using' : 'Reject'}</button> : null}
      </div></Can>
    </li>
  );
}
