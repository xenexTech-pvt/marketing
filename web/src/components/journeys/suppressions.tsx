'use client';

import { useState } from 'react';
import { Async, Can, MutationError, Time } from '@/components/app';
import { actions, useAct, useSuppressions } from './lib';

/** Addresses that get no journey email, whatever a consent record says. */
export function Suppressions({ brandId }: { brandId: string }) {
  const q = useSuppressions(brandId);
  const [email, setEmail] = useState('');
  const add = useAct(brandId, () => actions(brandId).suppress(email));
  const remove = useAct(brandId, (id: string) => actions(brandId).unsuppress(id));
  return (
    <section aria-labelledby="sup-h" className="panel grid gap-3 p-4">
      <h2 id="sup-h" className="text-base font-semibold">Suppression list</h2>
      <p className="text-sm text-muted">No journey email goes to these addresses. An unsubscribe link adds the address here by itself. Only an Owner can take one off.</p>
      <Async q={q} what="suppression list">
        {({ suppressions }) =>
          suppressions.length === 0 ? <p className="text-sm text-muted">No address is suppressed.</p> : (
            <ul className="divide-y divide-line">
              {suppressions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><span className="font-medium">{s.email}</span> <span className="text-muted">· {s.reason} · <Time iso={s.createdAt} /></span></span>
                  <Can need="owner"><button type="button" className="btn btn-quiet" disabled={remove.isPending} onClick={() => remove.mutate(s.id)}>Remove</button></Can>
                </li>
              ))}
            </ul>
          )
        }
      </Async>
      <Can need="editor">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => setEmail('') }); }}>
          <label className="field min-w-[16rem] flex-1"><span className="label">Suppress an address</span><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <button type="submit" className="btn btn-secondary" disabled={add.isPending}>Suppress</button>
        </form>
      </Can>
      <MutationError error={add.error ?? remove.error} />
    </section>
  );
}
