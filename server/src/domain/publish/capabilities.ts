// What each platform accepts (§9.1). Text limits are the Studio design's (section 3); null means none.
// lastVerified is the date a platform's connector was checked against the platform's docs, null until then.
// Facebook (2026-12-09): the Graph version and Page endpoints; Meta's docs state no text or photo-count limit below these.
// Instagram (2026-12-09): the content publishing endpoints, JPEG only, captions of at most 2200 characters; Meta takes up
// to 20 carousel items, 10 is kept. Its feed refuses 9:16 images: 9:16 is for Reels only (fit.ts, VIDEO_ONLY).

export const platforms = ['facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'whatsapp', 'email', 'website'] as const;
export type Platform = (typeof platforms)[number];

export type Capabilities = {
  textLimit: number | null;
  ratios: string[]; // in order of preference: the first one a draft has is the shape that is posted
  maxMedia: number;
  lastVerified: string | null;
  manualFallback: true;
};

const ALL = ['1:1', '4:5', '9:16', '16:9'];
const cap = (textLimit: number | null, ratios: string[], maxMedia: number): Capabilities => ({ textLimit, ratios, maxMedia, lastVerified: null, manualFallback: true });

export const CAPABILITIES: Record<Platform, Capabilities> = {
  facebook: { ...cap(2000, ALL, 10), lastVerified: '2026-12-09' },
  instagram: { ...cap(2200, ['4:5', '1:1', '9:16'], 10), lastVerified: '2026-12-09' },
  tiktok: cap(2200, ['9:16', '4:5', '1:1'], 10),
  youtube: cap(5000, ['16:9', '9:16'], 1),
  linkedin: cap(3000, ALL, 10),
  x: cap(280, ['16:9', '1:1', '4:5', '9:16'], 10),
  threads: cap(500, ALL, 10),
  whatsapp: cap(1024, ALL, 1),
  email: cap(null, ALL, 1),
  website: cap(null, ALL, 1),
};

// Video and photo shapes, lengths and the 300 MB upload limit of an own post are in platforms/media.ts (Meta's docs are named there);
// Studio and fit.ts both read them from it.
export { MAX_PHOTOS, MAX_VIDEO_BYTES, VIDEO_LIMITS, INSTAGRAM_IMAGE_ASPECT } from '../../platforms/media.ts';

/** The most hashtags a post may carry, where the platform states one (Instagram: 30). Not part of the capabilities answer. */
export const HASHTAG_LIMITS: Partial<Record<Platform, number>> = { instagram: 30 };

export const isPlatform = (p: string): p is Platform => (platforms as readonly string[]).includes(p);
