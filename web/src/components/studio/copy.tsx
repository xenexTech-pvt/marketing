'use client';

// The copy of a draft: the master and one variant per channel (S10), the claims marked inside the text, the four rewrite actions and the
// brief the draft came from. A rewrite is a proposal: nothing is saved until the owner accepts it, which is an ordinary save on the version it was made from.
import { CircleAlert, CircleCheck, Languages, Plus, RefreshCw, Smile, Trash2, Scissors } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { MoneyText, MutationError } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { label } from '@/lib/labels';
import { CharCount, captionLength } from './checks';
import { Area, factLabel } from './fields';
import { LANGUAGE_LABEL, useAct, type DraftView } from './lib';

type Sentence = Schemas['StudioSentence'];
type Claim = DraftView['claims'][number];
type Fact = Schemas['StudioFactRef'];
export type FormCopy = { language: string; sentences: Sentence[]; hashtags: string; cta: string };
export type FormVariant = FormCopy & { channel: string };
const SENTENCES = { min: 1, max: 30 };
const EXPIRING_DAYS = 14;

export const toFormCopy = (c: { language: string; sentences: Sentence[]; hashtags?: string[]; cta?: string }): FormCopy => ({ language: c.language, sentences: c.sentences, hashtags: (c.hashtags ?? []).join(' '), cta: c.cta ?? '' });
export const copyBody = (c: FormCopy) => ({
  language: c.language,
  sentences: c.sentences.filter((s) => s.text.trim()).map((s) => ({ ...s, text: s.text.trim() })),
  hashtags: c.hashtags.split(/[\s,]+/).map((h) => h.replace(/^#/, '')).filter(Boolean),
  cta: c.cta.trim(),
});

// ---- claims marked inside the text -------------------------------------------------------------

const canon = (n: string) => {
  const parts = n.replace(/[, ]/g, '').split('.');
  if (parts.length > 2) return parts.join('.');
  const int = parts[0]!.replace(/^0+(?=\d)/, '');
  const frac = (parts[1] ?? '').replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Tone = 'ok' | 'soon' | 'bad';
type Mark = { start: number; end: number; tone: Tone };
const TONE: Record<Tone, { cls: string; word: string }> = {
  ok: { cls: 'bg-success-bg border-b-2 border-success', word: 'verified claim' },
  soon: { cls: 'bg-[color-mix(in_oklab,var(--theme-highlight)_45%,transparent)] border-b-2 border-ink', word: 'expiring claim' },
  bad: { cls: 'bg-[color-mix(in_oklab,var(--theme-danger)_14%,transparent)] border-b-2 border-danger', word: 'unverified claim, blocked' },
};

/** Where each claim sits in a text. A claim that is backed by a fact ending within two weeks is "expiring". */
export function marksOf(text: string, claims: Claim[], facts: Fact[], now = Date.now()): Mark[] {
  const out: Mark[] = [];
  for (const c of claims) {
    const fact = c.factId ? facts.find((f) => f.id === c.factId) : undefined;
    const soon = !!fact?.expiresAt && Date.parse(fact.expiresAt) - now < EXPIRING_DAYS * 86_400_000;
    const tone: Tone = !c.backed ? 'bad' : soon ? 'soon' : 'ok';
    const re = c.kind === 'number' || c.kind === 'price' ? /\d+(?:[,.]\d+| \d{3}(?!\d))*/g : new RegExp(`(?<![\\p{L}\\p{N}])${esc(c.text)}(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of text.matchAll(re)) if (c.kind !== 'number' && c.kind !== 'price' || canon(m[0]) === c.text) out.push({ start: m.index!, end: m.index! + m[0].length, tone });
  }
  out.sort((a, b) => a.start - b.start || b.end - a.end);
  return out.filter((m, i) => !out.slice(0, i).some((p) => p.end > m.start && p.start < m.end));
}

/** The text as saved, with each claim marked: green is backed by an approved fact, amber by a fact that ends soon, red has no fact and blocks Ready. */
export function Checked({ text, claims, facts, lang, name }: { text: string; claims: Claim[]; facts: Fact[]; lang?: string; name: string }) {
  if (!text.trim() || !claims.length) return null;
  const marks = marksOf(text, claims, facts);
  const parts: ReactNode[] = [];
  let at = 0;
  marks.forEach((m, i) => {
    parts.push(text.slice(at, m.start));
    parts.push(<mark key={i} className={`rounded-sm px-0.5 text-inherit ${TONE[m.tone].cls}`}>{text.slice(m.start, m.end)}<span className="sr-only"> ({TONE[m.tone].word})</span></mark>);
    at = m.end;
  });
  parts.push(text.slice(at));
  return (
    <div className="grid gap-1" role="group" aria-label={`Claims marked in ${name}`}>
      <p lang={lang} className="rounded-md border border-line bg-surface p-2.5 text-sm leading-relaxed break-words">{parts}</p>
      <ul className="flex flex-wrap gap-1.5 text-xs font-semibold" aria-label="Key to the marks">
        <li className={`rounded-full px-2 py-0.5 ${TONE.ok.cls}`}>Verified claim</li>
        <li className={`rounded-full px-2 py-0.5 ${TONE.soon.cls}`}>Expiring claim</li>
        <li className={`rounded-full px-2 py-0.5 ${TONE.bad.cls}`}>Blocked: unverified claim</li>
      </ul>
    </div>
  );
}

/** The saved text of a slide, scene or caption for the claim marks. */
export const slideText = (s: { headline: string; subline?: string; badge?: string }) => [s.headline, s.subline, s.badge].filter(Boolean).join(' · ');

// ---- the brief panel ----------------------------------------------------------------------------

export function BriefPanel({ v }: { v: DraftView }) {
  const b = v.brief;
  return (
    <section aria-labelledby="brief-h" className="panel grid gap-3 p-4">
      <h2 id="brief-h" className="text-lg font-semibold">Brief for this piece</h2>
      {!b ? <p className="text-sm text-muted">{v.draft.kind === 'own' ? 'Your own post has no brief: you wrote it yourself.' : 'The plan item this draft came from was deleted.'}</p> : (
        <>
          <dl className="grid gap-1.5 text-sm">
            {b.campaign ? <Row k="Campaign" v={`${b.campaign.name}${b.campaign.objective ? ` (${label(b.campaign.objective)})` : ''}`} /> : null}
            <Row k="Idea" v={b.item.idea} />
            <Row k="One call to action" v={b.item.cta} />
            <Row k="Channel" v={`${label(b.item.channel)}${b.item.format ? `, ${label(b.item.format)}` : ''}, ${b.item.day}`} />
            {b.item.pillar || b.item.funnel || b.item.intent ? <Row k="Pillar, funnel, intent" v={[b.item.pillar, b.item.funnel, b.item.intent].filter(Boolean).map((x) => label(x!)).join(' · ')} /> : null}
          </dl>
          {b.brief ? (
            <div className="grid gap-2">
              <p className="text-xs font-semibold text-muted">Campaign brief, version {b.brief.version} ({b.brief.status === 'approved' ? 'approved' : 'draft, not approved'})</p>
              {b.brief.sections.map((s) => (
                <div key={s.section} className="grid gap-0.5">
                  <h3 className="text-sm font-semibold">{label(s.section)}</h3>
                  <ul className="grid gap-1 text-sm">{s.statements.map((st, i) => <li key={i} className="break-words">{st.text}</li>)}</ul>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-muted">{b.campaign ? 'This campaign has no brief yet.' : 'This item is not part of a campaign, so there is no campaign brief.'}</p>}
        </>
      )}
    </section>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="grid gap-0.5"><dt className="text-xs font-semibold text-muted">{k}</dt><dd className="break-words">{v}</dd></div>
);

// ---- the copy tabs ------------------------------------------------------------------------------

type Proposal = Schemas['StudioRewriteProposal'];
const ACTIONS = [
  { action: 'regenerate', text: 'Regenerate', Icon: RefreshCw },
  { action: 'shorter', text: 'Shorter', Icon: Scissors },
  { action: 'warmer', text: 'Warmer', Icon: Smile },
] as const;

export function CopyTabs({ brandId, v, copies, variants, setCopies, setVariants, dirty }: {
  brandId: string; v: DraftView; copies: FormCopy[]; variants: FormVariant[]; dirty: boolean;
  setCopies: (c: FormCopy[]) => void; setVariants: (c: FormVariant[]) => void;
}) {
  const [tab, setTab] = useState<string>('master');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const channel = tab === 'master' ? null : tab;
  const rewrite = useAct(brandId, (b: Schemas['StudioRewriteRequest']) => unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/rewrite', { params: { path: { brandId, id: v.draft.id } }, body: { ...b, baseVersion: v.version.version } })));
  const accept = useAct(brandId, (p: Proposal) => {
    const body = copyBody({ ...toFormCopy(p.proposal) });
    const saved = (v.content.variants ?? []).map((x) => ({ ...copyBody(toFormCopy(x)), channel: x.channel }));
    const variants = p.channel ? [...saved.filter((x) => !(x.channel === p.channel && x.language === p.language)), { ...body, channel: p.channel }] : undefined;
    return unwrap(api.PATCH('/api/brands/{brandId}/studio/drafts/{id}', { params: { path: { brandId, id: v.draft.id } }, body: { baseVersion: p.baseVersion, ...(variants ? { variants: variants as never } : { copies: [body] }) } }));
  });
  const ask = (action: Schemas['StudioRewriteRequest']['action'], language: string, from?: string) => {
    setProposal(null);
    rewrite.mutate({ action, language, ...(channel ? { channel: channel as never } : {}), ...(from ? { from } : {}) }, { onSuccess: setProposal });
  };
  const tabs = [{ id: 'master', text: 'Master' }, ...v.channels.map((c) => ({ id: c, text: label(c) }))];

  return (
    <div className="grid gap-4">
      <div role="tablist" aria-label="Copy" className="flex flex-wrap gap-x-5 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id} type="button" role="tab" aria-selected={tab === t.id} id={`copy-tab-${t.id}`} aria-controls="copy-panel"
            className={`-mb-px border-b-2 px-0.5 py-2 text-sm whitespace-nowrap ${tab === t.id ? 'border-brand font-semibold' : 'border-transparent font-medium text-muted'}`}
            onClick={() => { setTab(t.id); setProposal(null); }}
          >{t.text}</button>
        ))}
      </div>
      <p className="text-xs text-muted">
        {channel
          ? `${label(channel)} posts its own variant of a language when there is one, and the master otherwise. Limits here are ${label(channel)}’s own.`
          : 'One master per language, then a variant for each channel. Any edit makes a new version and voids approvals of older ones.'}
      </p>
      <div role="tabpanel" id="copy-panel" aria-labelledby={`copy-tab-${tab}`} className="grid gap-6">
        {copies.map((c, ci) => {
          const lang = LANGUAGE_LABEL[c.language] ?? c.language;
          const hasText = c.sentences.some((s) => s.text.trim());
          const vi = channel ? variants.findIndex((x) => x.channel === channel && x.language === c.language) : -1;
          const target = channel ? variants[vi] : c;
          const others = v.languages.filter((l) => l !== c.language);
          const limit = v.limits.find((l) => l.channel === (channel ?? v.channel));
          const setTarget = (part: Partial<FormCopy>) => (channel ? setVariants(variants.map((x, i) => (i === vi ? { ...x, ...part } : x))) : setCopies(copies.map((x, i) => (i === ci ? { ...x, ...part } : x))));
          const suffix = channel ? ` (${label(channel)} variant)` : '';
          const savedOf = channel ? v.content.variants?.find((x) => x.channel === channel && x.language === c.language) : v.content.copies.find((x) => x.language === c.language);
          const where = `caption ${c.language}${channel ? ` @${channel}` : ''}`;
          return (
            <fieldset key={c.language} className="panel grid gap-3 p-4">
              <legend className="sr-only">{channel ? `${label(channel)} variant in ${lang}` : `Copy in ${lang}`}</legend>
              <h2 className="text-lg font-semibold" aria-hidden>{channel ? `${label(channel)} variant in ${lang}` : `Copy in ${lang}`}</h2>
              {channel && !target ? (
                <div className="grid gap-2">
                  <p className="text-sm text-muted">{label(channel)} posts the master copy in {lang}. Write a variant to change it for {label(channel)} only.</p>
                  <button
                    type="button" className="btn btn-secondary justify-self-start" disabled={!hasText}
                    onClick={() => setVariants([...variants, { ...c, channel, sentences: c.sentences.map((s) => ({ ...s })) }])}
                  ><Plus className="size-4" aria-hidden />Write a {label(channel)} variant in {lang}</button>
                </div>
              ) : target ? (
                <>
                  {target.sentences.every((s) => !s.text) ? <p className="text-sm text-muted">The model wrote nothing in this language. Write the caption here.</p> : null}
                  {target.sentences.map((s, si) => {
                    const cited = (s.factIds ?? []).map((id) => ({ id, fact: v.facts.find((x) => x.id === id) }));
                    return (
                      <div key={si} className="grid gap-1.5">
                        <div className="flex items-end gap-2">
                          <div className="min-w-0 flex-1"><Area label={`Sentence ${si + 1} in ${lang}${suffix}`} value={s.text} lang={c.language} onChange={(t) => setTarget({ sentences: target.sentences.map((x, j) => (j === si ? { ...x, text: t } : x)) })} /></div>
                          <button type="button" className="btn btn-quiet px-2" disabled={target.sentences.length <= SENTENCES.min} aria-label={`Remove ${lang}${suffix} sentence ${si + 1}`} onClick={() => setTarget({ sentences: target.sentences.filter((_, j) => j !== si) })}>
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        </div>
                        <ul aria-label={`Facts cited by sentence ${si + 1}`} className="flex flex-wrap gap-1.5 text-xs">
                          {s.claim ? null : <li className="rounded-full bg-[color-mix(in_oklab,var(--theme-ink)_7%,transparent)] px-2 py-0.5 text-muted">Not a claim</li>}
                          {s.claim && cited.length === 0 ? <li className="rounded-full bg-[color-mix(in_oklab,var(--theme-danger)_11%,transparent)] px-2 py-0.5 font-medium text-danger">A claim with no fact</li> : null}
                          {cited.map(({ id, fact }) => fact ? (
                            <li key={id} className="max-w-full rounded-full bg-success-bg px-2 py-0.5 break-words text-success">Fact: {factLabel(fact)}</li>
                          ) : (
                            <li key={id} className="rounded-full bg-[color-mix(in_oklab,var(--theme-danger)_11%,transparent)] px-2 py-0.5 font-medium text-danger">A cited fact is no longer approved</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                  <button type="button" className="btn btn-secondary justify-self-start" disabled={target.sentences.length >= SENTENCES.max} onClick={() => setTarget({ sentences: [...target.sentences, { text: '', claim: false, factIds: [] }] })}>
                    <Plus className="size-4" aria-hidden />Add a sentence in {lang}{suffix}
                  </button>
                  <CharCount n={captionLength(target.sentences)} limit={limit?.captionLimit ?? null} channel={channel ?? v.channel} />
                  {savedOf ? <Checked name={`${lang} caption${suffix}`} lang={c.language} text={savedOf.sentences.map((s) => s.text).join(' ')} claims={v.claims.filter((x) => x.where === where)} facts={v.facts} /> : null}
                  <div className="field">
                    <label className="label" htmlFor={`cta-${channel ?? 'm'}-${ci}`}>Call to action in {lang}{suffix}</label>
                    <input id={`cta-${channel ?? 'm'}-${ci}`} className="input" lang={c.language} value={target.cta} onChange={(e) => setTarget({ cta: e.target.value })} />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor={`tags-${channel ?? 'm'}-${ci}`}>Hashtags in {lang}{suffix}</label>
                    {/* grows with the list, so every hashtag can be read without scrolling inside the box */}
                    <textarea id={`tags-${channel ?? 'm'}-${ci}`} rows={1} className="input field-sizing-content h-auto min-h-10 resize-y py-2 leading-normal" lang={c.language} value={target.hashtags} onChange={(e) => setTarget({ hashtags: e.target.value })} />
                    <p className="hint">Separate with spaces. No # needed.{limit?.hashtagLimit ? ` ${label(channel ?? v.channel)} takes at most ${limit.hashtagLimit}.` : ''}</p>
                  </div>
                  <div role="group" aria-label={`Rewrite the ${lang} copy${suffix}`} className="flex flex-wrap items-center gap-2">
                    {ACTIONS.map(({ action, text, Icon }) => (
                      <button key={action} type="button" className="btn btn-secondary" disabled={dirty || rewrite.isPending || (action !== 'regenerate' && !hasText)} onClick={() => ask(action, c.language)}>
                        <Icon className="size-4" aria-hidden />{text}<span className="sr-only"> the {lang} copy{suffix}</span>
                      </button>
                    ))}
                    {others.map((o) => (
                      <button key={o} type="button" className="btn btn-secondary" disabled={dirty || rewrite.isPending || !hasText} onClick={() => ask('translate', o, c.language)}>
                        <Languages className="size-4" aria-hidden />Translate to {LANGUAGE_LABEL[o] ?? o}<span className="sr-only"> from the {lang} copy{suffix}</span>
                      </button>
                    ))}
                    {channel ? <button type="button" className="btn btn-quiet" onClick={() => setVariants(variants.filter((_, i) => i !== vi))}>Use the master copy<span className="sr-only"> in {lang} on {label(channel)}</span></button> : null}
                  </div>
                  <p className="text-xs text-muted">{dirty ? 'Save your changes first: a rewrite works on the saved version.' : 'Each action is one priced model call on this copy. It makes a proposal; nothing changes until you accept it.'}</p>
                </>
              ) : null}
            </fieldset>
          );
        })}
        {rewrite.isPending ? <p role="status" className="text-sm text-muted">Writing a proposal…</p> : null}
        <MutationError error={rewrite.error ?? accept.error} />
        {proposal ? <ProposalCard p={proposal} v={v} onAccept={() => accept.mutate(proposal, { onSuccess: () => setProposal(null) })} onDiscard={() => setProposal(null)} busy={accept.isPending} /> : null}
      </div>
    </div>
  );
}

const ACTION_LABEL = { regenerate: 'Regenerated', shorter: 'Shorter', warmer: 'Warmer', translate: 'Translated' } as const;
const textOf = (c: { sentences: { text: string }[] }) => c.sentences.map((s) => s.text).join(' ');

/** What a rewrite proposes, beside what it replaces, with its claims marked, its length against the limit and its price. */
function ProposalCard({ p, v, onAccept, onDiscard, busy }: { p: Proposal; v: DraftView; onAccept: () => void; onDiscard: () => void; busy: boolean }) {
  const lang = LANGUAGE_LABEL[p.language] ?? p.language;
  const n = captionLength(p.proposal.sentences);
  const over = p.captionLimit !== null && n > p.captionLimit;
  const unbacked = p.claims.filter((c) => !c.backed).length;
  return (
    <section aria-labelledby="proposal-h" className="panel grid gap-3 border-brand p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="proposal-h" className="text-lg font-semibold">Proposed version: {ACTION_LABEL[p.action]}, {lang}{p.channel ? `, ${label(p.channel)}` : ''}</h2>
        <p className="text-xs text-muted">Cost <MoneyText value={p.cost} /></p>
      </div>
      <p className="text-sm text-muted">Nothing is saved yet. Accepting it makes version {p.baseVersion + 1}; discarding it changes nothing.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="grid content-start gap-1">
          <h3 className="text-sm font-semibold">Now</h3>
          {p.before ? <p lang={p.language} className="text-sm break-words">{textOf(p.before) || 'No caption'}</p> : <p className="text-sm text-muted">There is no {lang} copy yet.</p>}
        </div>
        <div className="grid content-start gap-1">
          <h3 className="text-sm font-semibold">Proposed</h3>
          <Checked name="the proposed caption" lang={p.language} text={textOf(p.proposal)} claims={p.claims} facts={v.facts} />
          {p.claims.length === 0 ? <p lang={p.language} className="text-sm break-words">{textOf(p.proposal)}</p> : null}
          <p className="text-sm break-words">Call to action: {p.proposal.cta || 'none'}</p>
          <p className="text-sm break-words">Hashtags: {p.proposal.hashtags.length ? p.proposal.hashtags.map((h) => `#${h}`).join(' ') : 'none'}</p>
        </div>
      </div>
      <p className={`num text-xs ${over ? 'font-medium text-danger' : 'text-muted'}`}>{n}{p.captionLimit !== null ? ` of ${p.captionLimit}` : ''} characters{over ? ': over the limit, which blocks Ready once accepted' : ''}</p>
      {unbacked ? <p className="flex items-center gap-1.5 text-sm text-danger"><CircleAlert className="size-4" aria-hidden />{unbacked} {unbacked === 1 ? 'claim has' : 'claims have'} no approved fact behind {unbacked === 1 ? 'it' : 'them'}: accepting it will block Ready until fixed.</p> : p.claims.length ? <p className="flex items-center gap-1.5 text-sm text-success"><CircleCheck className="size-4" aria-hidden />Every claim is backed by an approved fact.</p> : null}
      {p.leftOut.length ? (
        <p className="text-sm text-muted">{p.leftOut.length} {p.leftOut.length === 1 ? 'sentence was' : 'sentences were'} left out because no approved fact backs {p.leftOut.length === 1 ? 'it' : 'them'}: <span className="break-words line-through">{p.leftOut.map((l) => l.text).join(' ')}</span></p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onAccept}>{busy ? 'Saving…' : `Accept as version ${p.baseVersion + 1}`}</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onDiscard}>Discard</button>
      </div>
    </section>
  );
}
