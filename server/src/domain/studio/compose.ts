import type { ApprovedFact } from '../../contracts/common.ts';
import type { DraftKind } from '../../db/schema/studio.ts';
import { foldText } from '../../text/normalise.ts';

export type Sentence = { text: string; claim: boolean; factIds?: string[] };
type Backed = { claim?: boolean; factIds?: string[] };

const KINDS: Record<string, DraftKind> = { carousel: 'carousel', short_video: 'video', long_video: 'video', gif: 'video', live: 'video', image: 'static', infographic: 'static', story: 'static' };
/** The design's table: every format not listed is a post. */
export const kindFor = (format: string | null): DraftKind => (format && KINDS[format]) || 'post';

/**
 * Keeps each item's fact IDs that are in `facts`; a claim left with none is moved to leftOut, as `describe` names it. Pure.
 * A non-claim keeps whatever known IDs it has and is never dropped.
 */
function keepBacked<T extends Backed>(items: T[], facts: ApprovedFact[], describe: (x: T, n: number) => { text: string; where?: string }) {
  const known = new Set(facts.map((f) => f.id));
  const kept: (T & { factIds: string[] })[] = [];
  const leftOut: { text: string; where?: string; reason: string }[] = [];
  items.forEach((x, n) => {
    const factIds = [...new Set((x.factIds ?? []).filter((id) => known.has(id)))];
    if (!x.claim || factIds.length) kept.push({ ...x, factIds });
    else leftOut.push({ ...describe(x, n), reason: x.factIds?.length ? 'the fact it cites is not one of the approved facts' : 'no approved fact' });
  });
  return { kept, leftOut };
}

export function composeCopy(i: { sentences: Sentence[]; facts: ApprovedFact[] }) {
  const { kept: sentences, leftOut } = keepBacked(i.sentences, i.facts, (s) => ({ text: s.text }));
  return { sentences, caption: sentences.map((s) => s.text).join(' '), leftOut };
}

/** Slides under the caption's rule, judged on all their text; a left-out slide is listed with where it was. */
export const composeSlides = <T extends Backed & { headline: string; subline?: string; badge?: string }>(slides: T[], facts: ApprovedFact[]) =>
  keepBacked(slides, facts, (s, n) => ({ text: [s.headline, s.subline, s.badge].filter(Boolean).join(' '), where: `slide ${n + 1}` }));
export const composeScenes = <T extends Backed & { onScreenText: string; voiceover?: string }>(scenes: T[], facts: ApprovedFact[]) =>
  keepBacked(scenes, facts, (s, n) => ({ text: [s.onScreenText, s.voiceover].filter(Boolean).join(' '), where: `scene ${n + 1}` }));

// Latin text (a URL, an email, a name) sits inside copy of other scripts, so only Latin-script text with no other letters counts as Latin.
function writtenIn(text: string, language: string): boolean {
  try {
    const script = new Intl.Locale(language).maximize().script;
    if (script === 'Latn') return /\p{sc=Latn}/u.test(text) && !/(?!\p{sc=Latn})\p{L}/u.test(text);
    return !!script && new RegExp(`\\p{sc=${script}}`, 'u').test(text);
  } catch {
    return false; // a language tag Intl refuses, or a script Unicode names differently ("Hans")
  }
}

/** The plan item's CTA for the copy in `language`. A plan item records no language, so its CTA fills only the one brand language written in its script. */
export function planCta(cta: string, language: string, languages: string[]): string {
  const own = languages.filter((l) => writtenIn(cta, l));
  return own.length === 1 && own[0] === language ? cta : '';
}

// The comparison form, without the closing punctuation (".", "!", "।") a CTA field often leaves off.
const said = (s: string) => foldText(s).replace(/[\p{P}\s]+$/u, '');
/** Whether two non-empty texts say the same words. */
export const saysSame = (a: string, b: string) => !!said(a) && said(a) === said(b);

/** The sentences without a closing one that is the call to action: Publish posts the CTA right after the caption. */
export function withoutClosingCta<T extends { text: string }>(sentences: T[], cta: string): T[] {
  const last = sentences.at(-1);
  return last && saysSame(last.text, cta) ? sentences.slice(0, -1) : sentences;
}
