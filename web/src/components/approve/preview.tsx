'use client';

import { CircleAlert, Clock3, Lock } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Async, BackLink, Can, MutationError, NeedsRole, PageHeader, StateBlock, Time, useBrandId } from '@/components/app';
import { api, hasStatus, unwrap, type Schemas } from '@/lib/api/client';
import { DestinationFields, useDestination } from './destination';
import { cap, DECISION_LABEL, fmtDay, Notice, NOTE_MIN, RiskTag, StateTag, useAct, useCompare, usePreview, type Preview } from './lib';
import { Media } from './media';
import { label, languageName } from '@/lib/labels';
import { formatDateOnly } from '@/lib/time';

/** `label` is the name of a local in Decision; this one stays reachable there. */
const channelName = label;

type Draft = NonNullable<Preview['draft']>;

export function PreviewScreen() {
  const brandId = useBrandId()!;
  const { draftId } = useParams<{ draftId: string }>();
  const q = usePreview(brandId, draftId);
  const [notice, setNotice] = useState<string | null>(null);
  const hash = q.data?.draft?.payloadHash;
  const seen = useRef<string | null | undefined>(undefined);
  // The content on screen changed under the owner (a refetch brought a new version): say so.
  useEffect(() => {
    if (seen.current !== undefined && seen.current !== hash) setNotice((n) => n ?? 'This draft changed since you opened it.');
    seen.current = hash;
  }, [hash]);
  return (
    <>
      <BackLink href={`/app/b/${brandId}/approve`}>Back to the queue</BackLink>
      <Async q={q} what="preview">
        {(p) => (
          <div className="grid gap-6">
            {notice ? (
              <Notice>
                <p className="font-semibold">{notice} Nothing was approved or rejected.</p>
                <p>The preview below is the new version. Read it again before you decide.</p>
              </Notice>
            ) : null}
            {p.voidedApproval ? (
              <div
                role="alert"
                data-testid="void-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger bg-[color-mix(in_oklab,var(--theme-danger)_9%,transparent)] px-4 py-3 text-sm"
              >
                <p className="max-w-[70ch] break-words">
                  <strong className="font-semibold">The approval of version {p.voidedApproval.approvedVersion} is void.</strong> The
                  draft is now at version {p.voidedApproval.currentVersion}. An approval for version {p.voidedApproval.approvedVersion}{' '}
                  can never publish version {p.voidedApproval.currentVersion}: approve version {p.voidedApproval.currentVersion}{' '}
                  instead.
                </p>
                <a className="btn btn-secondary" href="#decision-h">
                  Open version {p.voidedApproval.currentVersion}
                </a>
              </div>
            ) : null}
            {p.draft ? (
              <Body brandId={brandId} draftId={draftId} p={p} d={p.draft} onChanged={setNotice} onDecided={() => setNotice(null)} />
            ) : (
              <StateBlock state="stale" title="Studio no longer has this draft">
                It was deleted or is no longer ready. Any approval it had is no longer valid. The decisions already made are kept
                below.
              </StateBlock>
            )}
            <History decisions={p.history} />
          </div>
        )}
      </Async>
    </>
  );
}

