'use client';

import { useQuery } from '@tanstack/react-query';
import { Clock3, GitCompareArrows, X } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { Async, Can, MutationError, PageHeader, ReadOnlyNote, StateBlock, StatusBadge, Time, useAct, useBrandId } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { label } from '@/lib/labels';
import { formatDateOnly } from '@/lib/time';
import { useFacts, valueText, Value, type Fact } from './data';

type Counts = Schemas['FactCounts'];
type Filter = 'all' | 'approved' | 'unverified' | 'inferred' | 'conflicting' | 'expiringSoon' | 'expired' | 'rejected';

const SOON_DAYS = 30;
const DAY = 86_400_000;
const key = (b: string, name: string, ...more: string[]) => ['kb', b, name, ...more] as const;
const bp = (brandId: string) => ({ params: { path: { brandId } } });

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'approved', label: 'Approved' }, { id: 'unverified', label: 'Unverified' }, { id: 'inferred', label: 'Inferred' },
  { id: 'conflicting', label: 'Conflicting' }, { id: 'expiringSoon', label: 'Expiring soon' }, { id: 'expired', label: 'Expired' }, { id: 'rejected', label: 'Rejected' },
];

/** The days until a fact ends: negative once it has ended, null with no end date. */
const daysLeft = (f: Fact, now: number) => (f.expiresAt ? Math.ceil((Date.parse(f.expiresAt) - now) / DAY) : null);
const soon = (f: Fact, now: number) => f.status === 'approved' && f.expiresAt !== null && Date.parse(f.expiresAt) >= now && Date.parse(f.expiresAt) - now <= SOON_DAYS * DAY;
const matches = (f: Fact, id: Filter, now: number) => (id === 'all' ? true : id === 'expiringSoon' ? soon(f, now) : f.status === id);
/** A short, readable handle: each version of a fact has its own id, so this is the first eight characters of the current one. */
const shortId = (id: string) => `F-${id.slice(0, 8)}`;
const sourceName = (f: Fact) => (!f.source ? null : f.source.kind === 'page' ? String(f.source.meta.title ?? f.source.uri) : String(f.source.meta.filename ?? 'Uploaded file'));

