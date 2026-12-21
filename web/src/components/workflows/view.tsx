'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Async, Can, MoneyText, MutationError, PageHeader, StateBlock, StatusBadge, Time, useAct, useBrandId } from '@/components/app';
import { DeadLetters } from './dead-letter';
import { ScheduleBoard } from './schedules';
import { badgeOf, KIND_LABEL, runAction, useRunDetail, useRuns, type WorkflowRun } from './lib';

export function WorkflowsView() {
  const brandId = useBrandId()!;
  const q = useRuns(brandId);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Workflows"
        description="The recurring jobs, with a pause for each, and every run this brand's work has started: imports, plan and studio drafts, research and publish sends. Retry resumes from the step that failed, so a paid call that finished is not paid for again."
        actions={<button type="button" className="btn btn-secondary" onClick={() => void q.refetch()} disabled={q.isFetching}>{q.isFetching ? 'Refreshing…' : 'Refresh'}</button>}
      />
      <div className="mb-6 grid gap-6">
        <ScheduleBoard />
        <DeadLetters />
      </div>
      <Async q={q} what="workflow runs" rows={5}>
        {(runs) =>
          runs.length === 0 ? (
            <StateBlock state="empty" title="No workflows have run">A run appears here as soon as the brand's work starts one: a website import, a plan draft, a studio run, a research run or a publish send.</StateBlock>
          ) : (
            <div className="grid gap-6">
              <section className="panel p-4" aria-label="Workflow runs">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-line text-xs text-muted">
                        {['Run', 'State', 'Step', 'Started', 'Finished', 'Cost', 'Retries', ''].map((h) => <th key={h || 'x'} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {runs.map((r) => <Row key={r.id} r={r} selected={open === r.id} onOpen={() => setOpen(open === r.id ? null : r.id)} />)}
                    </tbody>
                  </table>
                </div>
              </section>
              {open ? <Detail brandId={brandId} id={open} /> : null}
            </div>
          )
        }
      </Async>
    </>
  );
}

function Row({ r, selected, onOpen }: { r: WorkflowRun; selected: boolean; onOpen: () => void }) {
  const b = badgeOf(r);
  return (
    <tr data-run={r.id} className="border-b border-line align-top last:border-0">
      <td className="py-2 pr-3">
        <span className="font-medium">{r.label}</span>
        <span className="block text-xs text-muted">{KIND_LABEL[r.kind]} · <span className="font-mono">{r.id.slice(-8)}</span></span>
      </td>
      <td className="py-2 pr-3">
        <StatusBadge status={b.status} label={b.label} />
        {r.error ? <span className="mt-1 block max-w-[30ch] text-xs text-muted">{r.error}</span> : null}
      </td>
      <td className="py-2 pr-3 text-muted">{r.step ? r.step.replaceAll('_', ' ') : '—'}</td>
      <td className="py-2 pr-3">{r.startedAt ? <Time iso={r.startedAt} /> : <span className="text-muted">—</span>}</td>
      <td className="py-2 pr-3">{r.finishedAt ? <Time iso={r.finishedAt} /> : <span className="text-muted">—</span>}</td>
      <td className="py-2 pr-3">{r.cost ? <MoneyText value={r.cost} /> : <span className="text-muted">—</span>}</td>
      <td className="num py-2 pr-3">{r.retries}</td>
      <td className="py-2"><button type="button" className="btn btn-quiet" aria-expanded={selected} onClick={onOpen}>{selected ? 'Hide' : 'Details'}</button></td>
    </tr>
  );
}

function Detail({ brandId, id }: { brandId: string; id: string }) {
  const q = useRunDetail(brandId, id);
  const qc = useQueryClient();
  const act = useAct<'cancel' | 'retry'>(['workflows', brandId], async (verb) => {
    const d = await runAction(brandId, id, verb);
    qc.setQueryData(['workflows', brandId, 'detail', id], d);
  });
  return (
    <section className="panel grid gap-4 p-4" aria-label="Run detail">
      <Async q={q} what="run" rows={3}>
        {(d) => {
          const r = d.run;
          const b = badgeOf(r);
          return (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-semibold">{r.label}</h2>
                <StatusBadge status={b.status} label={b.label} />
                <span className="ml-auto flex gap-2">
                  {r.canRetry ? <Can need="editor"><button type="button" className="btn btn-primary" disabled={act.isPending} onClick={() => act.mutate('retry')}>Retry from the failed step</button></Can> : null}
                  {r.canCancel ? <Can need="editor"><button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => act.mutate('cancel')}>Cancel run</button></Can> : null}
                </span>
              </div>
              <MutationError error={act.error} />
              {r.error ? <p role="status" className="text-sm"><span className="font-semibold">Why it stopped: </span>{r.error}</p> : null}
              {r.note ? <StateBlock state={r.state === 'unknown' ? 'error' : 'stale'} size="inline" title={r.state === 'unknown' ? 'Do not retry' : 'Managed elsewhere'}>{r.note}</StateBlock> : null}
              {d.steps.length ? (
                <ol className="grid gap-1 text-sm" aria-label="Steps">
                  {d.steps.map((s) => (
                    <li key={s.index} data-step-status={s.status} className="flex flex-wrap items-baseline gap-x-3 border-b border-line py-1.5 last:border-0">
                      <span className="num w-6 text-muted">{s.index}</span>
                      <span className="font-mono text-xs">{s.name}</span>
                      <span className={s.status === 'failed' ? 'font-semibold text-danger' : 'text-muted'}>{s.status === 'failed' ? 'Failed' : 'Done'}</span>
                      {s.error ? <span className="text-xs text-muted">{s.error}</span> : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted">{d.stepsAvailable ? 'The engine recorded no steps yet.' : 'The workflow engine holds no steps for this run.'}</p>
              )}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-muted">Model and search calls</dt><dd className="num">{d.calls}{d.failedCalls ? ` (${d.failedCalls} failed)` : ''}</dd></div>
                <div><dt className="text-xs text-muted">Retries</dt><dd className="num">{r.retries}</dd></div>
                <div className="col-span-2"><dt className="text-xs text-muted">Workflow ID</dt><dd className="font-mono text-xs break-all">{d.workflowId ?? '—'}</dd></div>
              </dl>
            </>
          );
        }}
      </Async>
    </section>
  );
}
