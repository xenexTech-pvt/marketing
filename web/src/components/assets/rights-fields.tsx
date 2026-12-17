'use client';

import { useId } from 'react';
import { CHANNELS, type Rights } from './data';

/** The rights record as a form: owner, licence, territory, channels, commercial and paid use, term, expiry, people. */
export function RightsFields({ value, onChange, showPeople = true }: { value: Rights; onChange: (r: Rights) => void; showPeople?: boolean }) {
  const id = useId();
  const set = (p: Partial<Rights>) => onChange({ ...value, ...p });
  const text = (k: 'owner' | 'licence' | 'territory' | 'term', label: string, max: number, hint?: string) => (
    <div className="field">
      <label htmlFor={`${id}-${k}`} className="label">{label}</label>
      <input id={`${id}-${k}`} className="input" value={value[k] ?? ''} maxLength={max} aria-describedby={hint ? `${id}-${k}-hint` : undefined} onChange={(e) => set({ [k]: e.target.value })} />
      {hint ? <p id={`${id}-${k}-hint`} className="hint">{hint}</p> : null}
    </div>
  );
  const channels = value.channels ?? [];
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {text('owner', 'Owner or creator', 200, 'Who made it, or who owns it. Example: Sita Rai')}
        {text('licence', 'Licence', 500, 'Without one, no post can use it. Example: Own work, or Stock licence 4471')}
        {text('territory', 'Territory', 200, 'Example: Nepal, or worldwide')}
        {text('term', 'Term', 200, 'Example: 12 months from purchase')}
        <div className="field">
          <label htmlFor={`${id}-exp`} className="label">Licence ends</label>
          <input id={`${id}-exp`} className="input" type="date" value={value.expiresAt?.slice(0, 10) ?? ''} onChange={(e) => set({ expiresAt: e.target.value })} />
          <p className="hint">Leave empty if it does not end. From this day approvals block it.</p>
        </div>
      </div>
      <fieldset className="grid gap-2">
        <legend className="label">Channels it may be used on</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {CHANNELS.map((c) => (
            <label key={c} className="flex items-center gap-2">
              <input type="checkbox" className="size-4" checked={channels.includes(c)} onChange={(e) => set({ channels: e.target.checked ? [...channels, c] : channels.filter((x) => x !== c) })} />
              <span className="capitalize">{c}</span>
            </label>
          ))}
        </div>
        <p className="hint">Leave all empty if the licence does not limit channels.</p>
      </fieldset>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={!!value.commercialUse} onChange={(e) => set({ commercialUse: e.target.checked })} /> Commercial use allowed</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={!!value.paidUse} onChange={(e) => set({ paidUse: e.target.checked })} /> Paid ads allowed</label>
        {showPeople ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4" checked={value.modelRelease === false} onChange={(e) => { const { modelRelease: _drop, ...rest } = value; onChange(e.target.checked ? { ...rest, modelRelease: false } : rest); }} />
            It shows identifiable people (needs their consent as proof)
          </label>
        ) : null}
      </div>
    </div>
  );
}

/** The rights the server stores: blank text and an unset expiry are left out. */
export function cleanRights(r: Rights): Rights {
  const out: Rights = { ...r };
  for (const k of ['owner', 'licence', 'territory', 'term'] as const) {
    const v = out[k]?.trim();
    if (v) out[k] = v;
    else delete out[k];
  }
  if (!out.expiresAt) delete out.expiresAt;
  if (!out.channels?.length) delete out.channels;
  return out;
}