export function KnowledgeScreen() {
  const brandId = useBrandId()!;
  const facts = useFacts(brandId);
  const counts = useQuery({ queryKey: key(brandId, 'counts'), queryFn: () => unwrap(api.GET('/api/brands/{brandId}/knowledge/facts/counts', bp(brandId))) });
  const [tab, setTab] = useState<'facts' | 'history'>('facts');
  return (
    <>
      <PageHeader title="Brand knowledge" description="The source of truth for what the brand may say. Every fact has a source, a verifier, a date and an expiry." />
      <ReadOnlyNote need="approver" />
      <div role="tablist" aria-label="Knowledge views" className="mb-4 flex gap-5 border-b border-line">
        {(['facts', 'history'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-0.5 py-2 text-sm font-semibold ${tab === t ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
            {t === 'facts' ? 'Facts and claims' : 'Change history'}
          </button>
        ))}
      </div>
      {tab === 'history' ? <History brandId={brandId} /> : (
        <Async q={facts} what="facts" rows={6}>{(items) => <Facts brandId={brandId} facts={items.filter((f) => f.isCurrent)} counts={counts.data} />}</Async>
      )}
    </>
  );
}

function Facts({ brandId, facts, counts }: { brandId: string; facts: Fact[]; counts: Counts | undefined }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const now = Date.now();
  if (facts.length === 0)
    return (
      <StateBlock state="empty" title="No facts yet" action={<Link className="btn btn-primary" href={`/app/b/${brandId}/brand/sources`}>Add sources and import</Link>}>
        Facts come from an import or from what you type. Until at least one fact is approved, nothing can be planned or written.
      </StateBlock>
    );
  const rows = facts.filter((f) => matches(f, filter, now));
  // The panel follows the fact through its versions: a new version has a new id and names the old one.
  const open = facts.find((f) => f.id === openId) ?? null;
  return (
    <div className="grid gap-4">
      {counts && counts.conflicting > 0 ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger bg-[color-mix(in_oklab,var(--theme-danger)_9%,transparent)] px-4 py-3">
          <p className="min-w-0"><GitCompareArrows className="mr-2 inline size-4 text-danger" aria-hidden />{counts.conflicting} {counts.conflicting === 1 ? 'fact has' : 'facts have'} two answers. Posts that use them are blocked until one is chosen.</p>
          <Link className="btn btn-primary" href={`/app/b/${brandId}/brand/review?status=conflicting`}>Choose the correct answer</Link>
        </div>
      ) : null}
      {counts && counts.expired > 0 ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-line bg-panel px-4 py-3">
          <Clock3 className="size-4 shrink-0" aria-hidden />
          <p>{counts.expired} {counts.expired === 1 ? 'fact has' : 'facts have'} expired. Drafts that cite {counts.expired === 1 ? 'it' : 'them'} lost their approval and cannot be approved until the fact is re-verified or the claim is removed.</p>
        </div>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <section className="panel grid gap-3 p-4" aria-label="Facts and claims">
          <div role="group" aria-label="Filter by state" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => {
              const n = counts ? counts[f.id === 'all' ? 'all' : f.id] : null;
              return (
                <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}
                  className={`rounded-full border px-3 py-1 text-sm font-medium ${filter === f.id ? 'border-ink bg-ink text-bg' : 'border-line text-ink hover:border-line-strong'}`}>
                  {f.label}{n === null ? '' : <span className="num"> {n}</span>}
                </button>
              );
            })}
          </div>
          {rows.length === 0 ? (
            <p className="py-6 text-center text-muted">No fact is {FILTERS.find((f) => f.id === filter)!.label.toLowerCase()}.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-muted">
                    {['ID', 'Fact', 'Value', 'Source', 'Verifier', 'Verified', 'Expires', 'State'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((f) => <Row key={f.id} f={f} now={now} selected={open?.id === f.id} onOpen={() => setOpenId(f.id)} />)}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-sm text-muted">A fact with no source or no verifier is never treated as an approved claim. Public copy can only use approved, unexpired facts.</p>
        </section>
        {open ? <Panel key={open.id} brandId={brandId} f={open} now={now} onClose={() => setOpenId(null)} /> : (
          <p className="panel p-4 text-muted">Open a fact to see where it is used, who verified it and its history.</p>
        )}
      </div>
    </div>
  );
}

function Row({ f, now, selected, onOpen }: { f: Fact; now: number; selected: boolean; onOpen: () => void }) {
  const left = daysLeft(f, now);
  const name = f.subjectName ? `${f.fieldLabel}, ${f.subjectName}` : f.fieldLabel;
  return (
    <tr data-fact={f.id} aria-selected={selected} className={`border-b border-line align-top last:border-0 ${selected ? 'bg-[color-mix(in_oklab,var(--theme-brand)_8%,transparent)]' : ''}`}>
      <td className="py-2 pr-3 font-mono text-xs"><button type="button" className="underline decoration-line-strong" onClick={onOpen} aria-label={`Open ${shortId(f.id)}: ${name}`}>{shortId(f.id)}</button></td>
      <td className="py-2 pr-3 font-medium">{name}</td>
      <td className="max-w-[16ch] py-2 pr-3 break-words">{valueText(f.value, f.unit)}</td>
      <td className="py-2 pr-3 text-muted">{sourceName(f) ?? (f.origin === 'owner' ? 'Typed by the owner' : '(none)')}</td>
      <td className="py-2 pr-3">{f.verifiedBy ?? <span className="text-muted">(none)</span>}</td>
      <td className="num py-2 pr-3">{f.verifiedAt ? formatDateOnly(f.verifiedAt) : <span className="text-muted">(none)</span>}</td>
      <td className="num py-2 pr-3">{f.expiresAt ? formatDateOnly(f.expiresAt) : <span className="text-muted">(none)</span>}</td>
      <td className="py-2">
        <StatusBadge status={f.status} />
        {soon(f, now) ? <span className="mt-1 block text-xs font-medium">Expires in {left} {left === 1 ? 'day' : 'days'}</span> : null}
      </td>
    </tr>
  );
}

function Panel({ brandId, f, now, onClose }: { brandId: string; f: Fact; now: number; onClose: () => void }) {
  const hid = useId();
  const [mode, setMode] = useState<'view' | 'reverify' | 'expire'>('view');
  const usage = useQuery({ queryKey: key(brandId, 'usage', f.id), queryFn: () => unwrap(api.GET('/api/brands/{brandId}/approve/facts/{factId}/usage', { params: { path: { brandId, factId: f.id } } })) });
  const history = useQuery({ queryKey: key(brandId, 'fact-history', f.id), queryFn: () => unwrap(api.GET('/api/brands/{brandId}/knowledge/facts/{id}/history', { params: { path: { brandId, id: f.id } } })) });
  const name = f.subjectName ? `${f.fieldLabel}, ${f.subjectName}` : f.fieldLabel;
  const canAct = f.status === 'approved' || f.status === 'expired';
  const left = daysLeft(f, now);
  const drafts = usage.data?.drafts ?? [];
  return (
    <aside aria-labelledby={hid} className="panel grid gap-4 p-4 lg:sticky lg:top-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs text-muted">{shortId(f.id)} · version {f.version}</p>
          <h2 id={hid} className="text-lg font-semibold break-words">{name}</h2>
        </div>
        <button type="button" className="btn btn-quiet shrink-0" onClick={onClose} aria-label="Close the panel"><X className="size-4" aria-hidden /></button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={f.status} />
        {soon(f, now) ? <span className="text-sm font-medium">Expires in {left} {left === 1 ? 'day' : 'days'}</span> : null}
        {usage.data ? <span className="text-sm text-muted">{drafts.length} {drafts.length === 1 ? 'draft' : 'drafts'} use it</span> : null}
      </div>
      <dl className="grid gap-2 text-sm">
        <Line k="Value"><Value value={f.value} unit={f.unit} lang={f.language} /></Line>
        <Line k="Source">{sourceName(f) ?? (f.origin === 'owner' ? 'Typed by the owner' : '(none)')}{f.page ? `, page ${f.page}` : ''}</Line>
        {f.quote ? <Line k="Quote"><span lang={f.language}>“{f.quote}”</span></Line> : null}
        <Line k="Verified by">{f.verifiedBy ?? '(none)'}</Line>
        <Line k="Verified">{f.verifiedAt ? <Time iso={f.verifiedAt} year /> : '(none)'}</Line>
        <Line k="Expires">{f.expiresAt ? formatDateOnly(f.expiresAt) : '(none)'}</Line>
      </dl>

      <section aria-label="Used in" className="grid gap-2">
        <h3 className="text-sm font-semibold">Used in</h3>
        {usage.isPending ? <p className="text-sm text-muted">Looking for drafts…</p> : null}
        {usage.isError ? <p role="alert" className="text-sm text-danger">{usage.error.message}</p> : null}
        {usage.data && drafts.length === 0 ? <p className="text-sm text-muted">No draft cites this fact.</p> : null}
        {drafts.length ? (
          <ul className="grid gap-2">
            {drafts.map((d) => (
              <li key={d.draftId} className="grid gap-1 rounded-md border border-line p-2.5 text-sm">
                <Link href={`/app/b/${brandId}/studio/drafts/${d.draftId}`} className="font-medium underline decoration-line-strong">{label(d.kind)} · {label(d.channel)} · {d.day}</Link>
                <span className="break-words text-muted">{d.excerpt || 'No copy yet'}</span>
                <span className="flex flex-wrap items-center gap-2">
                  {d.state ? <Link href={`/app/b/${brandId}/approve/${d.draftId}`}><StatusBadge status={d.state === 'invalid' ? 'blocked' : d.state} label={d.state === 'invalid' ? 'Approval void' : undefined} /></Link> : <StatusBadge status="draft" />}
                  {d.state === 'invalid' && d.stateReason ? <span className="text-xs text-muted">{d.stateReason}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section aria-label="History" className="grid gap-2">
        <h3 className="text-sm font-semibold">History</h3>
        {history.data ? (
          <ol className="grid gap-1 text-sm text-muted">
            {history.data.map((v) => (
              <li key={v.id}>Version {v.version}: {v.status}{v.verifiedBy ? `, verified by ${v.verifiedBy}` : ''} <span className="num">({formatDateOnly(v.createdAt)})</span></li>
            ))}
          </ol>
        ) : <p className="text-sm text-muted">Loading…</p>}
        <p className="text-xs text-muted">Re-verifying and marking a fact expired are in the Change history tab.</p>
      </section>

      {f.status === 'conflicting' ? (
        <Link className="btn btn-primary justify-self-start" href={`/app/b/${brandId}/brand/review?section=${f.section}`}>Choose the correct answer</Link>
      ) : canAct && mode === 'view' ? (
        <Can need="approver"><div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => setMode('reverify')}>Re-verify and extend</button>
          {f.status === 'approved' ? <button type="button" className="btn btn-secondary" onClick={() => setMode('expire')}>Mark expired</button> : null}
        </div></Can>
      ) : null}
      {mode === 'reverify' ? <Reverify brandId={brandId} f={f} onDone={() => setMode('view')} /> : null}
      {mode === 'expire' ? <Expire brandId={brandId} f={f} drafts={drafts.length} onDone={() => setMode('view')} /> : null}
      {!canAct && f.status !== 'conflicting' ? <p className="text-sm text-muted">Only an approved fact can be re-verified or expired. Approve it on the Review screen first.</p> : null}
    </aside>
  );
}

const Line = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{children}</dd></div>
);

function Reverify({ brandId, f, onDone }: { brandId: string; f: Fact; onDone: () => void }) {
  const id = useId();
  const [verifier, setVerifier] = useState('');
  const [until, setUntil] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const run = useAct(['kb', brandId], async () =>
    unwrap(api.POST('/api/brands/{brandId}/knowledge/facts/{id}/reverify', { params: { path: { brandId, id: f.id } }, body: { verifier, confirmed: true, expiresAt: `${until}T23:59:59Z` } })));
  const today = new Date().toISOString().slice(0, 10);
  const ready = verifier.trim() !== '' && until > today && confirmed;
  return (
    <form className="grid gap-3 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); if (ready) run.mutate(undefined, { onSuccess: onDone }); }}>
      <p className="text-sm">Extending asks the verifier to confirm the source is still true. The change is recorded in the audit log.</p>
      <label className="grid gap-1 text-sm font-medium" htmlFor={`${id}-who`}>Verified by
        <input id={`${id}-who`} className="input" value={verifier} maxLength={100} onChange={(e) => setVerifier(e.target.value)} placeholder="Name of the person who checked" />
      </label>
      <label className="grid gap-1 text-sm font-medium" htmlFor={`${id}-until`}>New end date
        <input id={`${id}-until`} className="input" type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} />
      </label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>The verifier confirmed that “{f.fieldLabel}” is still true at its source.</span></label>
      <MutationError error={run.error} />
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={!ready || run.isPending}>{run.isPending ? 'Saving…' : 'Confirm and extend'}</button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function Expire({ brandId, f, drafts, onDone }: { brandId: string; f: Fact; drafts: number; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const run = useAct(['kb', brandId], async () =>
    unwrap(api.POST('/api/brands/{brandId}/knowledge/facts/{id}/expire', { params: { path: { brandId, id: f.id } }, body: reason.trim() ? { reason: reason.trim() } : {} })));
  return (
    <div className="grid gap-3 rounded-md border border-danger p-3">
      <p className="text-sm">The fact ends now. {drafts ? `${drafts} ${drafts === 1 ? 'draft that uses it loses' : 'drafts that use it lose'} their approval.` : 'No draft uses it.'} Re-verify it later to bring it back.</p>
      <label className="grid gap-1 text-sm font-medium">Why (optional)
        <input className="input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </label>
      <MutationError error={run.error} />
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: onDone })}>{run.isPending ? 'Saving…' : 'Mark expired'}</button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

const ACTION: Record<string, string> = {
  'fact.create': 'Added', 'fact.edit': 'Edited', 'fact.approve': 'Approved', 'fact.reject': 'Rejected', 'fact.propose': 'Proposed by an import', 'fact.conflict': 'Marked conflicting',
  'fact.resolve': 'Conflict resolved', 'fact.expire': 'Marked expired', 'fact.reverify': 'Re-verified and extended',
};

function History({ brandId }: { brandId: string }) {
  const q = useQuery({ queryKey: key(brandId, 'changes'), queryFn: () => unwrap(api.GET('/api/brands/{brandId}/knowledge/facts/changes', bp(brandId))) });
  return (
    <Async q={q} what="change history" rows={5}>
      {(rows) =>
        rows.length === 0 ? (
          <StateBlock state="empty" title="No changes yet">Every approval, edit, expiry and re-verification of a fact is listed here.</StateBlock>
        ) : (
          <section className="panel grid gap-3 p-4" aria-label="Change history">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                <thead><tr className="border-b border-line text-xs text-muted">{['When', 'Who', 'Change', 'Fact', 'Note'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}</tr></thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className="border-b border-line align-top last:border-0">
                      <td className="py-2 pr-3"><Time iso={c.at} year /></td>
                      <td className="py-2 pr-3">{c.actor}</td>
                      <td className="py-2 pr-3 font-medium">{ACTION[c.action] ?? c.action}</td>
                      <td className="py-2 pr-3">{c.label}{c.value !== null ? <span className="block max-w-[28ch] break-words text-xs text-muted">{valueText(c.value)}</span> : null}</td>
                      <td className="py-2 text-muted">{c.reason ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-muted">The last {rows.length} changes, newest first. The full record is in <Link className="underline" href={`/app/b/${brandId}/audit`}>Audit</Link>.</p>
          </section>
        )
      }
    </Async>
  );
}
