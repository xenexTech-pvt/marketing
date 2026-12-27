// What a draft posts on a platform, and whether it fits. Pure.
import { mediaProblem } from '../../platforms/media.ts';
import type { PostOptions } from '../../platforms/options.ts';
import { lengthOn } from '../../platforms/text.ts';
import { CAPABILITIES, isPlatform } from './capabilities.ts';
import type { DraftForPublish, Render } from './reads.ts';

export type Copy = { language: string; caption: string; cta: string; hashtags: string[] };

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const copyOf = (c: Record<string, any> | null | undefined): Copy => ({
  language: str(c?.language),
  caption: (Array.isArray(c?.sentences) ? c.sentences : []).map((s: { text?: unknown }) => str(s?.text)).filter(Boolean).join(' '),
  cta: str(c?.cta),
  hashtags: (Array.isArray(c?.hashtags) ? c.hashtags : []).map((h: unknown) => str(h).replace(/^#+/, '')).filter(Boolean).map((h: string) => `#${h}`),
});

/**
 * The draft's copy per language, read defensively: Studio stores sentences, hashtags without # and a call to action.
 * With a platform, a variant written for it replaces the master copy of its language (an empty call to action keeps the master's).
 */
export function copiesOf(content: unknown, platform?: string): Copy[] {
  const c = content as { copies?: unknown; variants?: unknown } | null;
  if (!Array.isArray(c?.copies)) return [];
  const variants: Record<string, any>[] = platform && Array.isArray(c?.variants) ? c.variants.filter((v: any) => v?.channel === platform) : [];
  return c.copies.map((m: Record<string, any>) => {
    const master = copyOf(m);
    const v = variants.find((x) => str(x?.language) === master.language);
    if (!v) return master;
    const own = copyOf(v);
    return { ...own, cta: own.cta || master.cta };
  });
}

/** An own post's alt text for the file at this position, and its choices for single platforms. */
export function altOf(content: unknown, index: number): string | undefined {
  const m = (content as { media?: unknown } | null)?.media;
  return (Array.isArray(m) && str(m[index]?.alt)) || undefined;
}
export const optionsOf = (content: unknown): PostOptions | undefined => (content as { options?: PostOptions } | null)?.options;

/** The text that is posted: caption, call to action and hashtags. */
const postText = (c: Copy) => [c.caption, c.cta, c.hashtags.join(' ')].filter(Boolean).join('\n\n');

/** The longest posted text over the draft's languages, as the platform counts it. */
export const captionLength = (d: DraftForPublish, platform?: string) => Math.max(0, ...copiesOf(d.content, platform).map((c) => lengthOn(platform ?? '', postText(c))));

export const isVideo = (r: Render) => r.type === 'video' || /\.(mp4|webm|mov)$/i.test(r.key);

/** Shapes a platform takes only for a video, preferred for one: Instagram's feed refuses 9:16 images, Reels are 9:16. */
const VIDEO_ONLY: Record<string, string[]> = { instagram: ['9:16'] };

/** The renders posted on the platform: those in the first accepted shape the draft has; for a video, the video alone. */
export function mediaFor(d: DraftForPublish, platform: string): { ratio: string | null; items: Render[] } {
  if (d.kind === 'own') {
    // Posted as uploaded, in the owner's order: no shape is chosen for the platform, and a video goes alone.
    const all = [...d.renders].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const items = all.some(isVideo) ? all.filter(isVideo).slice(0, 1) : all;
    return { ratio: items[0]?.ratio ?? null, items };
  }
  const ratios = isPlatform(platform) ? CAPABILITIES[platform].ratios : [];
  const videoOnly = VIDEO_ONLY[platform] ?? [];
  const order = [...videoOnly, ...ratios.filter((r) => !videoOnly.includes(r))];
  const ratio = order.find((r) => d.renders.some((x) => x.ratio === r && (!videoOnly.includes(r) || isVideo(x)))) ?? null;
  const all = d.renders.filter((r) => r.ratio === ratio).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return { ratio, items: all.some(isVideo) ? all.filter(isVideo) : all };
}

/** Platforms that take no post without an image or a video. */
const MEDIA_ONLY = ['instagram', 'tiktok', 'youtube'];

export function fits(i: { draft: DraftForPublish; captionLength: number; platform: string }): { ok: true } | { ok: false; reason: string } {
  const { draft, platform } = i;
  if (!isPlatform(platform)) return { ok: false, reason: `Unknown platform ${platform}` };
  const cap = CAPABILITIES[platform];
  if (cap.textLimit !== null && i.captionLength > cap.textLimit)
    return { ok: false, reason: `The post is ${i.captionLength} characters; ${platform} takes at most ${cap.textLimit}` };
  if (draft.renders.length === 0 && MEDIA_ONLY.includes(platform)) return { ok: false, reason: `${platform} needs an image or a video and this post is text only; choose another channel` };
  if (draft.kind === 'own') {
    // The real size and length of each file decide, not the four named shapes: the same rule Studio checked when the post was saved.
    const problem = mediaProblem(platform, mediaFor(draft, platform).items.map((r) => ({
      kind: isVideo(r) ? 'video' : 'image', width: r.width, height: r.height, key: r.key, ...(r.seconds !== undefined ? { seconds: r.seconds } : {}),
    })));
    if (problem) return { ok: false, reason: problem };
    return draft.renders.length ? { ok: true } : { ok: false, reason: 'The post has no photo or video' };
  }
  if (draft.renders.length === 0) return draft.kind === 'post' ? { ok: true } : { ok: false, reason: 'The draft has no rendered image' };
  const m = mediaFor(draft, platform);
  if (!m.ratio) {
    const videoOnly = VIDEO_ONLY[platform] ?? [];
    const shapes = cap.ratios.filter((r) => !videoOnly.includes(r)).join(', ') + (videoOnly.length ? `; ${videoOnly.join(', ')} only for a video` : '');
    return { ok: false, reason: `No image in a shape ${platform} accepts (${shapes})` };
  }
  if (m.items.length > cap.maxMedia) return { ok: false, reason: `${m.items.length} images; ${platform} takes at most ${cap.maxMedia}` };
  return { ok: true };
}
