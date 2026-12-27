import type { ApprovedFact } from '../../contracts/common.ts';
import type { DraftContent, DraftKind, RenderRecord } from '../../db/schema/studio.ts';
import { foldText, WORD_END, WORD_START } from '../../text/normalise.ts';
import { contrast } from '../knowledge/index.ts';
import type { BrandKit } from '../../render/index.ts';
import { mediaProblem } from '../../platforms/media.ts';
import { lengthOn } from '../../platforms/text.ts';
import { CAPABILITIES, HASHTAG_LIMITS, isPlatform } from '../publish/capabilities.ts'; // the leaf file, not publish/index.ts: Publish reads Studio lazily to avoid an import cycle

export type Finding = {
  check: 'unverified_number' | 'prohibited_word' | 'too_long' | 'missing_cta' | 'expired_fact' | 'no_rights' | 'text_overflow' | 'not_rendered' | 'low_contrast' | 'many_hashtags' | 'ai_picture' | 'unbacked_claim' | 'missing_alt' | 'platform_fit';
  blocking: boolean; where: string; message: string;
};

/** Limits by channel come from Publish's capabilities (email and website have no caption limit). */
const capsOf = (channel: string) => (isPlatform(channel) ? CAPABILITIES[channel] : undefined);

/** "1,500.50" is "1500.5"; compared as text, so no two numbers share a form (Number() makes NaN, Infinity, rounding). */
function canonical(n: string): string {
  const parts = n.replace(/[, ]/g, '').split('.');
  if (parts.length > 2) return parts.join('.'); // a date or version such as 24.10.2026, compared as written
  const int = parts[0]!.replace(/^0+(?=\d)/, '');
  const frac = (parts[1] ?? '').replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/** Number tokens: digit runs with optional , or . separators, or a space before a group of three ("18 000"). */
export function numbersIn(s: string): string[] {
  return (foldText(s).match(/\d+(?:[,.]\d+| \d{3}(?!\d))*/g) ?? []).map(canonical);
}

const flat = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? '');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word, in the comparison form (foldText), so no invisible, look-alike or width trick can hide a word. */
export function containsWord(text: string, word: string): boolean {
  const w = foldText(word);
  return !!w && new RegExp(`${WORD_START}${escapeRe(w)}${WORD_END}`, 'u').test(foldText(text));
}

