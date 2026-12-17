'use client';

import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Async, PageHeader, StateBlock, Time, useBrandId } from '@/components/app';
import { downloadText, toCsv } from '@/lib/csv';
import { label } from '@/lib/labels';
import { NO_FILTER, RESULT, useAudit, useChain, type AuditEvent, type AuditFilter } from './lib';

const PAGE = 200;
const MAX = 1000;

export function AuditView() {
  const brandId = useBrandId()!;
  const [draft, setDraft] = useState<AuditFilter>(NO_FILTER);
  const [applied, setApplied] = useState<AuditFilter>(NO_FILTER);
  const [limit, setLimit] = useState(PAGE);
  const q = useAudit(brandId, applied, limit);
  const filtered = JSON.stringify(applied) !== JSON.stringify(NO_FILTER);
  const set = (k: keyof AuditFilter) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft({ ...draft, [k]: e.target.value });
  const badRange = !!draft.from && !!draft.to && draft.from > draft.to;
  return (
    <>
      <PageHeader
        title="Audit"
        description="Who did what, and what the system decided, for this brand. Events are only ever added: each one is sealed with the one before it."
        actions={
          <button type="button" className="btn btn-primary" disabled={!q.data?.length} onClick={() => exportCsv(brandId, q.data ?? [])}>
            Export {filtered ? 'filtered ' : ''}events
          </button>
        }
      />
      <div className="grid gap-6">
        <ChainStatus brandId={brandId} />
        <form
          className="panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (!badRange) {
              setApplied(draft);
              setLimit(PAGE);
            }
          }}
        >
          <Field label="Who" hint="exact name"><input className="input" value={draft.actor} onChange={set('actor')} /></Field>
          <Field label="What" hint="part of the action"><input className="input" value={draft.action} onChange={set('action')} placeholder="approve" /></Field>
          <Field label="Decision">
            <select className="input" value={draft.result} onChange={set('result')}>
              <option value="">Any</option>
              <option value="ok">Allowed</option>
              <option value="denied">Denied</option>
              <option value="failed">Failed</option>
            </select>
          </Field>
          <Field label="From" hint="UTC day"><input className="input" type="date" value={draft.from} onChange={set('from')} aria-invalid={badRange} /></Field>
          <Field label="To" hint="UTC day"><input className="input" type="date" value={draft.to} onChange={set('to')} aria-invalid={badRange} /></Field>
          <div className="flex items-end gap-2">
            <button type="submit" className="btn btn-secondary" disabled={badRange}>Apply</button>
            <button type="button" className="btn btn-quiet" disabled={!filtered && JSON.stringify(draft) === JSON.stringify(NO_FILTER)} onClick={() => { setDraft(NO_FILTER); setApplied(NO_FILTER); setLimit(PAGE); }}>Clear</button>
          </div>
          {badRange ? <p role="alert" className="text-sm text-danger sm:col-span-2 lg:col-span-6">The first day is after the last day.</p> : null}
        </form>

        <Async q={q} what="audit log" rows={6}>
          {(events) =>
            events.length === 0 ? (
              filtered ? (
                <StateBlock state="empty" title="No events match" action={<button type="button" className="btn btn-secondary" onClick={() => { setDraft(NO_FILTER); setApplied(NO_FILTER); }}>Clear the filters</button>}>
                  Nothing in this brand's log fits those filters.
                </StateBlock>
              ) : (
                <StateBlock state="empty" title="No audit events">Events appear as soon as anyone acts on this brand. This log should not stay empty.</StateBlock>
              )
            ) : (
              <section className="panel grid gap-3 p-4" aria-label="Audit log">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-line text-xs text-muted">
                        {['Time', 'Who', 'What', 'Decision', 'Ref'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {events.map((e) => (
                        <tr key={e.id} className="border-b border-line align-top last:border-0">
                          <td className="py-2 pr-3"><Time iso={e.createdAt} year /></td>
                          <td className="py-2 pr-3">{e.actor}</td>
                          <td className="py-2 pr-3">
                            <span className="font-medium">{e.action}</span>
                            <span className="block text-xs text-muted">{label(e.objectType)} <span className="font-mono">{e.objectId.slice(0, 8)}</span>{e.objectVersion !== null ? ` · version ${e.objectVersion}` : ''}</span>
                          </td>
                          <td className="py-2 pr-3">
                            <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${RESULT[e.result].tone}`}>{RESULT[e.result].label}</span>
                            {e.reason ? <span className="mt-1 block max-w-[28ch] text-xs text-muted">{e.reason}</span> : null}
                          </td>
                          <td className="py-2 font-mono text-xs text-muted" title={e.id}>{e.id.slice(-8)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="flex flex-wrap items-center gap-3 text-sm text-muted">
                  <span>Showing {events.length} event{events.length === 1 ? '' : 's'}, newest first.</span>
                  {events.length === limit && limit < MAX ? <button type="button" className="btn btn-secondary" onClick={() => setLimit(MAX)}>Show up to {MAX.toLocaleString('en')}</button> : null}
                  {events.length === limit && limit === MAX ? <span>That is the most one page shows; narrow the dates to see older events.</span> : null}
                </p>
              </section>
            )
          }
        </Async>
      </div>
    </>
  );
}

function ChainStatus({ brandId }: { brandId: string }) {
  const q = useChain(brandId);
  const qc = useQueryClient();
  const recheck = () => void qc.invalidateQueries({ queryKey: ['audit', brandId, 'chain'] });
  const again = <button type="button" className="btn btn-secondary" onClick={recheck} disabled={q.isFetching}>{q.isFetching ? 'Checking…' : 'Check again'}</button>;
  if (q.isPending) return <StateBlock state="loading" size="inline" title="Checking the log's seal" rows={1} />;
  if (q.isError) return <StateBlock state="error" size="inline" title="The seal could not be checked" action={again}>{q.error.message}</StateBlock>;
  const c = q.data;
  return (
    <div role={c.ok ? 'status' : 'alert'} data-chain={c.ok ? 'intact' : 'broken'} className={`flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 ${c.ok ? 'border-line bg-panel' : 'border-danger bg-danger/10'}`}>
      {c.ok ? <CircleCheck className="size-5 text-success-mark" aria-hidden /> : <ShieldAlert className="size-5 text-danger" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{c.ok ? 'The log is intact' : 'The log has been changed'}</p>
        <p className="text-sm text-muted">
          {c.ok
            ? `All ${c.checked} event${c.checked === 1 ? '' : 's'} of this brand's own chain match their seals. Tenant-level events about the brand sit in a separate chain.`
            : <>An event no longer matches its seal, starting at <span className="font-mono">{c.brokenAt}</span>. Treat everything after it as unverified and tell the platform admin.</>}
        </p>
      </div>
      {again}
    </div>
  );
}

function Field({ label: text, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="label">{text}{hint ? <span className="ml-1 text-xs font-normal text-muted">{hint}</span> : null}</span>
      {children}
    </label>
  );
}

function exportCsv(brandId: string, events: AuditEvent[]) {
  downloadText(
    `audit-${brandId.slice(0, 8)}.csv`,
    toCsv(
      ['time_utc', 'actor', 'action', 'object_type', 'object_id', 'object_version', 'decision', 'reason', 'event_id'],
      events.map((e) => [e.createdAt, e.actor, e.action, e.objectType, e.objectId, e.objectVersion, e.result, e.reason, e.id]),
    ),
  );
}
