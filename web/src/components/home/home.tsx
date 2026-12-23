'use client';

import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleHelp, OctagonAlert, PauseCircle, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Can, MoneyText, PageHeader, StateBlock, StatusBadge, useBrandId } from '@/components/app';
import { api, ApiError, unwrap, type Schemas } from '@/lib/api/client';
import { JobBadge, useSummary } from '@/components/publish/lib';
import { label } from '@/lib/labels';
import { NAV } from '@/nav';

type Home = Schemas['Home'];
type Item = Schemas['HomeItem'];

const MODULE_NAME: Record<Schemas['HomeModule'], string> = { publish: 'Posts', approve: 'Approve', studio: 'Studio', plan: 'Plan', research: 'Research', brand: 'Brand' };
const NAV_ID: Record<Schemas['HomeModule'], string> = { publish: 'publish', approve: 'approve', studio: 'studio', plan: 'plan', research: 'research', brand: 'brand' };

/** What the one button says, by kind. Unknown kinds fall back to Open. */
const ACTION: Record<string, string> = {
  publish_manual: 'Post and confirm', publish_unknown: 'Say whether it posted', publish_stuck: 'Fix the posts',
  approvals_due: 'Review and approve', approvals_waiting: 'Review and approve', approvals_lapsed: 'Approve again', drafts_blocked: 'Fix the draft',
  drafts_missing: 'Write the drafts', drafts_ready: 'Mark ready', plan_week_missing: 'Plan the week', brief_waiting: 'Review the brief', run_confirm: 'Confirm the cost',
  observations_new: 'See what changed', opportunities_new: 'Decide', facts_conflicts: 'Resolve', facts_review: 'Review the facts',
  readiness_gates: 'Fix it', readiness_missing: 'See what is missing', setup_import: 'Add sources', setup_channels: 'Choose channels', setup_competitor: 'Add a competitor',
};

export function useHome(brandId: string) {
  return useQuery({
    queryKey: ['home', brandId],
    queryFn: () => unwrap(api.GET('/api/brands/{brandId}/home', { params: { path: { brandId } } })),
  });
}

