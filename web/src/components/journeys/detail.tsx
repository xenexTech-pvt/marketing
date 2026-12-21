'use client';

import { ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Async, Can, MutationError, StatusBadge, WriteScope } from '@/components/app';
import { actions, hour, triggerText, useAct, useCheck, useDetail, waitText, type Detail, type Template } from './lib';

const Chip = ({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' }) => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${tone === 'good' ? 'bg-success-bg text-success' : tone === 'warn' ? 'bg-[color-mix(in_oklab,var(--theme-highlight)_32%,transparent)] text-ink' : 'bg-[color-mix(in_oklab,var(--theme-ink)_7%,transparent)] text-muted'}`}>{children}</span>
);

export function JourneyDetail({ brandId, id }: { brandId: string; id: string }) {
  const q = useDetail(brandId, id);
  return (
    <Async q={q} what="journey">
      {(j) => (
        <div className="grid gap-4">
          <Flow j={j} />
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <div className="grid gap-4">
              {j.templates.map((t) => <TemplateCard key={`${t.id}:${t.version}`} brandId={brandId} j={j} t={t} />)}
              <Rules key={`${j.id}:${j.metrics.enrolled}:${j.state}`} brandId={brandId} j={j} />
            </div>
            <div className="grid gap-4">
              <SendCheck brandId={brandId} j={j} />
              <Metrics j={j} />
            </div>
          </div>
        </div>
      )}
    </Async>
  );
}

/** Entry, the steps, exit: the journey as a row of boxes. */
function Flow({ j }: { j: Detail }) {
  const find = (tid: string) => j.templates.find((t) => t.id === tid);
  const boxes: { title: string; chip: ReactNode }[] = [
    { title: 'Entry', chip: <Chip tone="good">{triggerText(j.trigger)}</Chip> },
    ...j.steps.map((s) => {
      if (s.kind === 'wait') return { title: waitText(s.minutes), chip: <Chip>Timer</Chip> };
      if (s.kind === 'message') {
        const t = find(s.templateId);
        return { title: `Send ${t?.name ?? 'email'}`, chip: <Chip tone={t?.approved ? 'good' : 'warn'}>{t?.approved ? 'Approved' : 'Needs approval'}</Chip> };
      }
      return { title: s.condition.kind === 'replied' ? 'Replied?' : `In ${s.condition.stage}?`, chip: <Chip>Branch: yes {s.ifTrue === 'exit' ? 'leaves' : 'goes on'}</Chip> };
    }),
    { title: 'Exit', chip: <Chip>{j.goal.type === 'stage' ? `Goal ${j.goal.stage}, or ` : ''}{j.maxDays} days</Chip> },
  ];
  return (
    <section aria-label="Steps" className="panel grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{j.name}</h2><StatusBadge status={j.state} /></div>
      <ol className="flex flex-wrap items-stretch gap-1.5">
        {boxes.map((b, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <div className="grid min-w-28 gap-1.5 rounded-lg border border-line px-3 py-2"><span className="text-sm font-semibold">{b.title}</span><span>{b.chip}</span></div>
            {i < boxes.length - 1 ? <ChevronRight className="size-4 text-muted" aria-hidden /> : null}
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">Every journey states how people enter and leave, who is suppressed, how often one person can be emailed and how long it runs.</p>
    </section>
  );
}

function TemplateCard({ brandId, j, t }: { brandId: string; j: Detail; t: Template }) {
  const [subject, setSubject] = useState(t.subject);
  const [body, setBody] = useState(t.body);
  const dirty = subject !== t.subject || body !== t.body;
  const save = useAct(brandId, () => actions(brandId).editTemplate(j.id, t.id, { subject, body }));
  const approve = useAct(brandId, () => actions(brandId).approveTemplate(j.id, t.id, { version: t.version, payloadHash: t.payloadHash }));
  const paused = j.state === 'paused';
  return (
    <section aria-label={`Email: ${t.name}`} className="panel grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Email: {t.name} <span className="text-sm font-normal text-muted">version {t.version}</span></h2>
        <div className="flex gap-1.5"><Chip tone={t.approved ? 'good' : 'warn'}>{t.approved ? `Approved by ${t.approvedBy?.split('|')[1] ?? 'an approver'}` : 'Needs approval'}</Chip><Chip tone="good">Unsubscribe line added</Chip></div>
      </div>
      <WriteScope need="editor" quiet>
        <fieldset disabled={!paused} className="m-0 grid min-w-0 gap-3 border-0 p-0">
          <label className="field"><span className="label">Subject</span><input className="input" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <label className="field"><span className="label">Message</span><textarea className="input min-h-28" maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
        </fieldset>
        <p className="text-sm text-muted">{paused ? 'Editing makes a new version, which has to be approved again. Use {name} for the first name.' : 'Pause the journey to change its emails.'}</p>
        <div>
          <button type="button" className="btn btn-secondary" disabled={!paused || !dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save as a new version'}</button>
        </div>
      </WriteScope>
      <div className="rounded-lg bg-[color-mix(in_oklab,var(--theme-brand)_7%,transparent)] p-3 text-sm whitespace-pre-wrap" aria-label="Preview">
        {t.body}{'\n\n--\n'}{t.footer}
      </div>
      <Can need="approver">
        {!t.approved ? (
          <div>
            <button type="button" className="btn btn-primary" disabled={dirty || approve.isPending} onClick={() => approve.mutate()}>{approve.isPending ? 'Approving…' : `Approve version ${t.version}`}</button>
            {dirty ? <span className="ps-2 text-sm text-muted">Save your change first.</span> : null}
          </div>
        ) : null}
      </Can>
      <MutationError error={save.error ?? approve.error} />
    </section>
  );
}

function SendCheck({ brandId, j }: { brandId: string; j: Detail }) {
  const q = useCheck(brandId, j.id);
  const start = useAct(brandId, () => actions(brandId).start(j.id));
  const pause = useAct(brandId, () => actions(brandId).pause(j.id));
  return (
    <section aria-label="Send check" className="panel grid gap-3 p-4">
      <h2 className="text-base font-semibold">Send check before activation</h2>
      <Async q={q} what="send check">
        {(c) => (
          <div className="grid gap-3">
            {c.noConsent > 0 ? (
              <p role="status" className="rounded-lg bg-[color-mix(in_oklab,var(--theme-danger)_10%,transparent)] p-3 text-sm text-danger">
                {c.noConsent} contact{c.noConsent === 1 ? ' has' : 's have'} no consent evidence and {c.noConsent === 1 ? 'is' : 'are'} left out of the audience. Collect opt-in before they can be emailed.
              </p>
            ) : null}
            <dl className="grid gap-2 text-sm">
              {([['Audience', `${c.audience} contacts`], ['No consent or no address', `${c.noConsent} removed`], ['Suppressed', `${c.suppressed} removed`], ['Sending to', String(c.sendingTo)], ['Quiet hours', c.quietHours], ['Frequency cap', c.frequencyCap]] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="num text-right font-medium">{v}</dd></div>
              ))}
            </dl>
            {c.blockers.length ? (
              <ul aria-label="Blockers" className="grid gap-1 text-sm text-danger">{c.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
            ) : <p className="text-sm text-success">Nothing stops this journey from starting.</p>}
            <p className="text-sm text-muted">Emails are approved first, and every send checks consent first. Marketing is never sent as a service message.</p>
            <div className="flex flex-wrap gap-2">
              {j.state === 'active' ? (
                <Can need="editor"><button type="button" className="btn btn-secondary" disabled={pause.isPending} onClick={() => pause.mutate()}>Pause journey</button></Can>
              ) : (
                <Can need="approver"><button type="button" className="btn btn-primary" disabled={c.blockers.length > 0 || start.isPending} onClick={() => start.mutate()}>{start.isPending ? 'Starting…' : 'Start journey'}</button></Can>
              )}
              <button type="button" className="btn btn-secondary" disabled={q.isFetching} onClick={() => void q.refetch()}>Dry run again</button>
            </div>
            {c.refused.length ? <p className="text-sm text-muted">Left out first: {c.refused.map((r) => `${r.contactId} (${r.reason.replace('_', ' ')})`).join(', ')}.</p> : null}
            <MutationError error={start.error ?? pause.error} />
          </div>
        )}
      </Async>
    </section>
  );
}

function Metrics({ j }: { j: Detail }) {
  const m = j.metrics;
  return (
    <section aria-label="Delivery metrics" className="panel grid gap-3 p-4">
      <h2 className="text-base font-semibold">Delivery</h2>
      <dl className="grid grid-cols-3 gap-2">
        {([['Sent', m.sent], ['Refused', m.refused], ['Opt-outs', m.optOuts], ['Enrolled', m.enrolled], ['Running', m.active], ['Unknown', m.unknown]] as const).map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line px-3 py-2"><dt className="text-xs text-muted">{k}</dt><dd className="num text-xl font-semibold">{v}</dd></div>
        ))}
      </dl>
      <p className="text-sm text-muted">Refused is mail not sent for want of consent, for a suppression or for the frequency cap. Unknown is a send nobody can confirm: none is sent again.</p>
    </section>
  );
}

function Rules({ brandId, j }: { brandId: string; j: Detail }) {
  const [qs, setQs] = useState<string>(j.quietStart === null ? '' : String(j.quietStart));
  const [qe, setQe] = useState<string>(j.quietEnd === null ? '' : String(j.quietEnd));
  const [capMax, setCapMax] = useState(j.capMax);
  const [capDays, setCapDays] = useState(j.capDays);
  const [maxDays, setMaxDays] = useState(j.maxDays);
  const save = useAct(brandId, () =>
    actions(brandId).update(j.id, { quietStart: qs === '' ? null : Number(qs), quietEnd: qe === '' ? null : Number(qe), capMax, capDays, maxDays }));
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const paused = j.state === 'paused';
  return (
    <section aria-label="Rules" className="panel grid gap-3 p-4">
      <h2 className="text-base font-semibold">Quiet hours and limits</h2>
      <WriteScope need="editor" quiet>
        <fieldset disabled={!paused} className="m-0 grid min-w-0 gap-3 border-0 p-0">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="field"><span className="label">No email from</span><select className="input" value={qs} onChange={(e) => setQs(e.target.value)}><option value="">No quiet hours</option>{hours.map((h) => <option key={h} value={h}>{hour(h)}</option>)}</select></label>
            <label className="field"><span className="label">until</span><select className="input" value={qe} onChange={(e) => setQe(e.target.value)}><option value="">No quiet hours</option>{hours.map((h) => <option key={h} value={h}>{hour(h)}</option>)}</select></label>
            <label className="field"><span className="label">At most this many emails per person</span><input className="input" type="number" min={1} max={14} value={capMax} onChange={(e) => setCapMax(Number(e.target.value))} /></label>
            <label className="field"><span className="label">in this many days</span><input className="input" type="number" min={1} max={30} value={capDays} onChange={(e) => setCapDays(Number(e.target.value))} /></label>
            <label className="field"><span className="label">A person leaves after (days)</span><input className="input" type="number" min={1} max={60} value={maxDays} onChange={(e) => setMaxDays(Number(e.target.value))} /></label>
          </div>
        </fieldset>
        <p className="text-sm text-muted">Hours are in the brand&apos;s timezone ({j.timezone}). {paused ? '' : 'Pause the journey to change these.'}</p>
        <div><button type="button" className="btn btn-secondary" disabled={!paused || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save rules'}</button></div>
      </WriteScope>
      <MutationError error={save.error} />
    </section>
  );
}
