'use client';

import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Async, Can, LiveStatus, MutationError, PageHeader, ReadOnlyNote, StateBlock, Time, useBrandId } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { ItemChips } from './chips';
import { ItemDetail } from './detail';
import { useAct, useList, type View } from './lib';

const VIEWS: [View, string][] = [['open', 'Open'], ['waiting', 'Waiting'], ['done', 'Done'], ['spam', 'Spam']];

export function Inbox() {
  const brandId = useBrandId()!;
  const [view, setView] = useState<View>('open');
  const [selected, setSelected] = useState<string | null>(null);
  const q = useList(brandId, view);
  // The clock only matters to the SLA words; read once per render pass after mount so the server and client markup agree.
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const sync = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/inbox/sync', { params: { path: { brandId } } })));

  return (
    <>
      <PageHeader
        title="Messages"
        description="Comments and messages from your customers. AI can draft a reply; nothing is sent until you approve it."
        actions={
          <Can need="editor">
            <button type="button" className="btn btn-secondary" disabled={sync.isPending} onClick={() => sync.mutate()}>
              <RefreshCw className={`size-4 ${sync.isPending ? 'motion-safe:animate-spin' : ''}`} aria-hidden /> {sync.isPending ? 'Checking…' : 'Check for new messages'}
            </button>
          </Can>
        }
      />
      <ReadOnlyNote need="editor" />
      <MutationError error={sync.error} />
      {sync.data ? <SyncNote r={sync.data} /> : null}
      <Async q={q} what="inbox">
        {(list) => (
          <div className="grid gap-6">
            <Banners list={list} brandId={brandId} />
            <dl className="flex flex-wrap gap-2" aria-label="Counts">
              {([['Open', list.counts.open], ['Waiting', list.counts.waiting], ['Reply yourself', list.counts.humanOnly], ['Late', list.counts.breached], ['Spam hidden', list.counts.hidden]] as const).map(([l, n]) => (n ? <Stat key={l} label={l} n={n} /> : null))}
            </dl>
            {list.capabilities.length || Object.values(list.counts).some(Boolean) ? (
              <div role="tablist" aria-label="Queue" className="flex flex-wrap gap-1">
                {VIEWS.map(([v, label]) => (
                  <button key={v} type="button" role="tab" aria-selected={view === v} className={`btn ${view === v ? 'btn-primary' : 'btn-quiet'}`} onClick={() => { setView(v); setSelected(null); }}>{label}</button>
                ))}
              </div>
            ) : null}
            {list.items.length === 0 ? (list.capabilities.length === 0 ? null : (
              <StateBlock state="empty" title={view === 'open' ? 'No new messages' : 'Nothing here'}>
                {view === 'open'
                  ? 'New comments and messages appear here.'
                  : 'No items in this view.'}
              </StateBlock>
            )) : (
              <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
                <ul aria-label={`${VIEWS.find(([v]) => v === view)![1]} conversations (${list.items.length})`} className="panel divide-y divide-line overflow-hidden">
                  {list.items.map((i) => (
                    <li key={i.id}>
                      <button type="button" aria-current={selected === i.id} onClick={() => setSelected(i.id)} className={`grid w-full gap-1 px-3 py-2.5 text-left ${selected === i.id ? 'bg-[color-mix(in_oklab,var(--theme-brand)_8%,transparent)]' : ''}`}>
                        <span className="text-sm font-semibold">{i.authorName} <span className="font-normal text-muted">on {i.kind === 'dm' ? `${i.platform} message` : `${i.platform}`}</span></span>
                        <span className="line-clamp-2 text-sm text-muted">{i.body}</span>
                        <ItemChips item={i} now={now || Date.parse(i.receivedAt)} />
                        <span className="text-xs text-muted">{i.status === 'done' ? 'Done' : i.assignee ? `Assigned to ${i.assignee}` : 'Unassigned'} · <Time iso={i.receivedAt} tz={list.timezone} /></span>
                      </button>
                    </li>
                  ))}
                </ul>
                {selected ? <ItemDetail brandId={brandId} id={selected} tz={list.timezone} now={now || Date.now()} /> : (
                  <StateBlock state="empty" size="inline" title="Pick a conversation">Choose one on the left to read it, draft a reply and decide.</StateBlock>
                )}
              </div>
            )}
          </div>
        )}
      </Async>
    </>
  );
}

const Stat = ({ label, n }: { label: string; n: number }) => (
  <div className="panel flex min-w-[7.5rem] flex-1 flex-col px-3 py-2">
    <dt className="text-xs text-muted">{label}</dt>
    <dd className="num text-xl font-semibold">{n}</dd>
  </div>
);

function SyncNote({ r }: { r: Schemas['InboxSyncResult'] }) {
  return (
    <div className="grid gap-2 pb-4">
      <LiveStatus message={`${r.added} new, ${r.classified} classified`} />
      <p className="text-sm text-muted">Pulled {r.fetched} ({r.added} new); classified {r.classified}{r.unclassified ? `; ${r.unclassified} still not classified` : ''}.</p>
      {r.errors.map((e) => <p key={e.channel + e.message} role="alert" className="text-sm text-danger">{e.channel}: {e.message}</p>)}
    </div>
  );
}

function Banners({ list, brandId }: { list: Schemas['InboxList']; brandId: string }) {
  const missing = list.capabilities.filter((c) => c.reason);
  const human = list.counts.humanOnly;
  return (
    <div className="grid gap-3">
      {human ? (
        <p role="alert" className="panel border-danger p-3 text-sm">
          <strong>{human === 1 ? 'A possible safety, legal, privacy or crisis report is waiting.' : `${human} possible safety, legal, privacy or crisis reports are waiting.`}</strong> No AI reply is allowed for these: a person must respond.
        </p>
      ) : null}
      {list.capabilities.length === 0 ? (
        <StateBlock state="unavailable" size="inline" title="Connect Facebook or Instagram" action={<Link href={`/app/b/${brandId}/publish/channels`} className="btn btn-primary">Connect an account</Link>}>Then comments and messages from your customers arrive here.</StateBlock>
      ) : null}
      {missing.map((c) => (
        <StateBlock key={c.platform + c.accountName} state="partial" size="inline" title={`${c.accountName} (${c.platform}): not everything can be read here`}>{c.reason}</StateBlock>
      ))}
    </div>
  );
}
