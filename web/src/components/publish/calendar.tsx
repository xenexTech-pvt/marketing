'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Async, Can, MutationError, PageHeader, ReadOnlyNote, StateBlock, useBrandId, WeekNav } from '@/components/app';
import { api, errorMessage, unwrap, type Schemas } from '@/lib/api/client';
import { JobBadge, useAct, useJobs, useSchedulable } from './lib';
import { addDays, clockOf, dayKey, formatYmd, timeLabel, WEEKDAYS, wallToIso, weekStartOf } from '@/lib/time';
import { useSettings as usePlanSettings } from '@/components/plan/lib';
import { label } from '@/lib/labels';
import { PausedBanner, PauseButton } from './pause';

type Schedulable = Schemas['PublishSchedulable'];
type Draft = Schedulable['drafts'][number];

export function Calendar() {
  const brandId = useBrandId()!;
  const q = useSchedulable(brandId);
  // The week starts on the brand's first weekday, which Plan owns.
  const plan = usePlanSettings(brandId);
  return (
    <>
      <PageHeader title="Calendar" description="A week or a month of posts in your brand’s timezone, and the approved drafts waiting for a time." actions={<PauseButton brandId={brandId} />} />
      <ReadOnlyNote need="approver" />
      <PausedBanner brandId={brandId} />
      <Async q={q} what="calendar">{(s) => <Async q={plan} what="calendar">{(ps) => <Week brandId={brandId} s={s} first={ps.weekStarts} />}</Async>}</Async>
    </>
  );
}

