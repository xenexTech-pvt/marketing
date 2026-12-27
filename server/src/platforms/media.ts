// What Facebook and Instagram take as media, as pure functions on a medium's own numbers. Studio checks an own post
// against it when the post is saved, and Publish's fit.ts checks it again when the post is scheduled: one rule, no
// import between the two modules. A platform not listed here has no limit recorded and takes the media as they are.

export type Medium = { kind: 'image' | 'video'; width: number; height: number; /** A video's length in seconds. */ seconds?: number; /** The stored file, for a platform that takes only some formats. */ key?: string };

/** The largest upload Prachaar takes for a video (the owner's rule, below what Meta takes). */
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024;

/**
 * Aspect ratio (width / height) of a photo Instagram's feed takes: 4:5 to 1.91:1 (Instagram Platform, Content
 * Publishing: "Photos"; the feed crops anything outside). Facebook records no limit.
 */
export const INSTAGRAM_IMAGE_ASPECT = { min: 0.8, max: 1.91 } as const;

/**
 * Video limits per platform. Instagram Reels (Instagram Platform, Content Publishing: "Reels"): 3 seconds to 15 minutes,
 * H.264 with AAC, a ratio from 9:16 up to 1.91:1, at most 300 MB. Facebook Page videos (Graph API, Page videos): from
 * 1 second to 240 minutes, at most 10 GB, so Prachaar's own 300 MB limit is the tighter one.
 * shortcut: not yet checked against a real account; `lastVerified` in capabilities.ts stays as it is until the first real video post.
 */
export const VIDEO_LIMITS = {
  facebook: { minSeconds: 1, maxSeconds: 240 * 60, minAspect: 0.01, maxAspect: 100 },
  instagram: { minSeconds: 3, maxSeconds: 15 * 60, minAspect: 0.5, maxAspect: 1.91 },
  // Read in each platform's own documentation on 2026-12-27; none checked against a real account yet. YouTube's is for a channel that has not confirmed a phone number.
  tiktok: { minSeconds: 3, maxSeconds: 10 * 60, minAspect: 0.4, maxAspect: 2.4 },
  youtube: { minSeconds: 1, maxSeconds: 15 * 60, minAspect: 0.1, maxAspect: 10 },
  linkedin: { minSeconds: 3, maxSeconds: 30 * 60, minAspect: 0.4, maxAspect: 2.4 },
  x: { minSeconds: 0.5, maxSeconds: 20 * 60, minAspect: 1 / 3, maxAspect: 3 },
  threads: { minSeconds: 0.1, maxSeconds: 5 * 60, minAspect: 0.01, maxAspect: 10 },
} as const;
const LIMITED = Object.keys(VIDEO_LIMITS) as (keyof typeof VIDEO_LIMITS)[];

/** Most photos in one post: Facebook and Instagram take more, ten is the owner's limit (Instagram carousels hold 20). */
export const MAX_PHOTOS = 10;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const asp = (m: Medium) => m.width / m.height;

/** Why these media cannot go to the platform as they are, or null. Counts and shapes only; caption length is judged elsewhere. */
export function mediaProblem(platform: string, media: Medium[]): string | null {
  const videos = media.filter((m) => m.kind === 'video');
  if (videos.length && media.length > 1) return 'A post takes one video on its own, or photos, not both';
  if (media.length > MAX_PHOTOS) return `${media.length} photos; a post takes at most ${MAX_PHOTOS}`;
  if (platform === 'instagram' && !media.length) return 'Instagram needs a photo or a video and this post has none; choose another channel';
  if (platform === 'youtube' && !videos.length) return 'YouTube takes a video, not photos; choose another channel';
  if (platform === 'tiktok' && !media.length) return 'TikTok needs a photo or a video; choose another channel';
  if (platform === 'linkedin' && videos.some((v) => /\.mov$/i.test(v.key ?? ''))) return 'LinkedIn takes MP4 videos, and this one is a MOV; save it as MP4, or choose another channel';
  const limited = LIMITED.find((p) => p === platform);
  if (!limited) return null;
  for (const [i, m] of media.entries()) {
    const n = media.length > 1 ? ` ${i + 1}` : '';
    if (m.kind === 'image' && platform === 'instagram') {
      const a = asp(m);
      if (a < INSTAGRAM_IMAGE_ASPECT.min - 0.005 || a > INSTAGRAM_IMAGE_ASPECT.max + 0.005)
        return `Photo${n} is ${m.width}x${m.height}; Instagram's feed takes shapes from 4:5 (portrait) to 1.91:1 (wide)`;
    }
    if (m.kind === 'video') {
      const l = VIDEO_LIMITS[limited];
      const a = asp(m);
      if (m.seconds !== undefined && m.seconds < l.minSeconds) return `The video is ${m.seconds.toFixed(1)} seconds; ${platform} takes at least ${l.minSeconds}`;
      if (m.seconds !== undefined && m.seconds > l.maxSeconds) return `The video is ${mmss(m.seconds)}; ${platform} takes at most ${mmss(l.maxSeconds)}`;
      if (a < l.minAspect - 0.005 || a > l.maxAspect + 0.005) return `The video is ${m.width}x${m.height}; ${platform === 'instagram' ? 'instagram takes shapes from 9:16 to 1.91:1' : `${platform} does not take a shape this ${a < 1 ? 'tall' : 'wide'}`}`;
    }
  }
  return null;
}

/** The nearest of the four named shapes, as a label for a file that is posted as it is (the real size decides what fits). */
export function nearestRatio(width: number, height: number): '1:1' | '4:5' | '9:16' | '16:9' {
  const shapes = [['1:1', 1], ['4:5', 0.8], ['9:16', 9 / 16], ['16:9', 16 / 9]] as const;
  const a = width / height;
  return shapes.reduce((best, s) => (Math.abs(Math.log(a / s[1])) < Math.abs(Math.log(a / best[1])) ? s : best))[0];
}
