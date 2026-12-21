'use client';

import { useEffect, useState } from 'react';
import { Async, Can, MutationError, ReadOnlyNote, StatusBadge, Time } from '@/components/app';
import { Chip, ItemChips } from './chips';
import { actions, REPLY_STATE, useAct, useDetail, type Detail } from './lib';

export function ItemDetail({ brandId, id, tz, now }: { brandId: string; id: string; tz: string; now: number }) {
  const q = useDetail(brandId, id);
  return (
    <section aria-label="Conversation" className="grid gap-4">
      <Async q={q} what="conversation">{(d) => <Body key={d.item.id} brandId={brandId} d={d} tz={tz} now={now} />}</Async>
    </section>
  );
}

function Body({ brandId, d, tz, now }: { brandId: string; d: Detail; tz: string; now: number }) {
  const { item } = d;
  const a = actions(brandId, item.id);
  const act = useAct(brandId, (fn: () => Promise<unknown>) => fn());
  const run = (fn: () => Promise<unknown>) => act.mutate(fn);
  const [assignee, setAssignee] = useState(item.assignee ?? '');
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  useEffect(() => setAssignee(item.assignee ?? ''), [item.assignee]);

  return (
    <div className="grid gap-4">
      <ReadOnlyNote need="editor" />
      <div className="panel grid gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-lg font-semibold">{item.authorName}, {item.kind === 'dm' ? 'message' : 'comment'} on {item.platform}</h2>
          <StatusBadge status={item.status === 'open' ? 'waiting' : item.status === 'done' ? 'completed' : 'paused'} label={item.status === 'open' ? 'Open' : item.status === 'waiting' ? 'Waiting' : 'Done'} />
        </div>
        <ItemChips item={item} now={now} />
        {/* A stranger's words: text only, never markup or a link. */}
        <p className="max-w-[65ch] whitespace-pre-wrap rounded-md bg-[color-mix(in_oklab,var(--theme-ink)_5%,transparent)] p-3">{item.body}</p>
        <p className="text-xs text-muted">Received <Time iso={item.receivedAt} tz={tz} />{item.postUrl ? <> · <a className="underline" href={item.postUrl} target="_blank" rel="noreferrer">the post</a></> : null}</p>
        {item.escalationReason ? <p className="text-sm"><strong>Escalated:</strong> {item.escalationReason}</p> : null}
      </div>

      {d.canReply ? <ReplyBox brandId={brandId} d={d} tz={tz} /> : (
        <p role="alert" className="panel border-danger p-3 text-sm"><strong>No AI reply for this one.</strong> {d.cannotReplyBecause}</p>
      )}

      <div className="panel grid gap-3 p-4">
        <h3 className="font-semibold">Context and actions</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted">Intent</dt><dd>{item.category ?? 'Not classified yet'}</dd>
          <dt className="text-muted">Sentiment</dt><dd>{item.sentiment ?? 'Not classified yet'}</dd>
          <dt className="text-muted">Urgency</dt><dd>{item.urgency ?? 'Not classified yet'}</dd>
          <dt className="text-muted">Facts used</dt><dd>{d.reply?.facts.length ? d.reply.facts.map((f) => f.label).join(', ') : 'None'}</dd>
        </dl>
        <Can need="editor">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => a.assign(assignee.trim() || null)); }}>
          <label className="field"><span className="label">Assigned to</span><input className="input" value={assignee} maxLength={60} onChange={(e) => setAssignee(e.target.value)} /></label>
          <button type="submit" className="btn btn-secondary" disabled={act.isPending || assignee.trim() === (item.assignee ?? '')}>Save</button>
        </form>
        </Can>
        <Can need="editor">
        <div className="flex flex-wrap gap-2">
          {item.status !== 'waiting' ? <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => run(() => a.status('waiting'))}>Mark waiting</button> : null}
          {item.status !== 'done' ? <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => run(() => a.status('done'))}>Mark done</button> : <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => run(() => a.status('open'))}>Reopen</button>}
          {item.kind === 'comment' ? <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => run(() => a.hide(!item.platformHidden, true))}>{item.platformHidden ? `Show on ${item.platform}` : `Hide on ${item.platform}`}</button> : null}
          {!item.escalatedAt ? <button type="button" className="btn btn-secondary" onClick={() => setAsking((v) => !v)} aria-expanded={asking}>Hand to human</button> : null}
        </div>
        </Can>
        {asking ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => a.escalate(reason.trim()).then(() => { setAsking(false); setReason(''); })); }}>
            <label className="field min-w-[16rem] flex-1"><span className="label">Why does a person need to handle this?</span><input className="input" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="submit" className="btn btn-primary" disabled={act.isPending || reason.trim().length < 3}>Escalate</button>
          </form>
        ) : null}
        <MutationError error={act.error} />
      </div>
    </div>
  );
}

