'use client';

import { useState, type FormEvent } from 'react';
import { Async, Can, MutationError, StatusBadge, Time, useMe } from '@/components/app';
import { ConsentChips, Chip, SlaChip, StageChip } from './chips';
import { actions, CHANNEL_LABEL, CHANNELS, METHODS, SOURCE_LABEL, STAGES, useAct, useDetail, type Channel, type Detail, type Stage } from './lib';

export function ContactDetail({ brandId, id, tz }: { brandId: string; id: string; tz: string }) {
  const q = useDetail(brandId, id);
  return (
    <section aria-label="Contact" className="grid gap-4">
      <Async q={q} what="contact">{(d) => <Body key={d.contact.id} brandId={brandId} d={d} tz={tz} />}</Async>
    </section>
  );
}

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="flex justify-between gap-3 text-sm"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right font-medium break-words">{children}</dd></div>
);

function Body({ brandId, d, tz }: { brandId: string; d: Detail; tz: string }) {
  const c = d.contact;
  const a = actions(brandId, c.id);
  const me = useMe().data?.user.name;
  const act = useAct(brandId, (fn: () => Promise<unknown>) => fn());
  const run = (fn: () => Promise<unknown>) => act.mutate(fn);
  const [note, setNote] = useState('');
  const [next, setNext] = useState(c.nextAction ?? '');
  const [why, setWhy] = useState('');
  const [asking, setAsking] = useState(false);

  return (
    <div className="grid gap-4">
      <div className="panel grid gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-lg font-semibold break-words">{c.name}</h2>
          <span className="flex flex-wrap gap-1.5"><StageChip stage={c.stage} />{c.assignee ? null : <Chip tone="danger">Unassigned</Chip>}</span>
        </div>
        <dl className="grid gap-2">
          <Row k="Email">{c.email ?? <span className="text-muted">Not known</span>}</Row>
          <Row k="Phone">{c.phone ?? <span className="text-muted">Not known</span>}</Row>
          <Row k="Source">{SOURCE_LABEL[c.source]}{c.sourceDetail ? `, ${c.sourceDetail}` : ''}</Row>
          {c.campaign ? <Row k="Campaign">{c.campaign}</Row> : null}
          {c.intent ? <Row k="Intent">{c.intent}</Row> : null}
          <Row k="Owner">{c.assignee ?? 'Unassigned'}</Row>
          <Row k="First-owner SLA"><SlaChip sla={c.sla} /></Row>
          {c.disqualifiedReason ? <Row k="Disqualified because">{c.disqualifiedReason}</Row> : null}
        </dl>
        {c.masked ? <p className="hint">Email and phone are masked for your role. An Editor or higher sees them.</p> : null}
        <MutationError error={act.error} />
        <Can need="editor">
          <div className="flex flex-wrap gap-2">
            {me && c.assignee !== me ? <button type="button" className="btn btn-primary" disabled={act.isPending} onClick={() => run(() => a.assign(me))}>Assign to me</button> : null}
            {c.assignee ? <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => run(() => a.assign(null))}>Remove owner</button> : null}
            {c.stage !== 'disqualified' ? <button type="button" className="btn btn-secondary" onClick={() => setAsking(true)}>Disqualify</button> : null}
          </div>
          <label className="field">
            <span className="label">Stage</span>
            <select className="input" value={c.stage} onChange={(e) => { const s = e.target.value as Stage; if (s === 'disqualified') setAsking(true); else run(() => a.stage(s)); }}>
              {STAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {asking ? (
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); run(() => a.stage('disqualified', why)); setAsking(false); setWhy(''); }}>
              <label className="field"><span className="label">Why is this lead disqualified?</span><input className="input" value={why} onChange={(e) => setWhy(e.target.value)} required maxLength={300} /></label>
              <div className="flex gap-2"><button type="submit" className="btn btn-danger" disabled={!why.trim()}>Disqualify lead</button><button type="button" className="btn btn-quiet" onClick={() => setAsking(false)}>Cancel</button></div>
            </form>
          ) : null}
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => a.next(next.trim() || null)); }}>
            <label className="field min-w-0 flex-1"><span className="label">Next action</span><input className="input" value={next} onChange={(e) => setNext(e.target.value)} maxLength={160} placeholder="Send price list" /></label>
            <button type="submit" className="btn btn-secondary">Save</button>
          </form>
        </Can>
      </div>

      <div className="panel grid gap-2 p-4">
        <h3 className="font-semibold">Lead score: <span className="num">{c.score}</span></h3>
        <ul className="grid gap-1 text-sm">{c.scoreReasons.map((r) => <li key={r.label} className="flex justify-between gap-3"><span>{r.label}</span><span className="num text-muted">{r.points > 0 ? `+${r.points}` : r.points}</span></li>)}</ul>
      </div>

      <ConsentPanel brandId={brandId} d={d} tz={tz} />

      <div className="panel grid gap-3 p-4">
        <h3 className="font-semibold">Notes</h3>
        <Can need="editor">
          <form className="grid gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); run(() => a.note(note)); setNote(''); }}>
            <label className="field"><span className="label">Add a note</span><textarea className="input h-20 py-2" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} /></label>
            <button type="submit" className="btn btn-secondary justify-self-start" disabled={!note.trim() || act.isPending}>Add note</button>
          </form>
        </Can>
        {d.notes.length === 0 ? <p className="text-sm text-muted">No notes yet.</p> : (
          <ul className="grid gap-2">{d.notes.map((n) => <li key={n.id} className="text-sm"><p className="whitespace-pre-wrap">{n.body}</p><p className="text-xs text-muted">{n.author}, <Time iso={n.createdAt} tz={tz} /></p></li>)}</ul>
        )}
      </div>

      <div className="panel grid gap-2 p-4">
        <h3 className="font-semibold">Timeline</h3>
        <ol className="grid gap-1.5 text-sm">{d.activity.map((e) => <li key={e.id}><span>{e.detail}</span> <span className="text-xs text-muted">{e.actor}, <Time iso={e.createdAt} tz={tz} /></span></li>)}</ol>
      </div>
    </div>
  );
}

