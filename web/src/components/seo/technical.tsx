'use client';

import Link from 'next/link';
import { Can, MutationError, StateBlock, StatusBadge, Time } from '@/components/app';
import { actions, useAct, type Audit, type Overview } from './lib';

const SEVERITY = { high: 'High', medium: 'Medium', low: 'Low' } as const;
const SEV_CLASS = {
  high: 'text-danger bg-[color-mix(in_oklab,var(--theme-danger)_11%,transparent)]',
  medium: 'text-ink bg-[color-mix(in_oklab,var(--theme-highlight)_32%,transparent)]',
  low: 'text-muted bg-[color-mix(in_oklab,var(--theme-ink)_7%,transparent)]',
} as const;

export function Technical({ brandId, o }: { brandId: string; o: Overview }) {
  const act = actions(brandId);
  const start = useAct(brandId, act.audit);
  const cancel = useAct(brandId, act.cancel);
  const retry = useAct(brandId, act.retry);
  const a = o.audit;
  const running = a?.state === 'running';
  const busy = start.isPending || running;
  const run = (label: string) => (
    <Can need="editor">
      <button type="button" className="btn btn-primary" disabled={busy || !o.site} onClick={() => start.mutate()}>{busy ? 'Audit running…' : label}</button>
    </Can>
  );

  if (!o.site)
    return (
      <StateBlock state="empty" title="No website to audit" action={<Link className="btn btn-secondary" href={`/app/b/${brandId}/brand`}>Open Brand</Link>}>
        Add the brand’s website under Brand, then run the first audit. Nothing here is sample data.
      </StateBlock>
    );

  return (
    <div className="grid gap-6">
      {o.stale ? (
        <StateBlock state="stale" size="inline" title={`The last audit was more than ${o.staleAfterDays} days ago`} action={run('Run audit now')}>
          Issues may already be fixed, or new ones may have appeared. Last finished <Time iso={o.lastCompletedAt!} />.
        </StateBlock>
      ) : null}
      <MutationError error={start.error ?? cancel.error ?? retry.error} />
      {!a ? (
        <StateBlock state="empty" title="No audit yet" action={run('Run the first audit')}>
          An audit reads the homepage and up to 25 of its pages, and checks up to 30 links, at one request a second and only where robots.txt allows. It is free: no model is called.
        </StateBlock>
      ) : (
        <>
          <section aria-label="Latest audit" className="panel grid gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={a.state} />
                <span className="text-sm text-muted">{a.siteUrl}</span>
                {a.finishedAt ? <span className="text-sm text-muted">Finished <Time iso={a.finishedAt} /></span> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {running ? <Can need="editor"><button type="button" className="btn btn-secondary" disabled={cancel.isPending} onClick={() => cancel.mutate(a.id)}>Cancel</button></Can> : null}
                {a.state === 'failed_retryable' ? <Can need="editor"><button type="button" className="btn btn-secondary" disabled={retry.isPending} onClick={() => retry.mutate(a.id)}>Retry</button></Can> : null}
                {!running ? run('Run audit now') : null}
              </div>
            </div>
            {running ? <p role="status" className="text-sm text-muted">Reading the site, one page at a time. This page updates itself; other screens stay usable.</p> : null}
            {a.error ? <p role="alert" className="text-sm text-danger">{a.error}</p> : null}
            {a.state === 'completed' ? <Counts a={a} /> : null}
          </section>
          {a.state === 'completed' ? <><Issues a={a} /><Speed a={a} /></> : null}
        </>
      )}
    </div>
  );
}

function Counts({ a }: { a: Audit }) {
  const c = a.counts;
  const items: [string, number | undefined][] = [['Pages read', c.pages], ['Not readable', c.blocked], ['Links checked', c.links], ['Broken links', c.brokenLinks], ['High', c.high], ['Medium', c.medium], ['Low', c.low]];
  return (
    <dl className="flex flex-wrap gap-2" aria-label="Audit counts">
      {items.map(([label, n]) => (
        <div key={label} className="flex min-w-[7rem] flex-1 flex-col rounded-md bg-[color-mix(in_oklab,var(--theme-ink)_4%,transparent)] px-3 py-2">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="num text-xl font-semibold">{n ?? 0}</dd>
        </div>
      ))}
    </dl>
  );
}

function Issues({ a }: { a: Audit }) {
  return (
    <section aria-labelledby="issues-h" className="grid gap-2">
      <h2 id="issues-h" className="text-lg font-semibold">Technical issues, by priority</h2>
      {a.issues.length === 0 ? (
        <StateBlock state="empty" size="inline" title="No issues found">Every page the audit could read passed its checks.</StateBlock>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>{['Page', 'Issue', 'Severity', 'Evidence', 'Fix', 'Owner'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {a.issues.map((i) => (
                <tr key={i.key} className="align-top">
                  <td className="px-3 py-2 font-mono text-xs break-all">{i.url}</td>
                  <td className="px-3 py-2 font-medium">{i.issue}</td>
                  <td className="px-3 py-2"><span className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium ${SEV_CLASS[i.severity]}`}>{SEVERITY[i.severity]}</span></td>
                  <td className="px-3 py-2 text-muted">{i.evidence}</td>
                  <td className="px-3 py-2">{i.fix}</td>
                  <td className="px-3 py-2">{i.owner}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-muted">Each issue shows what was measured or read. Fixes are for a person to make on the website; this screen changes nothing there.</p>
    </section>
  );
}

function Speed({ a }: { a: Audit }) {
  return (
    <section aria-labelledby="speed-h" className="grid gap-2">
      <h2 id="speed-h" className="text-lg font-semibold">Pages read</h2>
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>{['Page', 'Status', 'Server answer', 'HTML size', 'Images without alt', 'Structured data'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {a.pages.map((p) => (
              <tr key={p.url}>
                <td className="px-3 py-2 font-mono text-xs break-all">{new URL(p.finalUrl).pathname || '/'}</td>
                <td className="num px-3 py-2">{p.blocked ? <span className="text-muted">{p.blocked}</span> : p.status}</td>
                <td className="num px-3 py-2">{p.blocked ? '' : `${p.ms} ms`}</td>
                <td className="num px-3 py-2">{p.blocked ? '' : `${Math.round(p.bytes / 1000)} KB`}</td>
                <td className="num px-3 py-2">{p.blocked ? '' : `${p.imagesWithoutAlt} of ${p.images}`}</td>
                <td className="px-3 py-2">{p.structuredData.length ? p.structuredData.join(', ') : p.blocked ? '' : 'None'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted">Speed here is the basics measured from the server: how long it took to answer and how big the page is. It is not a full page-speed score.</p>
    </section>
  );
}