function Week({ brandId, s, first }: { brandId: string; s: Schedulable; first: number }) {
  const tz = s.timezone;
  const thisWeek = () => weekStartOf(dayKey(new Date(), tz), first);
  const [start, setStart] = useState(thisWeek);
  const [view, setView] = useState<'week' | 'month'>('week');
  const jobs = useJobs(brandId, wallToIso(start, '00:00', tz), wallToIso(addDays(start, 7), '00:00', tz), view === 'week');
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const dayName = (d: string) => formatYmd(d, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  return (
    <div className="grid gap-10">
      <section aria-labelledby="wk-h" className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="wk-h" className="mr-auto text-xl font-semibold">{view === 'week' ? <>{dayName(days[0]!)} to {dayName(days[6]!)}</> : 'Month'} <span className="text-base font-normal text-muted">{tz}</span></h2>
          <div role="group" aria-label="Calendar view" className="flex gap-1.5">
            <button type="button" className={`btn ${view === 'week' ? 'btn-secondary' : 'btn-quiet'}`} aria-pressed={view === 'week'} onClick={() => setView('week')}>Week</button>
            <button type="button" className={`btn ${view === 'month' ? 'btn-secondary' : 'btn-quiet'}`} aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
          </div>
          {view === 'week' ? <WeekNav prev={{ onClick: () => setStart(addDays(start, -7)) }} next={{ onClick: () => setStart(addDays(start, 7)) }} today={{ onClick: () => setStart(thisWeek()) }} /> : null}
        </div>
        {view === 'month' ? <Month brandId={brandId} tz={tz} first={first} /> : null}
        {view === 'week' ? <Async q={jobs} what="week">
          {(l) => (
            <ol className="grid gap-2 md:grid-cols-7">
              {days.map((d) => {
                const here = l.jobs.filter((j) => dayKey(j.scheduledAt, tz) === d);
                return (
                  <li key={d} aria-label={dayName(d)} className="panel grid content-start gap-2 p-2.5 md:min-h-32">
                    <h3 className="text-sm font-semibold">{dayName(d)}</h3>
                    {here.length ? (
                      <ul className="grid gap-2">
                        {here.map((j) => (
                          <li key={j.id} className="grid gap-1 rounded-md border border-line p-2 text-sm" data-job-state={j.state}>
                            <Link href={`/app/b/${brandId}/publish/jobs/${j.id}`} className="font-medium underline">
                              <span className="num">{timeLabel(j.scheduledAt, tz)}</span> {j.channel ? label(j.channel.platform) : 'Channel removed'}
                            </Link>
                            <JobBadge state={j.state} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-muted">Nothing scheduled</p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </Async> : null}
      </section>
      <section aria-labelledby="dr-h" className="grid gap-3">
        <h2 id="dr-h" className="text-xl font-semibold">Approved drafts ready to schedule</h2>
        {s.drafts.length ? (
          <ul className="grid gap-4">{s.drafts.map((d) => <DraftCard key={d.draftId} brandId={brandId} d={d} s={s} />)}</ul>
        ) : (
          <StateBlock state="empty" title="No approved drafts are waiting">A draft shows up here once it is ready and approved. Approve one in Studio or Approve, then come back to give it a time.</StateBlock>
        )}
      </section>
    </div>
  );
}

/** The month as weeks from the brand's first weekday, each day with its posts. Days outside the month are dimmed. */
function Month({ brandId, tz, first }: { brandId: string; tz: string; first: number }) {
  const today = dayKey(new Date(), tz);
  const [month, setMonth] = useState(today.slice(0, 7)); // YYYY-MM
  const firstOfMonth = `${month}-01`;
  const gridStart = weekStartOf(firstOfMonth, first);
  const next = (n: number) => { const d = new Date(`${firstOfMonth}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
  const nextFirst = `${next(1)}-01`;
  const weeks = Math.ceil((new Date(`${nextFirst}T00:00:00Z`).getTime() - new Date(`${gridStart}T00:00:00Z`).getTime()) / (7 * 86_400_000));
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  const jobs = useJobs(brandId, wallToIso(gridStart, '00:00', tz), wallToIso(addDays(gridStart, weeks * 7), '00:00', tz), true);
  const names = Array.from({ length: 7 }, (_, i) => formatYmd(addDays(gridStart, i), { weekday: 'short' }));
  return (
    <div className="grid gap-3">
      <nav aria-label="Month" className="flex flex-wrap items-center gap-1.5">
        <button type="button" className="btn btn-secondary" onClick={() => setMonth(next(-1))}>Previous month</button>
        <span className="px-2 font-semibold" aria-live="polite">{formatYmd(firstOfMonth, { month: 'long', year: 'numeric' })}</span>
        <button type="button" className="btn btn-quiet" onClick={() => setMonth(today.slice(0, 7))}>This month</button>
        <button type="button" className="btn btn-secondary" onClick={() => setMonth(next(1))}>Next month</button>
      </nav>
      <Async q={jobs} what="month">
        {(l) => (
          <div role="grid" aria-label={`Posts in ${formatYmd(firstOfMonth, { month: 'long', year: 'numeric' })}`} className="grid grid-cols-7 gap-1">
            {names.map((n) => <div key={n} role="columnheader" className="px-1 text-xs font-semibold text-muted">{n}</div>)}
            {days.map((d) => {
              const here = l.jobs.filter((j) => dayKey(j.scheduledAt, tz) === d);
              const inMonth = d.startsWith(month);
              return (
                <div key={d} role="gridcell" aria-label={formatYmd(d, { weekday: 'long', day: 'numeric', month: 'long' })} className={`panel grid min-h-20 content-start gap-1 p-1.5 text-xs ${inMonth ? '' : 'opacity-50'}`}>
                  <span className={`num ${d === today ? 'font-bold underline' : 'font-semibold'}`}>{Number(d.slice(8))}</span>
                  {here.slice(0, 3).map((j) => (
                    <Link key={j.id} href={`/app/b/${brandId}/publish/jobs/${j.id}`} data-job-state={j.state} className="truncate rounded border border-line px-1 underline">
                      <span className="num">{timeLabel(j.scheduledAt, tz)}</span> {j.channel ? label(j.channel.platform) : 'Removed'}
                    </Link>
                  ))}
                  {here.length > 3 ? <span className="text-muted">+{here.length - 3} more</span> : null}
                </div>
              );
            })}
          </div>
        )}
      </Async>
    </div>
  );
}

function DraftCard({ brandId, d, s }: { brandId: string; d: Draft; s: Schedulable }) {
  const tz = s.timezone;
  const pad = (n: number) => String(n).padStart(2, '0');
  // The plan's day, unless it has passed; the plan's channel when the draft fits it.
  // The approval is bound to its account and time, so scheduling starts from exactly those.
  const approved = d.approvedFor ?? null;
  const [date, setDate] = useState(() => { if (approved) return dayKey(approved.scheduledAt, tz); const today = dayKey(new Date(), tz); return d.day >= today ? d.day : today; });
  const [time, setTime] = useState(() => (approved ? clockOf(approved.scheduledAt, tz) : `${pad(s.settings.windowStart)}:00`));
  const [picked, setPicked] = useState<Set<string>>(() => new Set(approved && d.channels.some((c) => c.fits && approved.channelIds.includes(c.channelId)) ? d.channels.filter((c) => c.fits && approved.channelIds.includes(c.channelId)).map((c) => c.channelId) : d.channels.filter((c) => c.fits && c.platform === d.plannedChannel).slice(0, 1).map((c) => c.channelId)));
  const [results, setResults] = useState<{ id: string; ok: boolean; text: string }[]>([]);
  const id = `d-${d.draftId}`;
  const book = useAct(brandId, async () => {
    const out = await Promise.all(
      [...picked].map(async (channelId) => {
        const c = d.channels.find((x) => x.channelId === channelId)!;
        const name = `${label(c.platform)} · ${c.accountName}`;
        try {
          await unwrap(api.POST('/api/brands/{brandId}/publish/jobs', { params: { path: { brandId } }, body: { draftId: d.draftId, channelId, scheduledAt: wallToIso(date, time, tz) } }));
          return { id: channelId, ok: true, text: `${name}: scheduled` };
        } catch (e) {
          return { id: channelId, ok: false, text: `${name}: ${errorMessage(e, 'could not be scheduled')}` };
        }
      }),
    );
    setResults(out);
    setPicked(new Set(out.filter((o) => !o.ok).map((o) => o.id)));
  });
  const toggle = (c: string) => setPicked((p) => { const n = new Set(p); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const differs = d.kind === 'own' ? [] : [
    date !== d.day ? `the day (the plan has ${formatYmd(d.day)})` : '',
    [...picked].some((id) => d.channels.find((c) => c.channelId === id)?.platform !== d.plannedChannel) ? `the platform (the plan has ${label(d.plannedChannel)})` : '',
  ].filter(Boolean);
  const expiry = d.approvalExpiresAt ? dayKey(d.approvalExpiresAt, tz) : null;
  const afterExpiry = !!d.approvalExpiresAt && new Date(wallToIso(date, time, tz)) > new Date(d.approvalExpiresAt);
  return (
    <li className="panel grid gap-4 p-4 md:grid-cols-[8rem_minmax(0,1fr)]">
      {d.thumbnailUrl ? (
        <img src={d.thumbnailUrl} alt={`First image of the ${label(d.kind).toLowerCase()} draft`} className="max-h-40 w-auto max-w-32 rounded-md object-contain" />
      ) : (
        <div className="grid h-24 place-items-center rounded-md bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)] text-sm text-muted">No image</div>
      )}
      <form className="grid min-w-0 gap-4" onSubmit={(e) => { e.preventDefault(); book.mutate(); }}>
        <div className="grid gap-1">
          <p className="text-sm text-muted">{d.kind === 'own' ? 'Your own post, approved for the accounts and time below' : `${label(d.kind)} · planned for ${formatYmd(d.day)} on ${label(d.plannedChannel)}`}</p>
          <p className="break-words">{d.excerpt}</p>
          {expiry ? <p className="text-sm text-muted">Approval lasts until {formatYmd(expiry)}</p> : null}
        </div>
        <fieldset className="grid gap-2">
          <legend className="label pb-1">Post to</legend>
          {d.channels.length ? d.channels.map((c) => (
            <div key={c.channelId} className="grid gap-0.5">
              <label className={`flex items-center gap-2.5 ${c.fits ? '' : 'text-muted'}`}>
                <input type="checkbox" className="size-4" disabled={!c.fits} checked={picked.has(c.channelId)} onChange={() => toggle(c.channelId)} aria-describedby={c.fits ? undefined : `${id}-${c.channelId}`} />
                {label(c.platform)} · {c.accountName}
              </label>
              {!c.fits ? <p id={`${id}-${c.channelId}`} className="pl-6.5 text-sm text-danger">Cannot schedule here: {c.reason ?? 'not available'}</p> : null}
            </div>
          )) : <p className="text-sm text-muted">There are no channels yet. <Link href={`/app/b/${brandId}/publish/channels`} className="underline">Add one</Link>.</p>}
        </fieldset>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <div className="field"><label htmlFor={`${id}-day`} className="label">Day</label><input id={`${id}-day`} type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
          <div className="field"><label htmlFor={`${id}-time`} className="label">Time</label><input id={`${id}-time`} type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} required /></div>
        </div>
        {afterExpiry ? <p role="alert" className="text-sm text-danger">This time is after the approval ends. Approve the draft again first, or pick an earlier time.</p> : null}
        {differs.length ? <p className="text-sm text-muted">This differs from the plan in {differs.join(' and ')}. You can still schedule it.</p> : null}
        <p className="text-sm text-muted">Times are in {tz}. Posts go out between {pad(s.settings.windowStart)}:00 and {pad(s.settings.windowEnd)}:00 there{s.settings.quietDays.length ? `, never on ${s.settings.quietDays.map((x) => WEEKDAYS[x]).join(' or ')}` : ''}{s.settings.minSpacingMinutes ? `, and at least ${s.settings.minSpacingMinutes} minutes after another post` : ''}.</p>
        <Can need="approver"><div><button type="submit" className="btn btn-primary" disabled={!picked.size || book.isPending}>{book.isPending ? 'Scheduling…' : `Schedule to ${picked.size || ''} ${picked.size === 1 ? 'channel' : 'channels'}`.replace('  ', ' ')}</button></div></Can>
        {results.length ? <ul aria-label="Scheduling results" role="status" className="grid gap-1 text-sm">{results.map((r) => <li key={r.id} className={r.ok ? 'text-success' : 'text-danger'}>{r.text}</li>)}</ul> : null}
        <MutationError error={book.error} />
      </form>
    </li>
  );
}
