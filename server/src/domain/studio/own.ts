// Your own post: photos or one video made outside Prachaar, posted as uploaded. No plan item and no model call; the media are
// library assets, and what is posted is the stored file itself (Publish adds only the JPEG Instagram needs).
import {currentActor} from '../../auth/context.ts';
import sharp from 'sharp';
import type { ApprovedFact } from '../../contracts/common.ts';
import { studioDrafts, studioVersions, type DraftContent, type LeftOut, type RenderRecord, type StoredMedia } from '../../db/schema/studio.ts';
import type { Tx } from '../../db/tenant.ts';
import { ValidationError, NotFoundError } from '../../http/errors.ts';
import { mediaProblem, nearestRatio, type Medium } from '../../platforms/media.ts';
import { getObject } from '../../storage/index.ts';
import { audit } from '../audit/index.ts';
import { getSource } from '../sources/index.ts';
import { composeCopy } from './compose.ts';
import { loadEnv, normLang, type Env } from './env.ts';

export type OwnCopy = { language: string; caption: string; hashtags: string[]; cta: string; factIds?: string[] };
export type OwnInput = { media: StoredMedia[]; channels: string[]; copies: OwnCopy[]; options?: DraftContent['options'] };

/** Sentence text holds at most 1000 characters: a longer caption is cut at a single space (the join puts it back), else hard. */
export function captionParts(caption: string): string[] {
  const text = caption.trim();
  if (!text) return [];
  const parts: string[] = [];
  let rest = text;
  while ([...rest].length > 1000) {
    const head = [...rest].slice(0, 1000).join('');
    const at = head.lastIndexOf(' ');
    const cut = at > 0 && rest[at - 1] !== ' ' && rest[at + 1] !== ' ' ? at : head.length;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^ /, '');
  }
  parts.push(rest);
  return parts;
}

/** The video and photo files an own post may use; anything else (SVG, a font, HEIC) cannot go to Meta as it is. */
const PHOTO = ['image/png', 'image/jpeg', 'image/webp'];
const VIDEO = ['video/mp4', 'video/quicktime'];

/** The renders of an own post: each chosen asset's stored file, as uploaded, in the owner's order. */
export async function ownRenders(tx: Tx, brandId: string, env: Env, media: StoredMedia[]): Promise<RenderRecord[]> {
  if (!media.length) throw new ValidationError('Choose 1 to 10 photos or one video');
  if (new Set(media.map((m) => m.assetId)).size !== media.length) throw new ValidationError('A photo is listed twice');
  const out: RenderRecord[] = [];
  for (const [index, m] of media.entries()) {
    if (!env.assetIds.has(m.assetId)) throw new NotFoundError('asset', m.assetId);
    const a = env.usable.get(m.assetId);
    if (!a) throw new ValidationError(`Media ${index + 1} cannot be used: no licence is recorded, consent is missing, the licence has expired or it was archived`);
    const source = await getSource(tx, brandId, a.sourceId);
    const video = VIDEO.includes(source.mime);
    if (!video && !PHOTO.includes(source.mime)) throw new ValidationError(`Media ${index + 1} is ${source.mime}; an own post takes PNG, JPEG or WebP photos and MP4 or MOV videos`);
    const info = (video ? source.meta.video : source.meta.image) as { width?: number; height?: number; seconds?: number } | undefined;
    let { width, height } = info ?? {};
    if (!width || !height) {
      const m2 = await sharp(await getObject(source.objectKey)).metadata(); // an upload from before sizes were recorded
      ({ width, height } = m2);
    }
    if (!width || !height) throw new ValidationError(`Media ${index + 1} has no readable size`);
    out.push({
      ratio: nearestRatio(width, height), key: source.objectKey, sha256: source.checksum, width, height, overflow: false, index,
      type: video ? 'video' : 'image', ...(video && info?.seconds ? { seconds: info.seconds } : {}),
    });
  }
  const problem = mediaProblem('', out.map(mediumOf));
  if (problem) throw new ValidationError(problem);
  return out;
}

export const mediumOf = (r: RenderRecord): Medium => ({ kind: r.type, width: r.width, height: r.height, ...(r.seconds !== undefined ? { seconds: r.seconds } : {}) });

/** The copy as Studio stores it: the caption in sentences (none a claim; the checks still read every number and word), cited facts kept only if approved. */
function storedCopies(copies: OwnCopy[], languages: string[], facts: ApprovedFact[]): { copies: DraftContent['copies']; leftOut: LeftOut[] } {
  const langs = copies.map((c) => normLang(c.language));
  for (const l of langs) if (!languages.includes(l)) throw new ValidationError(`${l} is not one of the brand languages (${languages.join(', ')})`);
  if (new Set(langs).size !== langs.length) throw new ValidationError('A language is listed twice');
  const out: DraftContent['copies'] = [];
  const leftOut: LeftOut[] = [];
  copies.forEach((c, n) => {
    const r = composeCopy({ facts, sentences: captionParts(c.caption).map((text) => ({ text, claim: false, factIds: c.factIds ?? [] })) });
    leftOut.push(...r.leftOut.map((x) => ({ ...x, language: langs[n]! })));
    out.push({ language: langs[n]!, sentences: r.sentences, hashtags: [...new Set(c.hashtags.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean))], cta: c.cta.trim() });
  });
  return { copies: out, leftOut };
}

/** The content, renders and left-out list of an own post from the owner's input. Refuses what cannot be posted at all (no media, a medium that is not usable). */
export async function buildOwn(tx: Tx, brandId: string, env: Env, i: OwnInput, facts: ApprovedFact[]) {
  if (!i.channels.length) throw new ValidationError('Choose at least one channel');
  const renders = await ownRenders(tx, brandId, env, i.media);
  const { copies, leftOut } = storedCopies(i.copies, env.languages, facts);
  const channels = [...new Set(i.channels)];
  const content: DraftContent = {
    copies, slides: [], scenes: [], template: 'headline', ratios: [], channel: channels[0]!, channels,
    media: i.media.map((m) => ({ assetId: m.assetId, ...(m.alt?.trim() ? { alt: m.alt.trim() } : {}) })), ...(i.options ? { options: i.options } : {}),
  };
  return { content, renders, leftOut };
}

/** A new own post: draft kind `own` with no plan item, version 1 made by the owner. */
export async function createOwn(tx: Tx, brandId: string, i: OwnInput, facts: ApprovedFact[]): Promise<string> {
  const env = await loadEnv(tx, brandId);
  const { content, renders, leftOut } = await buildOwn(tx, brandId, env, i, facts);
  const [d] = await tx.insert(studioDrafts).values({ brandId, planItemId: null, kind: 'own' }).returning({ id: studioDrafts.id });
  await tx.insert(studioVersions).values({ brandId, draftId: d!.id, version: 1, author:currentActor(), origin: 'owner', content, leftOut, renders });
  await audit(tx, { brandId, actor:currentActor(), action: 'studio.draft.own', objectType: 'studio_draft', objectId: d!.id, objectVersion: 1, result: 'ok' });
  return d!.id;
}
