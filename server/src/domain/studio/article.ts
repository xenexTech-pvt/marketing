// An article draft from a content brief (the SEO module's hand-off). It is a Studio draft like any other, on the website channel, with
// no plan item and no model call: the brief's title, headings and points become the copy's sentences for the owner to write out, and
// the claim check, Approve and Publish take it from there. A point is not a claim until the owner makes it one.
import { currentActor } from '../../auth/context.ts';
import { studioDrafts, studioVersions, type DraftContent } from '../../db/schema/studio.ts';
import type { Tx } from '../../db/tenant.ts';
import { cleanCut } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { getBrand } from '../brands/index.ts';
import { normLang } from './env.ts';

export type ArticleBrief = { title: string; sections: { heading: string; points: string[] }[]; factIds: string[] };

/** A new draft, kind `post`, channel `website`, version 1 made by the person who sent the brief, in the brand's first language. */
export async function createArticleDraft(tx: Tx, brandId: string, brief: ArticleBrief): Promise<string> {
  const language = normLang((await getBrand(tx, brandId)).languages[0] ?? 'en');
  const lines = [brief.title, ...brief.sections.flatMap((s) => [s.heading, ...s.points])].map((t) => cleanCut(t, 1000)).filter(Boolean);
  const content: DraftContent = {
    copies: [{ language, sentences: lines.map((text) => ({ text, claim: false, factIds: brief.factIds })), hashtags: [], cta: '' }],
    slides: [], scenes: [], template: 'headline', ratios: [], channel: 'website',
  };
  const [d] = await tx.insert(studioDrafts).values({ brandId, planItemId: null, kind: 'post' }).returning({ id: studioDrafts.id });
  await tx.insert(studioVersions).values({ brandId, draftId: d!.id, version: 1, author: currentActor(), origin: 'owner', content, leftOut: [], renders: [] });
  await audit(tx, { brandId, actor: currentActor(), action: 'studio.draft.article', objectType: 'studio_draft', objectId: d!.id, objectVersion: 1, result: 'ok' });
  return d!.id;
}