/** The prohibited words and claims of the voice and positioning facts. */
export function prohibitedOf(facts: ApprovedFact[]): string[] {
  return facts
    .filter((f) => (f.section === 'voice' && f.field === 'prohibited_words') || (f.section === 'positioning' && f.field === 'prohibited_claims'))
    .flatMap((f) => (Array.isArray(f.value) ? f.value : [f.value]))
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

/** How many cards a draft must have rendered, and the text on each. */
export function cardsOf(kind: DraftKind, c: DraftContent): { headline: string; subline?: string; badge?: string }[] {
  if (kind === 'static') return c.slides.slice(0, 1);
  if (kind === 'carousel') return c.slides;
  if (kind === 'video') return c.scenes.map((s) => ({ headline: s.onScreenText }));
  return [];
}

/** Every fact id the content cites: its sentences', slides' and scenes'. */
export const citedIds = (c: DraftContent) => [...new Set([...c.copies.flatMap((x) => x.sentences), ...(c.variants ?? []).flatMap((x) => x.sentences), ...c.slides, ...c.scenes].flatMap((s) => s.factIds ?? []))];

const captionOf = (c: DraftContent['copies'][number]) => c.sentences.map((s) => s.text).join(' ');

/** Text units: [where, text, parts]. Numbers are read part by part, as each part is shown apart: joined, a headline "NPR 1" and a badge "500 left" would read as 1500. */
export function unitsOf(c: DraftContent): [string, string, string[]][] {
  const units: [string, string, string[]][] = [];
  const unit = (where: string, parts: (string | undefined)[]) => {
    const p = parts.filter((x): x is string => !!x);
    units.push([where, p.join(' '), p]);
  };
  for (const x of c.copies) {
    unit(`caption ${x.language}`, [captionOf(x)]);
    unit(`cta ${x.language}`, [x.cta]);
    unit(`hashtags ${x.language}`, x.hashtags);
  }
  for (const x of c.variants ?? []) {
    unit(`caption ${x.language} @${x.channel}`, [captionOf(x)]);
    unit(`cta ${x.language} @${x.channel}`, [x.cta]);
    unit(`hashtags ${x.language} @${x.channel}`, x.hashtags);
  }
  if (c.options?.youtube) unit('YouTube title', [c.options.youtube.title]);
  c.slides.forEach((s, n) => unit(`slide ${n + 1}`, [s.headline, s.subline, s.badge]));
  c.scenes.forEach((s, n) => unit(`scene ${n + 1}`, [s.onScreenText, s.voiceover]));
  return units;
}

export type ClaimKind = 'number' | 'price' | 'superlative' | 'guarantee' | 'health' | 'finance' | 'credential';
export type Claim = { where: string; kind: ClaimKind; /** The words that make it a claim, as written. */ text: string; /** The sentence they are in. */ sentence: string; backed: boolean; factId: string | null };

// English terms; Nepali copy is not read for them (a shortcut: the brand's other checks, numbers and prohibited words, still apply).
const CLAIM_TERMS: Record<Exclude<ClaimKind, 'number' | 'price'>, string[]> = {
  superlative: ['best', 'no. 1', 'number one', '#1', 'leading', 'lowest', 'cheapest', 'fastest', 'finest', 'most trusted', 'top-rated', 'top rated', 'unbeatable', 'unmatched', 'world-class', 'world class'],
  guarantee: ['guarantee', 'guaranteed', '100%', 'risk-free', 'risk free', 'money back', 'money-back', 'no risk', 'never fails'],
  health: ['cure', 'cures', 'heal', 'heals', 'treats', 'detox', 'weight loss', 'lose weight', 'boosts immunity', 'immunity', 'clinically proven', 'doctor recommended', 'medically proven', 'anti-ageing', 'anti-aging'],
  finance: ['returns', 'guaranteed returns', 'profit', 'passive income', 'interest rate', 'no collateral', 'zero collateral', 'instant loan', 'loan approved', 'double your money'],
  credential: ['certified', 'organic', 'approved by', 'accredited', 'award-winning', 'award winning', 'licensed', 'iso'],
};
const CURRENCY = /\b(?:npr|nrs|rs|inr|usd)\b\.?|[₹$रु]/iu;

const sentencesOf = (text: string) => text.split(/(?<=[.!?।])\s+/).map((x) => x.trim()).filter(Boolean);

/**
 * Every claim in the draft's free text (numbers, prices, superlatives, guarantees, health, finance and credential words),
 * each marked backed or not. A word is backed when a cited fact that is approved today holds the same word; a number or
 * price when a cited approved fact holds the number. Compared in the folded form, whole words only.
 */
export function claimsOf(c: DraftContent, facts: ApprovedFact[]): Claim[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const cited = citedIds(c).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const nums = cited.map((f) => ({ id: f.id, set: new Set(numbersIn(flat(f.value))) }));
  const out: Claim[] = [];
  for (const [where, , parts] of unitsOf(c)) {
    if (where.startsWith('hashtags')) continue;
    const seen = new Set<string>();
    for (const part of parts) for (const sentence of sentencesOf(part)) {
      for (const [kind, terms] of Object.entries(CLAIM_TERMS) as [Exclude<ClaimKind, 'number' | 'price'>, string[]][])
        for (const t of terms) {
          if (!containsWord(sentence, t) || seen.has(`${kind}|${foldText(t)}`)) continue;
          seen.add(`${kind}|${foldText(t)}`);
          const hit = cited.find((f) => containsWord(flat(f.value), t));
          out.push({ where, kind, text: t, sentence, backed: !!hit, factId: hit?.id ?? null });
        }
      for (const n of new Set(numbersIn(sentence))) {
        if (seen.has(`n|${n}`)) continue;
        seen.add(`n|${n}`);
        const hit = nums.find((x) => x.set.has(n));
        out.push({ where, kind: CURRENCY.test(sentence) ? 'price' : 'number', text: n, sentence, backed: !!hit, factId: hit?.id ?? null });
      }
    }
  }
  return out;
}

/** The text a screen reader gets for a card with no photograph: what the card says. */
export const cardAlt = (s: { headline: string; subline?: string; badge?: string }) => [s.headline, s.subline, s.badge].filter(Boolean).join('. ');

/** The caption limit of a channel in characters, or null when it has none. */
export const captionLimit = (channel: string): number | null => capsOf(channel)?.textLimit ?? null;
/** The most hashtags a channel takes, or null when it states none. */
export const hashtagLimit = (channel: string): number | null => (isPlatform(channel) ? HASHTAG_LIMITS[channel] : undefined) ?? null;

/** The tightest of a set of limits, with the channel that sets it. */
const tightest = (channels: string[], of: (ch: string) => number | null): [string, number] | null => {
  const l = channels.flatMap((ch) => { const n = of(ch); return n === null ? [] : [[ch, n] as [string, number]]; });
  return l.length ? l.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
};

export function checkDraft(i: {
  kind: DraftKind; channel: string; content: DraftContent; renders: RenderRecord[]; version: number; facts: ApprovedFact[];
  prohibited: string[]; assetsWithRights: Set<string>; kit: BrandKit; now?: Date;
  /** Assets an image model generated: a slide that uses one says so, for the owner and the approver. */
  generatedAssets?: Set<string>;
}): Finding[] {
  void i.version; // renders are stored on the version row, so they already are this version's
  const out: Finding[] = [];
  const add = (check: Finding['check'], blocking: boolean, where: string, message: string) => out.push({ check, blocking, where, message });
  const c = i.content;
  const now = i.now ?? new Date();
  const byId = new Map(i.facts.map((f) => [f.id, f]));
  const cited = citedIds(c);

  // expired_fact: a cited fact that today's approved list lacks (expired, changed, retracted) or whose expiry has passed.
  for (const id of cited) {
    const f = byId.get(id);
    if (!f || (f.expiresAt && new Date(f.expiresAt) <= now)) add('expired_fact', true, `fact ${id}`, 'A fact this draft cites is not approved any more');
  }

  const units = unitsOf(c);
  const texts = units.map(([where, text]) => [where, text] as const);

  // A model may state only what a cited fact says, so there an unbacked number or claim blocks. An own post is a person's own words
  // (a price, a date, a phone number): the same findings are notes, for them and for whoever approves it.
  const strict = i.kind !== 'own';
  const allowed = new Set(cited.flatMap((id) => numbersIn(flat(byId.get(id)?.value))));
  for (const [where, , parts] of units)
    for (const n of new Set(parts.flatMap(numbersIn)))
      if (!allowed.has(n)) add('unverified_number', strict, where, `${n} is not in any approved fact this draft cites`);

  // Words that claim something (superlatives, guarantees, health, finance, credentials) need a cited approved fact that says the same.
  // Numbers and prices are judged just above, so they are not blocked twice.
  for (const k of claimsOf(c, i.facts))
    if (!k.backed && k.kind !== 'number' && k.kind !== 'price') add('unbacked_claim', strict, k.where, `"${k.text}" is a ${k.kind} claim and no approved fact this draft cites says it. Remove it, or cite the fact that backs it`);

  // A hashtag runs words together ("PashminaGuaranteed"), so there the word is looked for anywhere in it.
  const runTogether = (s: string) => foldText(s).replace(/[\s_]+/g, '');
  const inTags = (tags: string, w: string) => !!runTogether(w) && tags.split(' ').some((t) => runTogether(t).includes(runTogether(w)));
  for (const [where, text] of texts)
    for (const w of i.prohibited)
      if (where.startsWith('hashtags') ? inTags(text, w) : containsWord(text, w)) add('prohibited_word', true, where, `Uses "${w}", which the brand prohibits`);

  // An own post goes to every channel the owner picked, so the tightest limit counts. A channel with a variant of a language is judged on its variant, with its own limits.
  const channels = i.kind === 'own' && c.channels?.length ? c.channels : [i.channel];
  const hasVariant = (ch: string, language: string) => !!c.variants?.some((v) => v.channel === ch && v.language === language);
  const judge = (x: DraftContent['copies'][number], where: string, on: string[]) => {
    // Each platform counts its own way (X weighs a link as 23), so each is measured against its own limit; the one furthest over is named.
    const over = on.flatMap((ch) => { const max = captionLimit(ch); const n = lengthOn(ch, captionOf(x)); return max !== null && n > max ? [{ ch, n, max }] : []; }).sort((a, b) => b.n / b.max - a.n / a.max)[0];
    if (over) add('too_long', true, `caption ${where}`, `${over.n} characters; ${over.ch} allows ${over.max}`);
    const tags = tightest(on, hashtagLimit);
    if (tags && x.hashtags.length > tags[1]) add('platform_fit', true, `hashtags ${where}`, `${x.hashtags.length} hashtags; ${tags[0]} allows ${tags[1]}`);
    if (x.hashtags.length > 10) add('many_hashtags', false, `hashtags ${where}`, `${x.hashtags.length} hashtags; 10 or fewer read better`);
  };
  for (const x of c.copies) {
    judge(x, x.language, channels.filter((ch) => !hasVariant(ch, x.language)));
    if (i.kind !== 'own' && !x.cta.trim()) add('missing_cta', true, `cta ${x.language}`, 'No call to action');
  }
  for (const v of c.variants ?? []) judge(v, `${v.language} @${v.channel}`, [v.channel]);
  if (!c.copies.length) add('missing_cta', true, 'copy', 'No call to action');

  c.slides.forEach((s, n) => {
    if (s.photoAssetId && !i.assetsWithRights.has(s.photoAssetId)) add('no_rights', true, `slide ${n + 1}`, 'The photo cannot be used: no licence is recorded, consent is missing, the licence has expired or it was archived');
    if (s.photoAssetId && !s.alt?.trim()) add('missing_alt', true, `slide ${n + 1}`, `Slide ${n + 1} has a photograph and no alt text`);
    if (s.photoAssetId && i.generatedAssets?.has(s.photoAssetId)) add('ai_picture', false, `slide ${n + 1}`, `Slide ${n + 1} has an AI-generated picture`);
  });
  if (i.kind === 'own') {
    (c.media ?? []).forEach((m, n) => {
      const photo = i.renders.find((r) => r.index === n)?.type !== 'video';
      if (!i.assetsWithRights.has(m.assetId)) add('no_rights', true, `media ${n + 1}`, 'This file cannot be used: no licence is recorded, consent is missing, the licence has expired or it was archived');
      if (photo && !m.alt?.trim()) add('missing_alt', false, `media ${n + 1}`, `Photo ${n + 1} has no alt text`);
    });
    if (!i.renders.length) add('platform_fit', true, 'media', 'An own post needs 1 to 10 photos or one video');
    for (const ch of channels) {
      const problem = mediaProblem(ch, i.renders.map((r) => ({ kind: r.type, width: r.width, height: r.height, key: r.key, ...(r.seconds !== undefined ? { seconds: r.seconds } : {}) })));
      if (problem && i.renders.length) add('platform_fit', true, `media ${ch}`, `${ch}: ${problem}`);
    }
  }

  for (const id of new Set(i.renders.flatMap((r) => (r.logoAssetId ? [r.logoAssetId] : []))))
    if (!i.assetsWithRights.has(id)) add('no_rights', true, 'renders', 'The logo in the renders cannot be used: no licence is recorded, the licence has expired or it was archived');

  for (const r of i.renders)
    if (r.overflow) add('text_overflow', true, `${r.type === 'video' ? 'video' : `card ${r.index + 1}`} ${r.ratio}`, 'The text does not fit its template at this size');

  if (i.kind !== 'post' && i.kind !== 'own') {
    const cards = cardsOf(i.kind, c);
    if (!cards.length) add('not_rendered', true, 'cards', 'There is no slide or scene text to render');
    else {
      const have = new Set(i.renders.filter((r) => r.type === 'image').map((r) => `${r.index}|${r.ratio}`));
      const missing = cards.some((_, n) => c.ratios.some((r) => !have.has(`${n}|${r}`)));
      if (missing || !c.ratios.length) add('not_rendered', true, 'renders', 'This version has not been rendered');
      else if (i.kind === 'video' && !i.renders.some((r) => r.type === 'video')) add('not_rendered', true, 'video', 'The video has not been rendered');
    }
  }

  const ratio = contrast(i.kit.colours.text, i.kit.colours.background);
  if (ratio < 4.5) add('low_contrast', false, 'palette', `Text on background has a contrast of ${ratio.toFixed(1)}; 4.5 is the minimum`);

  return out.sort((a, b) => Number(b.blocking) - Number(a.blocking));
}
