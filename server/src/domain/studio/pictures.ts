// Pictures for a slide: an image model makes options from the slide's brief, in a priced run; the owner picks one and it
// becomes a brand asset, marked AI-generated. The templates still draw the words over it.
import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { generateImages, imageModelEntry, imagesFor, picturePrice } from '../../ai/index.ts';
import type { ApprovedFact, Money } from '../../contracts/common.ts';
import type { AssetOut } from '../../contracts/knowledge.ts';
import { studioPictures, studioRuns, studioVersions, type DraftContent, type Ratio } from '../../db/schema/studio.ts';
import { isUuid, tenantOf, withBrand, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError } from '../../http/errors.ts';
import { getObject, objectKey, putObject } from '../../storage/index.ts';
import { createAsset, getAsset } from '../knowledge/index.ts';
import { saveGeneratedImage } from '../sources/index.ts';
import { getDraftRow } from './drafts.ts';

export const PICTURE_COUNT = { default: 1, min: 1, max: 1 } as const;

/** The size to ask for: the one furthest from square, so every other size the draft renders crops from it. */
export function pictureRatio(ratios: Ratio[]): Ratio {
  for (const r of ['9:16', '16:9', '4:5'] as const) if (ratios.includes(r)) return r;
  return '1:1';
}

/** The whole prompt: the slide's brief, the brand's photo style, and rules that keep the picture a background. */
export function picturePrompt(i: { brief: string; photoStyle?: string; template: 'headline' | 'offer' }): string {
  const room = i.template === 'headline'
    ? 'Keep the lower half calm and uncluttered, as words will sit over it.'
    : 'Keep the centre calm and uncluttered, as a framed panel of words will sit over it.';
  return [
    `A photograph: ${i.brief.trim()}`,
    ...(i.photoStyle?.trim() ? [`Style: ${i.photoStyle.trim()}`] : []),
    room,
    'The picture has no text, letters, numbers, logos, signs, labels, watermarks, screens or products.',
    'No real or recognisable people; any person is seen from behind, at a distance or as hands only.',
  ].join('\n');
}

