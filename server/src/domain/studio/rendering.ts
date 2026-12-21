import { currentActor } from '../../auth/context.ts';
// The render step: the current version's cards at the draft's ratios, and the video for a video draft.
import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { studioDrafts, studioVersions, type RenderRecord } from '../../db/schema/studio.ts';
import { tenantOf, withBrand } from '../../db/tenant.ts';
import { putObject, objectKey } from '../../storage/index.ts';
import { audit } from '../audit/index.ts';
import { cardsOf } from './checks.ts';
import { getDraftRow, invalidateReady } from './drafts.ts';
import { assetBytes, loadEnv, loadLogo } from './env.ts';
import { renderSlide, renderVideo, RenderUnavailable, SIZES, type BrandKit, type Ratio, type Renderer, type Slide } from '../../render/index.ts';

/** Renderers handed to startRender, by run id; the workflow step takes its own. In-process only. */
export const pendingRenderers = new Map<string, Renderer>();

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const VIDEO_UNAVAILABLE = 'The video could not be made because the video engine (ffmpeg) is not available on this server; the images were kept.';
const CLOSING_SECONDS = 2;

/** The scene cards, then a closing card with the logo and the call to action (when there is one), held CLOSING_SECONDS. */
export async function renderDraftVideo(
  renderer: Renderer,
  i: { frames: Uint8Array[]; secondsEach: number[]; cta: string | undefined; kit: BrandKit; ratio: Ratio },
): Promise<{ mp4: Uint8Array; seconds: number; overflow: boolean }> {
  const cta = i.cta?.trim();
  const close = cta ? await renderer.renderSlide({ template: 'headline', headline: cta }, i.kit, i.ratio) : undefined;
  const v = await renderer.renderVideo({
    frames: close ? [...i.frames, close.png] : i.frames,
    secondsEach: close ? [...i.secondsEach, CLOSING_SECONDS] : i.secondsEach,
  });
  return { ...v, overflow: !!close?.overflow };
}

export async function renderDraft(brandId: string, runId: string, draftId: string, author=currentActor()): Promise<{ rendered: number; note?: string }> {
  const plan = await withBrand(brandId, async (tx) => {
    const d = await getDraftRow(tx, brandId, draftId);
    const [v] = await tx.select().from(studioVersions).where(and(eq(studioVersions.draftId, d.id), eq(studioVersions.version, d.currentVersion)));
    const env = await loadEnv(tx, brandId);
    const cards = cardsOf(d.kind, v!.content);
    const logo = cards.length ? await loadLogo(tx, brandId, env) : undefined;
    const slides: Slide[] = [];
    for (const [n, c] of cards.entries()) {
      const photoAssetId = d.kind === 'video' ? undefined : v!.content.slides[n]?.photoAssetId;
      const photo = photoAssetId ? await assetBytes(tx, brandId, env, photoAssetId) : undefined; // an asset without rights is left off, and the draft is blocked by no_rights
      slides.push({ template: v!.content.template, headline: c.headline, ...(c.subline ? { subline: c.subline } : {}), ...(c.badge ? { badge: c.badge } : {}), ...(photo ? { photo } : {}) });
    }
    return {
      d, version: v!.version, kind: d.kind, ratios: v!.content.ratios, seconds: v!.content.scenes.map((s) => s.seconds), slides,
      cta: v!.content.copies[0]?.cta, // the video closes on the call to action in the draft's first language
      kit: { ...env.kit, ...(logo ? { logo: logo.bytes } : {}) }, used: logo ? { logoAssetId: logo.assetId } : {}, tenantId: await tenantOf(tx),
    };
  });
  if (!plan.slides.length) return { rendered: 0 };

  const renderer: Renderer = pendingRenderers.get(runId) ?? { renderSlide, renderVideo };
  pendingRenderers.delete(runId);
  const records: RenderRecord[] = [];
  const first: Uint8Array[] = [];
  const store = async (body: Uint8Array, ext: string, type: string) => {
    const key = objectKey(plan.tenantId, brandId, 'asset', randomUUID(), ext);
    await putObject(key, body, type);
    return { key, sha256: sha256(body), ...plan.used };
  };
  for (const ratio of plan.ratios)
    for (const [index, slide] of plan.slides.entries()) {
      const r = await renderer.renderSlide(slide, plan.kit, ratio);
      records.push({ ratio, width: r.width, height: r.height, overflow: r.overflow, index, type: 'image', ...(await store(r.png, 'png', 'image/png')) });
      if (ratio === plan.ratios[0]) first.push(r.png);
    }
  let note: string | undefined;
  if (plan.kind === 'video') {
    try {
      const ratio = plan.ratios[0]!;
      const v = await renderDraftVideo(renderer, { frames: first, secondsEach: plan.seconds, cta: plan.cta, kit: plan.kit, ratio });
      records.push({ ratio, ...SIZES[ratio], overflow: v.overflow, index: 0, type: 'video', ...(await store(v.mp4, 'mp4', 'video/mp4')) });
    } catch (e) {
      if (!(e instanceof RenderUnavailable)) throw e;
      note = VIDEO_UNAVAILABLE;
    }
  }
  await withBrand(brandId, async (tx) => {
    const d = await getDraftRow(tx, brandId, draftId, true);
    const at = and(eq(studioVersions.draftId, d.id), eq(studioVersions.version, plan.version));
    if (d.readyVersion === plan.version) {
      // A ready version keeps the files it was marked ready with; new files are a change after ready, so a new version.
      const [v] = await tx.select().from(studioVersions).where(at);
      await tx.insert(studioVersions).values({ author, brandId, draftId: d.id, version: d.currentVersion + 1, origin: 'owner', content: v!.content, leftOut: v!.leftOut, renders: records });
      await tx.update(studioDrafts).set({ currentVersion: d.currentVersion + 1 }).where(eq(studioDrafts.id, d.id));
      await invalidateReady(tx, brandId, d, 'draft re-rendered');
    } else await tx.update(studioVersions).set({ renders: records }).where(at);
    await audit(tx, { brandId, actor: 'system', action: 'studio.draft.render', objectType: 'studio_draft', objectId: d.id, objectVersion: plan.version, result: 'ok', reason: `${records.length} files` });
  });
  return { rendered: records.length, ...(note ? { note } : {}) };
}