function Body({
  brandId,
  draftId,
  p,
  d,
  onChanged,
  onDecided,
}: {
  brandId: string;
  draftId: string;
  p: Preview;
  d: Draft;
  onChanged: (m: string) => void;
  onDecided: () => void;
}) {
  const copies = d.content.copies;
  const [compare, setCompare] = useState(false);
  return (
    <>
      <PageHeader
        title={`Approve version ${d.version}`}
        description={
          <>
            {d.kind === 'own' ? (
              <>Your own post, for <strong className="font-semibold text-ink">{d.channels.map((c) => label(c)).join(', ')}</strong>. Pick the account and the time below.</>
            ) : (
              <>Goes out on <strong className="font-semibold text-ink">{label(d.channel)}</strong> on <strong className="font-semibold text-ink">{fmtDay(d.day)}</strong>. {label(d.kind)}{d.pillar ? `, ${label(d.pillar)}` : ''}.</>
            )}
            {p.stateReason ? <span className="mt-1 block text-sm break-words">{p.stateReason}</span> : null}
          </>
        }
        actions={
          <>
            <StateTag state={p.state} />
            <RiskTag risk={d.risk} />
          </>
        }
      />
      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid gap-8">
          <section aria-labelledby="as-h" className="panel grid gap-5 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="grid gap-1">
                <h2 id="as-h" className="text-xl font-semibold">
                  Exactly as it will appear
                </h2>
                <p className="text-sm text-muted">This is the whole post: what you see here is what is published under your name.</p>
              </div>
              <button type="button" className="btn btn-quiet" aria-expanded={compare} onClick={() => setCompare((c) => !c)}>
                {compare ? 'Hide comparison' : 'Compare with previous version'}
              </button>
            </div>
            {compare ? <CompareView brandId={brandId} draftId={draftId} /> : null}
            {d.renders.length > 0 ? (
              <Media d={d} />
            ) : d.kind !== 'post' ? (
              <StateBlock state="partial" size="inline" title="Nothing has been rendered for this version">
                The images or video are missing, so there is nothing to approve yet.
              </StateBlock>
            ) : null}
            <ForOnePlatform d={d} />
            {copies.map((c) => (
              <div key={c.language} lang={c.language} className="grid gap-2 border-t border-line pt-4">
                <p className="text-xs font-semibold tracking-wide text-muted uppercase">Caption · {languageName(c.language)}</p>
                <p className="max-w-[65ch] text-lg leading-relaxed break-words whitespace-pre-wrap">
                  {c.sentences.map((s) => s.text).join(' ')}
                </p>
                {c.hashtags.length ? (
                  <p className="max-w-[65ch] break-words text-brand">{c.hashtags.map((h) => `#${h}`).join(' ')}</p>
                ) : null}
                {c.cta ? (
                  <p className="max-w-[65ch] break-words">
                    <span className="text-sm text-muted">Call to action: </span>
                    <strong className="font-semibold">{c.cta}</strong>
                  </p>
                ) : null}
              </div>
            ))}
            {copies.length === 0 ? <StateBlock state="empty" size="inline" title="This version has no copy" /> : null}
          </section>
          <Facts d={d} />
          <Findings d={d} />
        </div>
        <Can need="approver" fallback={<aside aria-label="Decision" className="panel p-5 lg:sticky lg:top-6"><NeedsRole need="approver" /></aside>}>
          <Decision key={`${d.version}-${d.payloadHash}`} brandId={brandId} draftId={draftId} p={p} d={d} onChanged={onChanged} onDecided={onDecided} />
        </Can>
      </div>
    </>
  );
}

const STATUS_MARK = { same: '', changed: 'Changed', added: 'Added', removed: 'Removed' } as const;
const FACT_MARK = { kept: 'Kept', added: 'Added', removed: 'Removed' } as const;

function CompareView({ brandId, draftId }: { brandId: string; draftId: string }) {
  const q = useCompare(brandId, draftId, true);
  return (
    <div data-testid="compare" className="grid gap-4 rounded-lg border border-line p-4">
      <Async q={q} what="comparison">
        {(c) =>
          c.previousVersion === null ? (
            <p className="text-sm text-muted">This is the first version, so there is nothing to compare it with.</p>
          ) : (
            <>
              <h3 className="font-semibold">
                Version {c.previousVersion} → version {c.version}:{' '}
                {c.changed === 0 ? 'no change in copy or facts' : `${c.changed} change${c.changed === 1 ? '' : 's'}`}
              </h3>
              <ul aria-label="Copy changes" className="grid gap-3">
                {c.rows
                  .filter((r) => r.status !== 'same')
                  .map((r) => (
                    <li key={r.where} className="grid gap-1 text-sm">
                      <p className="font-semibold">
                        {cap(r.where)} <span className="font-normal text-muted">· {STATUS_MARK[r.status]}</span>
                      </p>
                      {r.before !== null ? (
                        <p className="break-words text-danger line-through decoration-1">
                          <span className="sr-only">Before: </span>
                          {r.before}
                        </p>
                      ) : null}
                      {r.after !== null ? (
                        <p className="break-words text-success">
                          <span className="sr-only">Now: </span>
                          {r.after}
                        </p>
                      ) : null}
                    </li>
                  ))}
                {c.rows.every((r) => r.status === 'same') ? <li className="text-sm text-muted">The copy is the same.</li> : null}
              </ul>
              <div className="grid gap-1 border-t border-line pt-3 text-sm">
                <h4 className="font-semibold">Facts used</h4>
                <ul aria-label="Fact changes" className="grid gap-0.5">
                  {c.facts.map((f) => (
                    <li key={f.id} className="break-words">
                      <span className={f.status === 'added' ? 'text-success' : f.status === 'removed' ? 'text-danger' : 'text-muted'}>
                        {FACT_MARK[f.status]}
                      </span>{' '}
                      · {f.label ?? `${f.id} (not approved today)`}
                    </li>
                  ))}
                  {c.facts.length === 0 ? <li className="text-muted">Neither version cites a fact.</li> : null}
                </ul>
              </div>
            </>
          )
        }
      </Async>
    </div>
  );
}