function ConsentPanel({ brandId, d, tz }: { brandId: string; d: Detail; tz: string }) {
  const c = d.contact;
  const act = useAct(brandId, (v: Parameters<ReturnType<typeof actions>['consent']>[0]) => actions(brandId, c.id).consent(v));
  const [open, setOpen] = useState(false);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    act.mutate(
      { channel: f.get('channel') as Channel, purpose: String(f.get('purpose')), status: f.get('status') as 'granted' | 'withdrawn', method: f.get('method') as never, proof: String(f.get('proof')) },
      { onSuccess: () => setOpen(false) },
    );
  };
  return (
    <div className="panel grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Consent</h3>
        <ConsentChips consent={c.consent} />
      </div>
      <p className="hint">No journey or message may reach this person on a channel without a consent record for it. A withdrawal is a new record; earlier ones stay.</p>
      {d.consents.length === 0 ? <p className="text-sm text-muted">No consent recorded: nothing may be sent.</p> : (
        <ul className="grid gap-2 text-sm">
          {d.consents.map((r) => (
            <li key={r.id} className="grid gap-0.5">
              <span className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status === 'granted' ? 'approved' : 'expired'} label={`${CHANNEL_LABEL[r.channel]} ${r.status === 'granted' ? 'opted in' : 'withdrawn'}`} /><span>{r.purpose}</span></span>
              <span className="text-xs text-muted">{METHODS.find(([m]) => m === r.method)?.[1]}; proof: {r.proof}; <Time iso={r.at} tz={tz} />, recorded by {r.recordedBy}</span>
            </li>
          ))}
        </ul>
      )}
      <Can need="editor">
        {open ? (
          <form className="grid gap-2" onSubmit={submit}>
            <div className="grid grid-cols-2 gap-2">
              <label className="field"><span className="label">Channel</span><select name="channel" className="input">{CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label className="field"><span className="label">Record</span><select name="status" className="input"><option value="granted">Opted in</option><option value="withdrawn">Withdrawn</option></select></label>
            </div>
            <label className="field"><span className="label">What they agreed to</span><input name="purpose" className="input" required minLength={3} maxLength={200} placeholder="Marketing messages about new teas" /></label>
            <label className="field"><span className="label">How</span><select name="method" className="input">{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="field"><span className="label">Proof</span><input name="proof" className="input" required minLength={3} maxLength={500} placeholder="Form submission 41, or message log reference" /></label>
            <MutationError error={act.error} />
            <div className="flex gap-2"><button type="submit" className="btn btn-primary" disabled={act.isPending}>Save consent record</button><button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>Cancel</button></div>
          </form>
        ) : <button type="button" className="btn btn-secondary justify-self-start" onClick={() => setOpen(true)}>Record consent</button>}
      </Can>
    </div>
  );
}
