'use client';

import { useState } from 'react';
import { Can, MutationError, StatusBadge, Time, useAct, useBrandId } from '@/components/app';
import { rollbackPrompt, savePrompt, setBudget, usePrompts, type AiRole } from './lib';

/** The role's monthly NPR cap across the account: spent so far, and the Owner's field. */
export function Budget({ role }: { role: AiRole }) {
  const brandId = useBrandId()!;
  const [text, setText] = useState(role.budget.capNpr ?? '');
  const save = useAct<string | null>(['roles', brandId], (cap) => setBudget(brandId, role.key, cap));
  const valid = text === '' || /^\d{1,10}(\.\d{1,2})?$/.test(text);
  const cap = role.budget.capNpr;
  const left = cap === null ? null : Math.max(0, Number(cap) - Number(role.budget.spentNpr)).toFixed(2);
  return (
    <div className="grid gap-1 border-t border-line pt-3 text-sm" data-budget={role.key}>
      <p className="text-xs font-semibold text-muted">Monthly budget (all brands)</p>
      <p>
        <span className="num">NPR {role.budget.spentNpr}</span> spent of {cap === null ? 'no role cap (only the account cap applies)' : <span className="num">NPR {cap}, NPR {left} left</span>}.
        {cap !== null && left === '0.00' ? <span className="ml-2"><StatusBadge status="blocked" label="Budget used up" /></span> : null}
      </p>
      <Can need="owner">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(text === '' ? null : text); }}>
          <label className="grid gap-1 text-xs text-muted">
            <span>{role.name} budget in NPR</span>
            <input className="input w-36" inputMode="decimal" value={text} placeholder="No cap" aria-invalid={!valid} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-secondary" disabled={!valid || save.isPending}>Save budget</button>
        </form>
      </Can>
      <MutationError error={save.error} />
    </div>
  );
}

/** The role's system prompt as versions: the active text, an editor for the Owner, and roll back to an earlier one. */
export function Prompt({ role }: { role: AiRole }) {
  const brandId = useBrandId()!;
  const q = usePrompts(brandId);
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const mine = q.data?.roles.find((r) => r.role === role.key);
  const active = mine?.versions.find((v) => v.active);
  const save = useAct<string>(['roles', brandId], async (system) => { await savePrompt(brandId, role.key, system, note.trim() || null); setDraft(null); setNote(''); });
  const back = useAct<number>(['roles', brandId], (v) => rollbackPrompt(brandId, role.key, v));
  const max = q.data?.maxLength ?? 4000;
  const text = draft ?? active?.system ?? '';
  return (
    <details className="border-t border-line pt-3 text-sm" data-prompt={role.key}>
      <summary className="cursor-pointer font-semibold">Prompt · {active ? (active.version === 0 ? 'built-in text' : `version ${active.version}`) : 'loading'}</summary>
      {mine && q.data ? (
        <div className="mt-3 grid gap-3">
          <Can need="owner" fallback={<p className="whitespace-pre-wrap rounded-lg border border-line p-3 text-xs">{active?.system}</p>}>
            <label className="grid gap-1">
              <span className="label">{role.name} system prompt</span>
              <textarea className="input min-h-28" value={text} maxLength={max + 200} onChange={(e) => setDraft(e.target.value)} />
              <span className="hint">{text.length} of {max}. Saving makes a new version and it is used by the next call.</span>
            </label>
            <label className="grid gap-1">
              <span className="label">What changed (optional)</span>
              <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div><button type="button" className="btn btn-primary" disabled={save.isPending || draft === null || draft === active?.system} onClick={() => save.mutate(text)}>Save as new version</button></div>
          </Can>
          <div className="rounded-lg border border-line p-3 text-xs">
            <p className="font-semibold">Always added after the prompt</p>
            <p className="mt-1 text-muted">{q.data.rules}</p>
          </div>
          <ol className="grid gap-1" aria-label={`${role.name} prompt versions`}>
            {mine.versions.map((v) => (
              <li key={v.version} data-version={v.version} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5 last:border-0">
                <span className="num w-20">{v.version === 0 ? 'Built-in' : `Version ${v.version}`}</span>
                {v.active ? <StatusBadge status="active" label="Active" /> : null}
                <span className="min-w-[8rem] flex-1 text-xs text-muted">{v.note ?? ''}{v.createdBy ? ` · ${v.createdBy}` : ''} {v.createdAt ? <Time iso={v.createdAt} /> : null}</span>
                {!v.active ? <Can need="owner"><button type="button" className="btn btn-secondary" disabled={back.isPending} onClick={() => back.mutate(v.version)}>Make active</button></Can> : null}
              </li>
            ))}
          </ol>
          <MutationError error={save.error ?? back.error} />
        </div>
      ) : null}
    </details>
  );
}