/** The brand book's approved photo style, if it has one. */
export const photoStyleOf = (facts: ApprovedFact[]) => {
  const v = facts.find((f) => f.field === 'photo_style')?.value;
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

async function currentContent(tx: Tx, draftId: string, version: number): Promise<DraftContent> {
  const [v] = await tx.select({ content: studioVersions.content }).from(studioVersions).where(and(eq(studioVersions.draftId, draftId), eq(studioVersions.version, version)));
  return v!.content;
}

/**
 * What a slide needs before anything is spent, in this order: the draft is this brand's (404); it is a static post or a
 * carousel and has the slide (409); its template is not a quote (409); the saved brief is not empty (409); a model is set (503).
 */
export async function assertPicturable(tx: Tx, brandId: string, draftId: string, slide: number) {
  const d = await getDraftRow(tx, brandId, draftId);
  if (d.kind !== 'static' && d.kind !== 'carousel') throw new ConflictError('Pictures are made for the slides of an image post or a carousel');
  const content = await currentContent(tx, draftId, d.currentVersion);
  const s = Number.isInteger(slide) && slide >= 0 ? content.slides[slide] : undefined;
  if (!s || (d.kind === 'static' && slide > 0)) throw new ConflictError(`This draft has no slide ${slide + 1}`);
  if (content.template === 'quote') throw new ConflictError("A quote's photo is the person quoted, so it can't be generated");
  const brief = s.picture?.trim();
  if (!brief) throw new ConflictError('Write a picture brief for this slide and save it first');
  return { draft: d, content, brief, template: content.template, entry: await imagesFor(brandId) };
}

const checkCount = (count: number) => {
  if (!Number.isInteger(count) || count < PICTURE_COUNT.min || count > PICTURE_COUNT.max)
    throw new ConflictError(`Ask for ${PICTURE_COUNT.min} to ${PICTURE_COUNT.max} pictures`);
};

export async function estimatePictures(brandId: string, draftId: string, slide: number, count: number): Promise<Money> {
  await withBrand(brandId, (tx) => assertPicturable(tx, brandId, draftId, slide));
  checkCount(count);
  return picturePrice(count, await imagesFor(brandId));
}

/** How many provider calls `count` pictures take with the model in use. */
export const pictureCalls = async (brandId: string, count: number) => Math.ceil(count / (await imagesFor(brandId)).maxPerCall);

/**
 * One workflow step: one provider call for up to maxPerCall of the `count` pictures still wanted (call is its index). Keeps
 * each picture sharp can read, under the brand's prefix, and adds what it kept to the run's counts.pictures. `attempt` is
 * the same when DBOS replays the step after a crash, so a replay is refused instead of paying and storing twice.
 */
export async function makePictures(
  brandId: string, runId: string, draftId: string, slide: number, count: number, photoStyle: string | undefined, call: number, attempt: string,
): Promise<{ made: number }> {
  const { brief, template, content, entry,shot } = await withBrand(brandId, async (tx) => {
    // A cancel can land before the workflow exists, where DBOS cannot stop it; no paid call once the run is not running.
    const [run] = await tx.select({ state: studioRuns.state,counts:studioRuns.counts }).from(studioRuns).where(and(eq(studioRuns.id, runId), eq(studioRuns.brandId, brandId)));
    if (run?.state !== 'running') throw new ConflictError('The run was cancelled');
    const source=await assertPicturable(tx,brandId,draftId,slide);
    if(run.counts.version && source.draft.currentVersion!==run.counts.version)throw new ConflictError('Draft changed. Plan again.');
    return {...source,shot:run.counts.shot};
  });
  const n = Math.min(entry.maxPerCall, count - call * entry.maxPerCall);
  if (n <= 0) return { made: 0 };
  const prompt = picturePrompt({ brief:shot?Object.entries(shot).map(([field,value])=>field+': '+value).join('\n'):brief, photoStyle, template: template === 'offer' ? 'offer' : 'headline' });
  const got = await generateImages({ brandId, runType: 'studio_picture', runId, prompt, aspectRatio: pictureRatio(content.ratios), count: n, attempt });
  const each = got.providerCostUsd !== null && got.images.length ? String(Number((Number(got.providerCostUsd) / got.images.length).toFixed(6))) : null;
  return withBrand(brandId, async (tx) => {
    const tenant = await tenantOf(tx);
    let made = 0;
    for (const img of got.images) {
      const meta = await sharp(img.bytes).metadata().catch(() => null);
      if (!meta?.width || !meta.height || !meta.format) continue; // not a picture: paid for, not kept
      const ext = meta.format === 'jpeg' ? 'jpg' : meta.format;
      const id = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows[0]!.id;
      const key = objectKey(tenant, brandId, 'asset', id, ext);
      const mime = `image/${meta.format}`;
      await putObject(key, img.bytes, mime);
      await tx.insert(studioPictures).values({
        id, brandId, draftId, slide, runId, brief, prompt, provider: entry.provider, model: got.model, generationId: img.generationId,
        providerCostUsd: each, objectKey: key, sha256: createHash('sha256').update(img.bytes).digest('hex'), width: meta.width, height: meta.height, mime,
      });
      made++;
    }
    await tx.update(studioRuns)
      .set({ counts: sql`jsonb_set(${studioRuns.counts}, '{pictures}', to_jsonb(coalesce((${studioRuns.counts}->>'pictures')::int, 0) + ${made}))` })
      .where(eq(studioRuns.id, runId));
    return { made };
  });
}

export type PictureView = { id: string; slide: number | null; width: number; height: number; assetId: string | null; inUse: boolean; createdAt: Date; objectKey: string };

/** The draft's picture options, newest first; inUse when the current version shows the picture's asset on a slide. */
export async function listPictures(tx: Tx, brandId: string, draftId: string): Promise<PictureView[]> {
  const d = await getDraftRow(tx, brandId, draftId);
  const shown = new Set((await currentContent(tx, draftId, d.currentVersion)).slides.flatMap((s) => (s.photoAssetId ? [s.photoAssetId] : [])));
  const rows = await tx.select({
    id: studioPictures.id, slide: studioPictures.slide, width: studioPictures.width, height: studioPictures.height,
    assetId: studioPictures.assetId, createdAt: studioPictures.createdAt, objectKey: studioPictures.objectKey,
  }).from(studioPictures).where(and(eq(studioPictures.brandId, brandId), eq(studioPictures.draftId, draftId))).orderBy(desc(studioPictures.id));
  return rows.map((r) => ({ ...r, inUse: !!r.assetId && shown.has(r.assetId) }));
}

const licenceOf = (model: string) => {
  try {
    const e = imageModelEntry(model);
    return { licence: e.licence, ...(e.commercialUse ? { commercialUse: true } : {}) };
  } catch {
    return { licence: `AI-generated with ${model}; the rights in it follow the model provider's terms` };
  }
};

/**
 * Makes a picked picture a brand asset: an upload source carrying meta.generated, and a photo asset with the model's
 * licence. Picking it again returns the same asset. A picture whose slide the draft no longer has is refused (409).
 */
export async function pictureAsset(tx: Tx, brandId: string, draftId: string, pictureId: string): Promise<AssetOut> {
  const d = await getDraftRow(tx, brandId, draftId, true);
  const [p] = isUuid(pictureId)
    ? await tx.select().from(studioPictures).where(and(eq(studioPictures.id, pictureId), eq(studioPictures.brandId, brandId), eq(studioPictures.draftId, draftId)))
    : [];
  if (!p) throw new NotFoundError('studio_picture', pictureId);
  if (p.assetId) return getAsset(tx, brandId, p.assetId);
  if (p.slide === null || !(await currentContent(tx, draftId, d.currentVersion)).slides[p.slide]) throw new ConflictError('The slide this picture was made for no longer exists');
  const ext = p.objectKey.slice(p.objectKey.lastIndexOf('.') + 1);
  const n = (await tx.select({ id: studioPictures.id }).from(studioPictures).where(and(eq(studioPictures.brandId, brandId), sql`${studioPictures.assetId} is not null`))).length + 1;
  const source = await saveGeneratedImage(tx, brandId, {
    bytes: await getObject(p.objectKey), mime: p.mime, ext, filename: `AI picture ${n}.${ext}`, capturedAt: p.createdAt,
    generated: { provider: p.provider, model: p.model, generationId: p.generationId, pictureId: p.id, runId: p.runId },
  });
  const asset = await createAsset(tx, brandId, { sourceId: source.id, kind: 'photo', variant: 'generated', rights: licenceOf(p.model) });
  await tx.update(studioPictures).set({ assetId: asset.id }).where(eq(studioPictures.id, p.id));
  return asset;
}