/** "Fri 28 Nov, 15:30"; a day with no time of its own (midnight in the zone) shows the date only. */
export function when(iso: string, timezone: string): string {
  const o = (x: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, ...x }).format(new Date(iso));
  const date = o({ weekday: 'short', day: 'numeric', month: 'short' });
  const time = o({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return time === '00:00' ? date : `${date}, ${time}`;
}

export function Home() {
  const brandId = useBrandId()!;
  const q = useHome(brandId);
  return (
    <>
      <PageHeader title="What do you want to do?" />
      <Can need="editor">
        <Link href={`/app/b/${brandId}/publish/new`} className="btn btn-primary mb-8 h-16 w-full max-w-xl text-lg"><Plus className="size-5" aria-hidden />Create a post</Link>
      </Can>
      {q.isPending ? <StateBlock state="loading" title="Loading today’s work" rows={4} /> : null}
      {q.isError ? (
        <StateBlock
          state={q.error instanceof ApiError && q.error.status === 429 ? 'rate_limited' : 'error'}
          title="Today’s work could not be loaded"
          action={<button type="button" className="btn btn-secondary" onClick={() => q.refetch()}>Try again</button>}
        >
          {q.error.message}
        </StateBlock>
      ) : null}
      {q.data ? <Loaded h={q.data} /> : null}
    </>
  );
}

function Loaded({ h }: { h: Home }) {
  const tz = h.brand.timezone;
  return (
    <div className="grid gap-8">
      {h.paused ? <PausedBanner h={h} /> : null}
      {h.partial.length ? (
        <StateBlock state="partial" size="inline" title={`${h.partial.map((m) => MODULE_NAME[m]).join(', ')} did not answer`}>
          Their items are left out below, so this list may be missing some work. Reload to try again.
        </StateBlock>
      ) : null}

      <Needs h={h} />
      <Latest h={h} />

      <details className="border-t border-line pt-4">
        <summary className="cursor-pointer py-2 font-semibold">Numbers and details</summary>
        <div className="grid gap-8 pt-4">
          <Kpis h={h} />
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
            <div className="grid gap-8">
              <Activity h={h} />
              <Modules h={h} />
            </div>
            <div className="grid gap-8">
              <Readiness h={h} />
              <Unresolved h={h} />
              <Costs h={h} />
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}

const SHOWN = 3;

/** What needs the owner, most urgent first: three at once, the rest one press away. */
function Needs({ h }: { h: Home }) {
  const [all, setAll] = useState(false);
  const items = all ? h.items : h.items.slice(0, SHOWN);
  return (
    <section aria-labelledby="queue-h" className="grid max-w-3xl gap-3">
      <h2 id="queue-h" className="text-xl font-semibold">Needs you</h2>
      {items.length ? <ol className="panel divide-y divide-line">{items.map((i) => <Row key={`${i.kind}-${i.module}`} i={i} h={h} />)}</ol> : (
        <p className="panel flex items-center gap-2.5 p-4"><CircleCheck className="size-5 shrink-0 text-success" aria-hidden />You are all caught up.</p>
      )}
      {h.items.length > SHOWN ? <button type="button" aria-expanded={all} className="btn btn-quiet justify-self-start" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${h.items.length}`}</button> : null}
    </section>
  );
}

/** Posts that need someone, the next to go out and the last that did. Left out when there are none or Publish does not answer. */
function Latest({ h }: { h: Home }) {
  const s = useSummary(h.brand.id).data;
  if (!s) return null;
  const every = [...s.attention, ...s.manualNow, ...s.upcoming.slice(0, 3), ...s.published];
  const jobs = every.filter((j, i) => every.findIndex((x) => x.id === j.id) === i).slice(0, 5);
  if (!jobs.length) return null;
  return (
    <section aria-labelledby="posts-h" className="grid max-w-3xl gap-3">
      <h2 id="posts-h" className="text-xl font-semibold">Your posts</h2>
      <ul className="panel divide-y divide-line">
        {jobs.map((j) => (
          <li key={j.id}>
            <Link href={`/app/b/${h.brand.id}/publish/jobs/${j.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-[color-mix(in_oklab,var(--theme-ink)_4%,transparent)]">
              <span className="grid min-w-0 flex-1 basis-56">
                <span className="line-clamp-1 font-medium break-words">{j.excerpt ?? 'Post'}</span>
                <span className="text-sm text-muted">{j.channel ? label(j.channel.platform) : 'Removed account'} · {when(j.dueAt, h.brand.timezone)}</span>
              </span>
              <JobBadge state={j.state} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tile({ title, value, note, tone, href }: { title: string; value: React.ReactNode; note: React.ReactNode; tone?: 'danger'; href: string }) {
  return (
    <li>
      <Link href={href} className="panel grid h-full gap-1 p-4 hover:border-line-strong">
        <span className="text-sm font-medium text-muted">{title}</span>
        <span className="num text-2xl font-semibold">{value}</span>
        <span className={`text-sm ${tone === 'danger' ? 'font-medium text-danger' : 'text-muted'}`}>{note}</span>
      </Link>
    </li>
  );
}

/** Four numbers, each from the module that owns it. */
function Kpis({ h }: { h: Home }) {
  const at = (p: string) => `/app/b/${h.brand.id}${p}`;
  const { approvals, leads, spend, unresolved } = h.kpis;
  const unknown = <span className="text-muted">Unknown</span>;
  return (
    <section aria-label="Key numbers">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile title="Waiting for approval" href={at('/approve')}
          value={approvals ? approvals.waiting : unknown}
          note={!approvals ? 'Approve did not answer' : approvals.expiringSoon ? `${approvals.expiringSoon} approved ${approvals.expiringSoon === 1 ? 'draft expires' : 'drafts expire'} within 24 hours` : 'No approval ends within 24 hours'}
          tone={approvals?.expiringSoon ? 'danger' : undefined} />
        <Tile title="Month spend vs cap" href={at('/costs')}
          value={spend ? <MoneyText value={spend.spent} /> : unknown}
          note={spend ? <>of <MoneyText value={spend.cap} /> · {spend.percent}% · day {spend.day} of {spend.daysInMonth}</> : 'The cost could not be read'}
          tone={spend && spend.percent >= 100 ? 'danger' : undefined} />
        <Tile title="New leads" href={at('/crm')}
          value={leads ? leads.newLeads : unknown}
          note={!leads ? 'CRM did not answer' : leads.breached ? `${leads.breached} past the first-owner time` : `${leads.open} open ${leads.open === 1 ? 'lead' : 'leads'}`}
          tone={leads?.breached ? 'danger' : undefined} />
        <Tile title="Unresolved outcomes" href={at('/publish/jobs')}
          value={unresolved === null ? unknown : unresolved}
          note={unresolved === null ? 'Publish did not answer' : unresolved ? 'A send returned no answer. Do not retry yet.' : 'Every send has an answer'}
          tone={unresolved ? 'danger' : undefined} />
      </ul>
    </section>
  );
}

const BAND: Record<NonNullable<Home['readiness']>['band'], string> = {
  blocked: 'Blocked', draft_only: 'Drafts only', limited_pilot: 'Limited pilot', automation: 'Ready for automation',
};

function Readiness({ h }: { h: Home }) {
  const r = h.readiness;
  return (
    <section aria-labelledby="ready-h" className="grid gap-3">
      <h2 id="ready-h" className="text-xl font-semibold">Brand readiness</h2>
      {r === null ? (
        <StateBlock state="partial" size="inline" title="Brand did not answer" />
      ) : (
        <div className="panel grid gap-3 p-4">
          <p className="flex items-end gap-3"><span className="num text-4xl leading-none font-semibold">{r.score}</span><span className="pb-0.5 text-sm font-semibold">{BAND[r.band]}</span></p>
          {r.gates.length ? <ul className="grid gap-1 text-sm font-medium text-danger">{r.gates.map((g) => <li key={g}>{g}</li>)}</ul> : null}
          {r.missingCount ? (
            <p className="text-sm text-muted">Missing: {r.missing.join('; ')}{r.missingCount > r.missing.length ? `; and ${r.missingCount - r.missing.length} more` : ''}.</p>
          ) : <p className="text-sm text-muted">Nothing is missing.</p>}
          <Link href={r.href} className="btn btn-secondary justify-self-start">Open the brand book</Link>
        </div>
      )}
    </section>
  );
}

function Unresolved({ h }: { h: Home }) {
  return (
    <section aria-labelledby="unres-h" className="grid gap-3">
      <h2 id="unres-h" className="text-xl font-semibold">Unresolved external actions</h2>
      {h.unresolved.length === 0 ? (
        <p className="panel p-4 text-sm text-muted">Nothing is waiting on an answer from a platform.</p>
      ) : (
        <ul className="grid gap-3">
          {h.unresolved.map((u) => (
            <li key={u.id} className="panel grid gap-2 border-danger p-4">
              <StatusBadge status="unknown" label="Unknown" />
              <p className="font-semibold break-words">{u.title}</p>
              <p className="text-sm text-muted">The send was due {when(u.since, h.brand.timezone)} and the platform did not answer. The post may or may not be live.</p>
              <Link href={u.href} className="btn btn-primary justify-self-start">Reconcile<span className="sr-only">: {u.title}</span></Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Activity({ h }: { h: Home }) {
  return (
    <section aria-labelledby="act-h" className="grid gap-3">
      <h2 id="act-h" className="text-xl font-semibold">Recent activity</h2>
      {h.activity.length === 0 ? (
        <p className="panel p-4 text-sm text-muted">Nothing has happened on this brand yet.</p>
      ) : (
        <div className="panel grid gap-3 p-4">
          <ul className="grid gap-2">
            {h.activity.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                <span className="min-w-0 break-words"><span className="font-medium">{a.summary}</span> <span className="text-muted">by {a.actor}</span>{a.result === 'ok' ? null : <span className="font-semibold text-danger"> · {a.result === 'denied' ? 'refused' : 'failed'}</span>}</span>
                <span className="num text-muted">{when(a.at, h.brand.timezone)}</span>
              </li>
            ))}
          </ul>
          <Link href={h.activity[0]!.href} className="text-sm font-semibold underline">Open the audit log</Link>
        </div>
      )}
    </section>
  );
}

function PausedBanner({ h }: { h: Home }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-x-4 gap-y-3 rounded-lg border border-danger sm:flex-row bg-[color-mix(in_oklab,var(--theme-danger)_9%,transparent)] p-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
      <PauseCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
      <div className="grid min-w-0 gap-0.5">
        <p className="font-semibold">Approvals are paused for {h.brand.name}</p>
        <p className="text-sm break-words">{h.paused!.reason ?? 'No reason was given.'}</p>
        <p className="text-sm text-muted">Nothing is approved or published while the pause lasts.</p>
      </div>
      </div>
      <Link href={`/app/b/${h.brand.id}/approve`} className="btn btn-secondary">Open Approve</Link>
    </div>
  );
}

function Row({ i, h }: { i: Item; h: Home }) {
  const tz = h.brand.timezone;
  const overdue = i.due !== null && Date.parse(i.due) < Date.parse(h.now) && (i.urgency === 'now' || i.urgency === 'today');
  return (
    <li>
      <article data-urgency={i.urgency} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
        <div className="grid min-w-0 flex-1 basis-64 gap-0.5">
          <p className="flex items-start gap-2 font-semibold break-words">{i.urgency === 'now' ? <><OctagonAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /><span className="sr-only">Urgent: </span></> : null}{i.title}</p>
          <p className="text-sm break-words text-muted">{i.detail}</p>
          {i.due ? <p className={`num text-sm ${overdue ? 'font-semibold text-danger' : 'text-muted'}`}>{overdue ? 'Overdue: was due ' : 'Due '}{when(i.due, tz)}</p> : null}
        </div>
        <Link href={i.href} className="btn btn-secondary shrink-0 max-sm:w-full">{ACTION[i.kind] ?? 'Open'}<span className="sr-only">: {i.title}</span></Link>
      </article>
    </li>
  );
}

function Modules({ h }: { h: Home }) {
  return (
    <section aria-labelledby="mods-h" className="grid gap-3">
      <h2 id="mods-h" className="text-xl font-semibold">Main areas</h2>
      <ul className="grid gap-2 grid-cols-2 xl:grid-cols-3">
        {h.modules.map((m) => {
          const Icon = NAV.find((n) => n.id === NAV_ID[m.module])!.icon;
          return (
            <li key={m.module}>
              <Link href={m.href} className="panel grid h-full gap-1 p-3 hover:border-line-strong">
                <span className="flex items-center gap-2 font-semibold"><Icon className="size-4 text-brand" strokeWidth={1.75} aria-hidden />{MODULE_NAME[m.module]}</span>
                {m.status === null ? (
                  <span className="flex items-center gap-1.5 text-sm text-muted"><CircleHelp className="size-3.5" aria-hidden />Did not answer</span>
                ) : (
                  <span className="flex items-start gap-1.5 text-sm text-muted"><CircleCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />{m.status}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Costs({ h }: { h: Home }) {
  const c = h.costs;
  return (
    <section aria-labelledby="cost-h" className="grid gap-3">
      <h2 id="cost-h" className="text-xl font-semibold">AI cost this month</h2>
      {c === null ? (
        <StateBlock state="partial" size="inline" title="The cost could not be read" />
      ) : (
        <div className="panel grid gap-3 p-4">
          <dl className="grid gap-2">
            {c.byModule.map((m) => (
              <div key={m.module} className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">{MODULE_NAME[m.module]}</dt>
                <dd><MoneyText value={m.cost} /></dd>
              </div>
            ))}
          </dl>
          <p className="flex items-baseline justify-between gap-4 border-t border-line pt-3 font-semibold">
            <span>Total</span>
            <MoneyText value={c.total} />
          </p>
        </div>
      )}
    </section>
  );
}
