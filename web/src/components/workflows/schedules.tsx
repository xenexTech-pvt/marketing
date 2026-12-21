'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Async, Can, MutationError, ReadOnlyNote, StatusBadge, Time, useAct, useBrandId } from '@/components/app';
import { runNow, SCHEDULE_BADGE, setEmergency, setSchedule, useSchedules, type Schedules } from './lib';

/** The recurring jobs of the product with the brand's switches on each, and the Owner's Emergency pause. */
export function ScheduleBoard() {
  const brandId = useBrandId()!;
  const q = useSchedules(brandId);
  return <Async q={q} what="recurring jobs" rows={4}>{(v) => <Board brandId={brandId} v={v} />}</Async>;
}

function Board({ brandId, v }: { brandId: string; v: Schedules }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const keep = (d: Schedules) => qc.setQueryData(['workflows', brandId, 'schedules'], d);
  const toggle = useAct<{ job: string; paused?: boolean; skipNext?: boolean }>(['workflows', brandId], async (b) => keep(await setSchedule(brandId, b)));
  const now = useAct<string>(['workflows', brandId], async (job) => {
    const r = await runNow(brandId, job);
    keep(r.schedules);
    setNote(`${v.schedules.find((s) => s.job === job)?.name}: ${r.message}`);
  });
  const emergency = useAct<boolean>(['workflows', brandId], async (paused) => {
    keep(await setEmergency(brandId, paused));
    setConfirm(false);
  });
  const busy = toggle.isPending || now.isPending || emergency.isPending;
  return (
    <section className="panel grid gap-3 p-4" aria-label="Recurring jobs">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Recurring jobs</h2>
        <Can need="owner">
          {!v.emergency.paused && !confirm ? (
            <button type="button" className="btn btn-danger ml-auto" onClick={() => setConfirm(true)}>Emergency pause all</button>
          ) : null}
        </Can>
      </div>
      <ReadOnlyNote need="approver" />
      {v.emergency.paused ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-line-strong bg-panel p-3 text-sm" data-emergency="on">
          <span className="font-semibold">Emergency pause is on{v.emergency.since ? <> since <Time iso={v.emergency.since} /></> : null}{v.emergency.by ? ` by ${v.emergency.by}` : ''}.</span>
          <span>No AI call, search, picture or send starts for any brand until an Owner resumes.</span>
          <Can need="owner"><button type="button" className="btn btn-primary ml-auto" disabled={busy} onClick={() => emergency.mutate(false)}>Resume all</button></Can>
        </div>
      ) : null}
      {confirm ? (
        <div role="alertdialog" aria-label="Confirm emergency pause" className="grid gap-2 rounded-lg border border-line-strong p-3 text-sm">
          <p className="font-semibold">Stop everything for every brand?</p>
          <p>Every model call, search, picture and send stops until you resume. Runs that hit the pause fail as retryable. Posts already live stay live.</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => emergency.mutate(true)}>Pause everything</button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(false)}>Keep running</button>
          </div>
        </div>
      ) : null}
      <MutationError error={toggle.error ?? now.error ?? emergency.error} />
      {note ? <p role="status" className="text-sm text-muted">{note}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              {['Job', 'Cadence', 'State', 'Last run', 'Next run', 'Controls'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {v.schedules.map((s) => {
              const b = SCHEDULE_BADGE[s.state];
              return (
                <tr key={s.job} data-job={s.job} className="border-b border-line align-top last:border-0">
                  <td className="py-2 pr-3"><span className="font-medium">{s.name}</span><span className="block max-w-[34ch] text-xs text-muted">{s.what}</span></td>
                  <td className="py-2 pr-3">{s.cadence}</td>
                  <td className="py-2 pr-3"><StatusBadge status={b.status} label={b.label} /></td>
                  <td className="py-2 pr-3">
                    {s.lastRunAt ? <Time iso={s.lastRunAt} /> : <span className="text-muted">Not yet</span>}
                    {s.lastOk === false ? <span className="block max-w-[28ch] text-xs text-danger">{s.lastMessage ?? 'Failed'}</span> : s.lastMessage ? <span className="block max-w-[28ch] text-xs text-muted">{s.lastMessage}</span> : null}
                  </td>
                  <td className="py-2 pr-3">{s.nextRunAt ? <Time iso={s.nextRunAt} /> : <span className="text-muted">{s.paused ? '(paused)' : '(held)'}</span>}</td>
                  <td className="py-2">
                    <Can need="approver">
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => toggle.mutate({ job: s.job, paused: !s.paused })}>{s.paused ? 'Resume' : 'Pause'}</button>
                        {s.canSkip ? <button type="button" className="btn btn-secondary" disabled={busy || s.paused} onClick={() => toggle.mutate({ job: s.job, skipNext: !s.skipNext })}>{s.skipNext ? 'Do not skip' : 'Skip next'}</button> : null}
                        <button type="button" className="btn btn-secondary" disabled={busy || v.emergency.paused} onClick={() => now.mutate(s.job)}>Run now</button>
                      </div>
                    </Can>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
