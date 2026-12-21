'use client';

import { useState } from 'react';
import { Can, MoneyText, MutationError, StateBlock, StatusBadge, Time } from '@/components/app';
import { actions, useAct, type Answer, type Overview } from './lib';

const FOUND = { yes: ['active', 'Found'], partly: ['waiting', 'Partly'], no: ['blocked', 'Not found'] } as const;
const ACCURATE = { yes: 'Accurate', no: 'Wrong', unknown: 'Not judged' } as const;

export function Geo({ brandId, o }: { brandId: string; o: Overview }) {
  const act = actions(brandId);
  const check = useAct(brandId, act.geo);
  const c = o.geo.check;
  const sh = o.geo.shares;
  return (
    <div className="grid gap-8">
      <section aria-labelledby="geo-site" className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="grid gap-1">
            <h2 id="geo-site" className="text-lg font-semibold">Are the approved facts on your site?</h2>
            <p className="max-w-[65ch] text-sm text-muted">An assistant can only quote what it can find. This reads up to 5 pages of the site and shows, for each approved fact, the words that state it. A fact it cannot quote from the page counts as not found.</p>
          </div>
          <Can need="editor">
            <div className="grid justify-items-end gap-1">
              <button type="button" className="btn btn-primary" disabled={check.isPending || !o.site} onClick={() => check.mutate()}>{check.isPending ? 'Checking…' : 'Check the facts on the site'}</button>
              <span className="text-xs text-muted">One model call, at most <MoneyText value={o.prices.geo} /></span>
            </div>
          </Can>
        </div>
        <MutationError error={check.error} />
        {!c ? (
          <StateBlock state="empty" size="inline" title="Not checked yet">{o.site ? 'Run the check to see which approved facts a visitor, or an assistant, can find on the site.' : 'Add the brand’s website under Brand first.'}</StateBlock>
        ) : (
          <div className="panel overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-muted"><tr>{['Approved fact', 'On the site', 'Words on the page', 'Page'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {c.items.map((i) => (
                  <tr key={i.factId} className="align-top">
                    <td className="px-3 py-2">{i.label}</td>
                    <td className="px-3 py-2"><StatusBadge status={FOUND[i.found][0]} label={FOUND[i.found][1]} /></td>
                    <td className="px-3 py-2 text-muted">{i.quote ? `“${i.quote}”` : ''}</td>
                    <td className="px-3 py-2 font-mono text-xs break-all">{i.url ? new URL(i.url).pathname || '/' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 py-2 text-xs text-muted">Checked <Time iso={c.createdAt} /> over {c.pages.length} {c.pages.length === 1 ? 'page' : 'pages'}.</p>
          </div>
        )}
      </section>

      <section aria-labelledby="geo-log" className="grid gap-3">
        <div className="grid gap-1">
          <h2 id="geo-log" className="text-lg font-semibold">AI answers you logged</h2>
          <p className="max-w-[65ch] text-sm text-muted">Ask an assistant a question yourself, then paste its answer here with the engine and the date. Nothing is sent to any engine. One answer is not a ranking, and nothing here claims what caused a change.</p>
        </div>
        <dl className="flex flex-wrap gap-2" aria-label="Counted apart">
          <Share label="Mention share" n={sh.mentioned} of={sh.answers} what="answers" />
          <Share label="Citation share" n={sh.cited} of={sh.answers} what="answers cite your site" />
          <Share label="Accuracy" n={sh.accurate} of={sh.judged} what="judged answers" />
        </dl>
        <Can need="editor"><AnswerForm brandId={brandId} /></Can>
        {o.geo.answers.length === 0 ? (
          <StateBlock state="empty" size="inline" title="No answers logged">Nothing here is sample data: empty means none has been pasted in yet.</StateBlock>
        ) : (
          <ul className="grid gap-2" aria-label="Logged answers">{o.geo.answers.map((a) => <AnswerRow key={a.id} a={a} brandId={brandId} />)}</ul>
        )}
      </section>
    </div>
  );
}

const Share = ({ label, n, of, what }: { label: string; n: number; of: number; what: string }) => (
  <div className="panel flex min-w-[10rem] flex-1 flex-col px-3 py-2">
    <dt className="text-xs text-muted">{label}</dt>
    <dd className="num text-xl font-semibold">{n} <span className="text-sm font-normal text-muted">of {of} {what}</span></dd>
  </div>
);

function AnswerRow({ a, brandId }: { a: Answer; brandId: string }) {
  const del = useAct(brandId, actions(brandId).deleteAnswer);
  return (
    <li className="panel grid gap-1 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{a.engine} <span className="font-normal text-muted">on {a.answeredOn}</span></span>
        <span className="flex items-center gap-2">
          <StatusBadge status={a.mentioned ? 'active' : 'draft'} label={a.mentioned ? 'Mentioned' : 'Not mentioned'} />
          <span className="text-muted">{ACCURATE[a.accurate]}</span>
          <Can need="editor"><button type="button" className="btn btn-quiet" disabled={del.isPending} onClick={() => del.mutate(a.id)}>Remove</button></Can>
        </span>
      </div>
      <p className="text-muted">Asked: {a.prompt}</p>
      <p className="line-clamp-4 whitespace-pre-wrap">{a.answer}</p>
      {a.citedUrls.length ? <p className="text-xs text-muted">Cited: {a.citedUrls.join(', ')}</p> : null}
      <MutationError error={del.error} />
    </li>
  );
}

function AnswerForm({ brandId }: { brandId: string }) {
  const [f, setF] = useState({ engine: '', prompt: '', answer: '', mentioned: false, cited: '', accurate: 'unknown' as Answer['accurate'], answeredOn: new Date().toISOString().slice(0, 10) });
  const log = useAct(brandId, actions(brandId).logAnswer);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form
      aria-label="Log an answer" className="panel grid gap-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        log.mutate(
          { engine: f.engine, prompt: f.prompt, answer: f.answer, mentioned: f.mentioned, citedUrls: f.cited.split('\n').map((u) => u.trim()).filter(Boolean), accurate: f.accurate, answeredOn: f.answeredOn },
          { onSuccess: () => setF((x) => ({ ...x, prompt: '', answer: '', cited: '', mentioned: false, accurate: 'unknown' })) },
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="field"><span className="label">Engine</span><input className="input" required maxLength={60} value={f.engine} onChange={(e) => set('engine', e.target.value)} /></label>
        <label className="field"><span className="label">Date asked</span><input className="input" type="date" required value={f.answeredOn} onChange={(e) => set('answeredOn', e.target.value)} /></label>
        <label className="field"><span className="label">Was the answer accurate?</span>
          <select className="input" value={f.accurate} onChange={(e) => set('accurate', e.target.value as Answer['accurate'])}><option value="unknown">Not judged</option><option value="yes">Accurate</option><option value="no">Wrong</option></select>
        </label>
      </div>
      <label className="field"><span className="label">Question you asked</span><input className="input" required maxLength={500} value={f.prompt} onChange={(e) => set('prompt', e.target.value)} /></label>
      <label className="field"><span className="label">Answer you got (paste it)</span><textarea className="input min-h-24 py-2" required maxLength={8000} value={f.answer} onChange={(e) => set('answer', e.target.value)} /></label>
      <label className="field"><span className="label">Addresses it cited, one per line</span><textarea className="input min-h-16 py-2" value={f.cited} onChange={(e) => set('cited', e.target.value)} /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.mentioned} onChange={(e) => set('mentioned', e.target.checked)} /> The answer mentions the brand</label>
      <MutationError error={log.error} />
      <div><button type="submit" className="btn btn-primary" disabled={log.isPending}>{log.isPending ? 'Saving…' : 'Log the answer'}</button></div>
    </form>
  );
}