function Facts({ d }: { d: Draft }) {
  return (
    <section aria-labelledby="facts-h" className="grid gap-3">
      <h2 id="facts-h" className="text-xl font-semibold">
        Facts it cites
      </h2>
      {d.facts.length === 0 && d.missingFactIds.length === 0 ? (
        <StateBlock state="empty" size="inline" title="It cites no facts" />
      ) : (
        <ul aria-label="Cited facts" className="panel divide-y divide-line">
          {d.facts.map((f) => (
            <li key={f.id} className="grid gap-0.5 px-4 py-3">
              <span className="font-medium break-words">
                {f.subjectName ? `${f.subjectName}: ` : ''}
                {label(f.field)} ={' '}
                {typeof f.value === 'string' || typeof f.value === 'number' ? String(f.value) : JSON.stringify(f.value)}
                {f.unit ? ` ${f.unit}` : ''}
              </span>
              <span className="text-sm text-muted">
                {label(f.section)} · approved{f.expiresAt ? `, valid until ${formatDateOnly(f.expiresAt)}` : ''}
              </span>
            </li>
          ))}
          {d.missingFactIds.map((id) => (
            <li key={id} className="px-4 py-3 text-sm text-danger">
              A cited fact ({id}) is not approved today.
            </li>
          ))}
        </ul>
      )}
      {d.leftOut.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="font-semibold">Left out of this version</h3>
          <ul aria-label="Left out" className="grid gap-1 text-sm">
            {d.leftOut.map((l, i) => (
              <li key={i} lang={l.language} className="break-words">
                {l.text}{' '}
                <span className="text-muted">
                  ({languageName(l.language)}, {l.reason})
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Findings({ d }: { d: Draft }) {
  if (d.findings.length === 0) return null;
  return (
    <section aria-labelledby="find-h" className="grid gap-3">
      <h2 id="find-h" className="text-xl font-semibold">
        Checks
      </h2>
      <ul className="panel divide-y divide-line">
        {d.findings.map((f, i) => (
          <li key={i} className="flex items-start gap-3 px-4 py-3">
            <CircleAlert className={`mt-0.5 size-4 shrink-0 ${f.blocking ? 'text-danger' : 'text-muted'}`} aria-hidden />
            <span className="break-words">
              <strong className="font-semibold">{f.blocking ? 'Blocks approval' : 'Note'}</strong> · {f.where}: {f.message}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---- the decision --------------------------------------------------------------------------------

type Sent =
  | { to: 'approve'; body: Schemas['ApproveApprove'] }
  | { to: 'post'; body: Schemas['PublishPostCreate'] }
  | { to: 'reject'; body: Schemas['ApproveReject'] }
  | { to: 'request-changes'; body: Schemas['ApproveRequestChanges'] };

function Decision({
  brandId,
  draftId,
  p,
  d,
  onChanged,
  onDecided,
}: {
  brandId: string;
  draftId: string;
  p: Preview;
  d: Draft;
  onChanged: (m: string) => void;
  onDecided: () => void;
}) {
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [delivery, report] = useState('');
  const act = useAct(brandId, async (v: Sent) => {
    const params = { params: { path: { brandId, draftId } } };
    // An own post is approved and scheduled to every ticked account in one go, or not at all.
    if (v.to === 'post') {
      const { jobs } = await unwrap(api.POST('/api/brands/{brandId}/publish/post', { params: { path: { brandId } }, body: v.body }));
      report(`Queued for ${jobs.length} ${jobs.length === 1 ? 'account' : 'accounts'}. Follow it in Publish.`);
      return jobs;
    }
    return v.to === 'approve'
      ? unwrap(api.POST('/api/brands/{brandId}/approve/queue/{draftId}/approve', { ...params, body: v.body }))
      : v.to === 'reject'
        ? unwrap(api.POST('/api/brands/{brandId}/approve/queue/{draftId}/reject', { ...params, body: v.body }))
        : unwrap(api.POST('/api/brands/{brandId}/approve/queue/{draftId}/request-changes', { ...params, body: v.body }));
  });
  const [asking, setAsking] = useState(false);
  const [changes, setChanges] = useState('');
  const where = useDestination(brandId, d.channel, d.day, d.channels);
  const hash = d.payloadHash;
  const noteOk = !d.noteRequired || note.trim().length >= NOTE_MIN;
  const send = (v: Sent) =>
    act.mutate(v, {
      onSuccess: () => {
        setRejecting(false);
        setAsking(false);
        onDecided();
      },
      // Never retried: a refused decision reloads the preview (onSettled) and asks for another look.
      onError: (e) => {
        if (hasStatus(e, 409)) onChanged(e.code === 'changed' ? 'This draft changed since you opened it.' : `Not done: ${e.message}.`);
      },
    });
  const conflict = hasStatus(act.error, 409);
  const first = p.state === 'waiting';
  // A lapsed (expired or no longer valid) or rejected version the server would take a new approval for.
  const again = !first && (p.state === 'expired' || p.state === 'invalid' || p.state === 'rejected') && d.canApprove;
  const withdrawable = (p.state === 'approved' || p.state === 'paused') && d.canReject;

  if (!hash || (!first && !again)) {
    return (
      <aside aria-label="Decision" className="panel grid gap-3 p-5 lg:sticky lg:top-6">
        <h2 className="text-lg font-semibold">
          {p.state === 'approved' || p.state === 'paused'
            ? 'You approved this version'
            : p.state === 'rejected'
              ? 'You rejected this version'
              : p.state === 'changes_requested'
                ? 'You asked for changes'
                : 'No decision to make'}
        </h2>
        <StateTag state={p.state} />
        <p className="text-sm break-words text-muted">
          {p.stateReason ??
            (p.state === 'approved'
              ? 'Valid until the approval runs out or something it depends on changes.'
              : 'A decision is recorded once for each version.')}
        </p>
        {p.state === 'changes_requested' ? (
          <p className="text-sm">The draft is back in Studio with your note. It returns to the queue when it is marked ready again.</p>
        ) : null}
        {p.state === 'approved' || p.state === 'paused' ? (
          <p className="flex items-start gap-2 text-sm">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
            Any later edit makes a new version. It comes back for a new decision, and this approval stops counting.
          </p>
        ) : null}
        {delivery && <p role="status">{delivery}</p>}
        {withdrawable && hash ? (
          <div className="grid gap-3 border-t border-line pt-4">
            {rejecting ? (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (reason.trim()) send({ to: 'reject', body: { payloadHash: hash, reason: reason.trim() } });
                }}
              >
                <div className="field">
                  <label className="label" htmlFor="withdraw-reason">
                    Why are you withdrawing it? (required)
                  </label>
                  <textarea
                    id="withdraw-reason"
                    className="input h-auto min-h-20 py-2"
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    autoFocus
                  />
                  <p className="hint">The approval ends now. You can approve this version again afterwards.</p>
                </div>
                <MutationError error={conflict ? null : act.error} />
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-secondary" disabled={!reason.trim() || act.isPending}>
                    Withdraw approval
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => setRejecting(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button type="button" className="btn btn-secondary justify-self-start" onClick={() => setRejecting(true)}>
                Withdraw approval…
              </button>
            )}
          </div>
        ) : null}
      </aside>
    );
  }
  const label = first ? `Approve version ${d.version}` : 'Approve again';
  return (
    <aside aria-label="Decision" className="panel grid gap-5 p-5 lg:sticky lg:top-6">
      <div className="grid gap-2">
        <h2 id="decision-h" className="text-lg font-semibold">
          {first ? 'Your decision' : p.state === 'rejected' ? 'You rejected this version' : 'This approval no longer counts'}
        </h2>
        {!first ? (
          <p className="text-sm break-words text-muted">
            {p.stateReason ?? (p.state === 'rejected' ? 'You can still approve this same version.' : null)}
          </p>
        ) : null}
        {!first ? (
          <p className="text-sm">The same version can be approved again. Every check runs again, on what is shown here.</p>
        ) : null}
        <p>
          You are approving <strong className="font-semibold">version {d.version}</strong>, exactly as shown.{' '}
          <span className="text-muted">
            Fingerprint <code className="font-mono text-xs">{hash.slice(0, 10)}</code>
          </span>
        </p>
        <p className="flex items-start gap-2 text-sm">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          If anyone edits this draft afterwards, your approval is undone and it returns here to be approved again.
        </p>
        {d.expiresIfApproved ? (
          <p className="flex items-start gap-2 text-sm text-muted">
            <Clock3 className="mt-0.5 size-4 shrink-0" aria-hidden />
            An approval given now is valid until <Time iso={d.expiresIfApproved} year />.
          </p>
        ) : null}
      </div>
      <div className="grid gap-1.5">
        <RiskTag risk={d.risk} />
        {d.riskReasons.length ? (
          <ul aria-label="Why this risk" className="list-disc pl-5 text-sm break-words">
            {d.riskReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <DestinationFields brandId={brandId} many={d.kind === 'own'} platform={d.kind === 'own' ? d.channels.map((c) => channelName(c)).join(' or ') : d.channel} u={where} />
      {d.noteRequired ? (
        <div className="field">
          <label className="label" htmlFor="note">
            Review note (required, at least {NOTE_MIN} characters)
          </label>
          <textarea
            id="note"
            className="input h-auto min-h-24 py-2"
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby="note-count"
          />
          <p id="note-count" className="hint num" aria-live="polite">
            {note.trim().length >= NOTE_MIN
              ? 'Note is long enough.'
              : `${NOTE_MIN - note.trim().length} more character${NOTE_MIN - note.trim().length === 1 ? '' : 's'} needed.`}
          </p>
        </div>
      ) : null}
      <div className="grid gap-2">
        {d.kind === 'own' ? (
          (['now', 'later'] as const).map((when) => (
            <button
              key={when}
              type="button"
              className={when === 'now' ? 'btn btn-primary h-11 text-base' : 'btn btn-secondary'}
              disabled={!d.canApprove || !noteOk || !where.accounts.length || (when === 'later' && !where.dest) || act.isPending}
              onClick={() =>
                send({
                  to: 'post',
                  body: {
                    draftId,
                    payloadHash: hash,
                    channelIds: where.accounts,
                    ...(when === 'later' ? { scheduledAt: where.dest!.scheduledAt } : {}),
                    ...(d.noteRequired ? { reviewNote: note.trim() } : {}),
                  },
                })
              }
            >
              {when === 'now' ? 'Approve and post now' : 'Approve and schedule'}
            </button>
          ))
        ) : (
          <button
            type="button"
            className="btn btn-primary h-11 text-base"
            disabled={!d.canApprove || !noteOk || !where.dest || act.isPending}
            onClick={() => where.dest && send({ to: 'approve', body: { payloadHash: hash, ...where.dest, ...(d.noteRequired ? { reviewNote: note.trim() } : {}) } })}
          >
            {label}
          </button>
        )}
        {!d.canApprove && d.cannotApproveReason ? <p className="text-sm break-words text-danger">{d.cannotApproveReason}</p> : null}
        {d.canApprove && !noteOk ? <p className="text-sm text-muted">Write the review note to approve.</p> : null}
        {conflict ? null : <MutationError error={act.error} />}
      </div>
      {first ? (
        <div className="grid gap-3 border-t border-line pt-4">
          {asking ? (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (changes.trim()) send({ to: 'request-changes', body: { payloadHash: hash, note: changes.trim() } });
              }}
            >
              <div className="field">
                <label className="label" htmlFor="changes">
                  What should change? (required)
                </label>
                <textarea
                  id="changes"
                  className="input h-auto min-h-20 py-2"
                  maxLength={1000}
                  value={changes}
                  onChange={(e) => setChanges(e.target.value)}
                  autoFocus
                />
                <p className="hint">The draft goes back to Studio with your note. This is not a rejection.</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="btn btn-secondary"
                  disabled={!d.canRequestChanges || !changes.trim() || act.isPending}
                >
                  Send back with note
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setAsking(false)}>
                  Cancel
                </button>
              </div>
              {!d.canRequestChanges && d.cannotRequestChangesReason ? (
                <p className="text-sm text-danger">{d.cannotRequestChangesReason}</p>
              ) : null}
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-secondary justify-self-start"
              onClick={() => {
                setAsking(true);
                setRejecting(false);
              }}
            >
              Request changes…
            </button>
          )}
          {rejecting ? (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim()) send({ to: 'reject', body: { payloadHash: hash, reason: reason.trim() } });
              }}
            >
              <div className="field">
                <label className="label" htmlFor="reason">
                  Why are you rejecting it? (required)
                </label>
                <textarea
                  id="reason"
                  className="input h-auto min-h-20 py-2"
                  maxLength={1000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-danger" disabled={!d.canReject || !reason.trim() || act.isPending}>
                  Send rejection
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setRejecting(false)}>
                  Cancel
                </button>
              </div>
              {!d.canReject && d.cannotRejectReason ? <p className="text-sm text-danger">{d.cannotRejectReason}</p> : null}
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-quiet justify-self-start text-muted"
              onClick={() => {
                setRejecting(true);
                setAsking(false);
              }}
            >
              Reject this version…
            </button>
          )}
        </div>
      ) : null}
    </aside>
  );
}

function History({ decisions }: { decisions: Preview['history'] }) {
  return (
    <section aria-labelledby="hist-h" className="grid gap-3">
      <h2 id="hist-h" className="text-xl font-semibold">
        Decision history
      </h2>
      {decisions.length === 0 ? (
        <StateBlock state="empty" size="inline" title="No decision has been made on this draft" />
      ) : (
        <ol className="panel divide-y divide-line">
          {decisions.map((h) => (
            <li key={h.id} className="grid gap-1 px-4 py-3">
              <p className="font-medium">
                <span className={h.decision === 'approved' ? 'text-success' : 'text-ink'}>{DECISION_LABEL[h.decision]}</span> version{' '}
                {h.version} by {h.decidedBy}
                <span className="font-normal text-muted">
                  {' '}
                  · <Time iso={h.decidedAt} year />
                </span>
              </p>
              {h.reason ? (
                <p className="text-sm break-words">
                  {h.decision === 'changes_requested' ? 'Note' : 'Reason'}: {h.reason}
                </p>
              ) : null}
              {h.scheduledAt ? (
                <p className="text-sm text-muted">
                  For one account and the exact time <Time iso={h.scheduledAt} year />
                </p>
              ) : null}
              {h.reviewNote ? <p className="text-sm break-words">Review note: {h.reviewNote}</p> : null}
              <p className="text-sm text-muted">
                {cap(h.risk)} risk
                {h.expiresAt ? (
                  <>
                    {' '}
                    · valid until <Time iso={h.expiresAt} year />
                  </>
                ) : null}
                {h.bulkId ? ' · approved in bulk' : ''}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const WHO_SEES: Record<string, string> = { public: 'Everyone (public)', unlisted: 'Anyone with the link (unlisted)', private: 'Only the channel (private)' };

/** What goes out on one platform only: a text written for it, and the choices made for it. The approval covers these too, so they are shown. */
function ForOnePlatform({ d }: { d: Draft }) {
  const { variants = [], options } = d.content;
  const { youtube: yt, tiktok: tt } = options ?? {};
  if (!variants.length && !yt && !tt) return null;
  const row = (name: string, value: string) => <div key={name} className="flex flex-wrap gap-x-2"><dt className="text-muted">{name}</dt><dd className="min-w-0 font-medium break-words">{value}</dd></div>;
  const allowed = tt ? [tt.comments && 'comment', tt.duet && 'duet', tt.stitch && 'stitch'].filter((x) => !!x).join(', ') : '';
  return (
    <section aria-label="Different on one platform" className="grid gap-4 border-t border-line pt-4">
      {variants.map((v) => (
        <div key={`${v.channel}-${v.language}`} lang={v.language} className="grid gap-2">
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">Instead of the caption on {label(v.channel)} · {languageName(v.language)}</p>
          <p className="max-w-[65ch] text-lg leading-relaxed break-words whitespace-pre-wrap">{v.sentences.map((s) => s.text).join(' ')}</p>
          {v.hashtags.length ? <p className="max-w-[65ch] break-words text-brand">{v.hashtags.map((h) => `#${h}`).join(' ')}</p> : null}
          {v.cta ? <p className="max-w-[65ch] break-words"><span className="text-sm text-muted">Call to action: </span><strong className="font-semibold">{v.cta}</strong></p> : null}
        </div>
      ))}
      {yt ? (
        <div className="grid gap-1 text-sm">
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">On YouTube</p>
          <dl className="grid gap-1">{row('Title', yt.title)}{row('Who can see it', WHO_SEES[yt.visibility] ?? yt.visibility)}{row('Made for kids', yt.madeForKids ? 'Yes' : 'No')}</dl>
        </div>
      ) : null}
      {tt ? (
        <div className="grid gap-1 text-sm">
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">On TikTok</p>
          <dl className="grid gap-1">
            {row('People may', allowed || 'Not comment, duet or stitch')}
            {row('Label', tt.paidPartnership ? 'Paid partnership' : tt.ownBrand ? 'Promotional content' : 'None')}
          </dl>
        </div>
      ) : null}
    </section>
  );
}