function ReplyBox({ brandId, d, tz }: { brandId: string; d: Detail; tz: string }) {
  const r = d.reply;
  const a = actions(brandId, d.item.id);
  const [text, setText] = useState(r?.text ?? '');
  useEffect(() => setText(r?.text ?? ''), [r?.revision, r?.text]);
  const act = useAct(brandId, (fn: () => Promise<unknown>) => fn());
  const busy = act.isPending;
  const dirty = !!r && text.trim() !== r.text;
  const locked = !!r && ['sending', 'sent', 'unknown'].includes(r.state);

  return (
    <div className="panel grid gap-3 border-brand p-4" aria-label="Reply">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{r?.origin === 'model' ? 'Draft reply by the Community role' : 'Reply'}</h3>
        {r ? <Chip tone={r.state === 'sent' ? 'good' : r.state === 'failed' || r.state === 'unknown' ? 'danger' : 'warn'}>{REPLY_STATE[r.state]}</Chip> : null}
      </div>
      {!r ? (
        <Can need="editor">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act.mutate(() => a.draft())}>{busy ? 'Drafting…' : 'Draft a reply'}</button>
            <span className="text-sm text-muted">One paid model call. It may use only your approved facts.</span>
          </div>
        </Can>
      ) : (
        <>
          <label className="field"><span className="label">Reply text</span>
            <textarea className="input min-h-28" value={text} maxLength={1000} disabled={locked || busy} onChange={(e) => setText(e.target.value)} />
          </label>
          {r.flags.length ? (
            <div role="alert" className="rounded-md bg-[color-mix(in_oklab,var(--theme-highlight)_30%,transparent)] p-3 text-sm">
              <strong>Check before sending:</strong> no approved fact backs {r.flags.length === 1 ? 'this' : 'these'}. Confirm it in Brand, or reword or remove it.
              <ul className="mt-1 list-disc pl-5">{r.flags.map((f) => <li key={f.text}>“{f.text}” <span className="text-muted">({f.reason})</span></li>)}</ul>
            </div>
          ) : null}
          {r.facts.length ? <p className="text-xs text-muted">Facts used: {r.facts.map((f) => `${f.label}: ${f.value}`).join(' · ')}</p> : null}
          {r.state === 'unknown' ? (
            <div role="alert" className="grid gap-2 text-sm">
              <p><strong>It is not known whether this was posted.</strong> {r.error} It will not be sent again until you say.</p>
              <Can need="approver">
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act.mutate(() => a.resolve(true))}>It was posted</button>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act.mutate(() => a.resolve(false))}>It was not posted</button>
                </div>
              </Can>
            </div>
          ) : null}
          {r.state === 'failed' ? <p role="alert" className="text-sm text-danger">Not sent: {r.error}{r.retryable ? ' You can try again.' : ' Edit the reply to approve it again.'}</p> : null}
          {r.state === 'sent' && r.sentAt ? <p className="text-sm text-success">Sent <Time iso={r.sentAt} tz={tz} />.</p> : null}
          {!locked ? (
            <div className="flex flex-wrap gap-2">
              {dirty ? <Can need="editor"><button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => act.mutate(() => a.edit(text))}>Save edit</button></Can> : null}
              {!dirty && r.state === 'draft' ? (
                <Can need="approver"><button type="button" className="btn btn-primary" disabled={busy || r.flags.length > 0} onClick={() => act.mutate(async () => { await a.approve({ revision: r.revision, payloadHash: r.payloadHash }); await a.send(); })}>Approve and send</button></Can>
              ) : null}
              {!dirty && (r.state === 'approved' || (r.state === 'failed' && r.retryable)) ? <Can need="approver"><button type="button" className="btn btn-primary" disabled={busy} onClick={() => act.mutate(() => a.send())}>Send</button></Can> : null}
              <Can need="editor"><button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act.mutate(() => a.draft())}>Draft again</button></Can>
            </div>
          ) : null}
        </>
      )}
      <p className="text-xs text-muted">A reply in a public thread is a public action, so you approve it first. Approving binds to this exact text; an edit needs a new approval.</p>
      <MutationError error={act.error} />
    </div>
  );
}
