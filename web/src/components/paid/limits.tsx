'use client';

import { useState } from 'react';
import { Can, MutationError } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { npr, useAct, type Limits } from './lib';

/** The spend limits. Everyone sees them; only an Owner changes them, and each change is written to the audit log. */
export function LimitsPanel({ brandId, limits, committed, remaining }: { brandId: string; limits: Limits; committed: number; remaining: number }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ capNpr: String(limits.capNpr), dailyCapNpr: String(limits.dailyCapNpr), campaignCapNpr: String(limits.campaignCapNpr) });
  const save = useAct(brandId, () =>
    unwrap(api.PUT('/api/brands/{brandId}/paid/settings', { params: { path: { brandId } }, body: { capNpr: Number(v.capNpr), dailyCapNpr: Number(v.dailyCapNpr), campaignCapNpr: Number(v.campaignCapNpr) } })),
  );
  const valid = Object.values(v).every((x) => /^\d+$/.test(x.trim())) && Number(v.capNpr) <= limits.ceilingNpr;
  return (
    <section className="panel grid gap-3 p-4" aria-label="Spend limits">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-base font-semibold">Spend limits</h2>
        <Can need="owner">{edit ? null : <button type="button" className="btn btn-secondary" onClick={() => setEdit(true)}>Change limits</button>}</Can>
      </div>
      {limits.capNpr === 0 ? <p className="text-sm text-danger">No limit is set, so nothing can launch. An Owner sets the limits first.</p> : null}
      {edit ? (
        <form
          className="grid gap-3"
          aria-label="Change spend limits"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined, { onSuccess: () => setEdit(false) });
          }}
        >
          {([['capNpr', 'Account cap (total, NPR)'], ['campaignCapNpr', 'Campaign cap (NPR)'], ['dailyCapNpr', 'Daily cap (NPR)']] as const).map(([k, name]) => (
            <label key={k} className="field">
              <span className="label">{name}</span>
              <input className="input num" inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
            </label>
          ))}
          <p className="text-xs text-muted">The account cap cannot go above {npr(limits.ceilingNpr)}, the ceiling for this deployment. Each change is audited.</p>
          <MutationError error={save.error} />
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={!valid || save.isPending}>Save limits</button>
            <button type="button" className="btn btn-quiet" onClick={() => setEdit(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <dl className="grid gap-2 text-sm">
          {([['Account cap', limits.capNpr], ['Committed', committed], ['Still free', remaining], ['Campaign cap', limits.campaignCapNpr], ['Daily cap', limits.dailyCapNpr]] as const).map(([k, n]) => (
            <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="num font-medium">{npr(n)}</dd></div>
          ))}
        </dl>
      )}
      <p className="text-xs text-muted">AI credits are counted separately from ad spend. Nothing here can raise a budget on its own.</p>
    </section>
  );
}
