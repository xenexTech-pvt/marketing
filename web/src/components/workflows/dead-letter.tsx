'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Async, Can, MutationError, StateBlock, StatusBadge, Time, useAct, useBrandId } from '@/components/app';
import { badgeOf, KIND_LABEL, runAction, useDeadLetters } from './lib';

/** Runs that failed and are not running again. Retry is shown only where the module says it is safe. */
export function DeadLetters() {
  const brandId = useBrandId()!;
  const q = useDeadLetters(brandId);
  const qc = useQueryClient();
  const retry = useAct<string>(['workflows', brandId], async (id) => {
    await runAction(brandId, id, 'retry');
    await qc.invalidateQueries({ queryKey: ['workflows', brandId] });
  });
  return (
    <section className="panel grid gap-3 p-4" aria-label="Dead-letter queue">
      <h2 className="text-lg font-semibold">Dead-letter queue</h2>
      <p className="text-sm text-muted">Runs that failed and are not running again. A retry starts from the failed step; a publish send is never retried here.</p>
      <MutationError error={retry.error} />
      <Async q={q} what="failed runs" rows={2}>
        {(runs) =>
          runs.length === 0 ? (
            <StateBlock state="empty" size="inline" title="0 items">Failed runs that run out of retries land here.</StateBlock>
          ) : (
            <ul className="grid divide-y divide-line">
              {runs.map((r) => {
                const b = badgeOf(r);
                return (
                  <li key={r.id} data-dead={r.id} className="flex flex-wrap items-start gap-3 py-2 text-sm">
                    <span className="min-w-[10rem] font-medium">{r.label}<span className="block text-xs font-normal text-muted">{KIND_LABEL[r.kind]} · {r.finishedAt ? <Time iso={r.finishedAt} /> : 'not finished'}</span></span>
                    <StatusBadge status={b.status} label={b.label} />
                    <span className="min-w-[12rem] flex-1 text-xs text-muted">{r.error ?? r.note ?? 'No reason recorded'}</span>
                    {r.canRetry ? <Can need="editor"><button type="button" className="btn btn-secondary" disabled={retry.isPending} onClick={() => retry.mutate(r.id)}>Retry from the failed step</button></Can> : <span className="text-xs text-muted">Retry would not help</span>}
                  </li>
                );
              })}
            </ul>
          )
        }
      </Async>
    </section>
  );
}
