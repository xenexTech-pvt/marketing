import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { Slide } from '../index.ts';

export type Layer = { input: Buffer; left: number; top: number };
export type Ctx = {
  slide: Slide;
  W: number;
  H: number;
  /** the short side: every size in a layout is a fraction of it */
  s: number;
  m: number;
  land: boolean;
  /** y where content may start (below the logo box when there is one) */
  top: number;
  c: { bg: string; text: string; primary: string; accent: string };
};
export type Result = { layers: Layer[]; overflow: boolean };
export type Item = { input: Buffer; w: number; h: number; gap?: number };

const FONT_DIR = fileURLToPath(new URL('../../../assets/fonts/', import.meta.url));
// On macOS Pango defaults to CoreText, which ignores the fonts registered below and draws a system face; fontconfig is what Linux uses.
process.env.PANGOCAIRO_BACKEND ??= 'fc';
let fontsReady: Promise<unknown> | undefined;
/** Registers the bundled files with fontconfig (once per process) so Pango finds them by family and falls back to Devanagari. */
export function loadFonts(): Promise<unknown> {
  fontsReady ??= Promise.all(
    ['NotoSans-Regular', 'NotoSans-Bold', 'NotoSansDevanagari-Regular', 'NotoSansDevanagari-Bold'].map((f) =>
      sharp({ text: { text: 'a', fontfile: `${FONT_DIR}${f}.ttf` } }).png().toBuffer(),
    ),
  );
  return fontsReady;
}

export function hex(c: string): string {
  const h = c.trim().replace('#', '');
  const f = h.length === 3 ? [...h].map((x) => x + x).join('') : h.slice(0, 6);
  return /^[0-9a-f]{6}$/i.test(f) ? `#${f.toLowerCase()}` : '#000000';
}
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
const lum = (c: string) => {
  const [r, g, b] = rgb(c).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [Math.max(lum(a), lum(b)), Math.min(lum(a), lum(b))];
  return (hi + 0.05) / (lo + 0.05);
};
/** Whether most of a logo's ink is too close to `bg` to see, as a white wordmark made for dark backgrounds is on a white card. */
export async function fadesInto(png: Buffer, bg: string): Promise<boolean> {
  const data = await sharp(png).ensureAlpha().raw().toBuffer();
  let [ink, faint, clear] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) {
      clear++;
      continue;
    }
    ink++;
    if (contrast(`#${[...data.subarray(i, i + 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`, bg) < 1.5) faint++;
  }
  return clear > 0 && faint > ink / 2; // an opaque logo brings its own background
}
/** The most readable of the candidates on a fill. */
export const readableOn = (fill: string, ...cands: string[]) =>
  [...cands, '#ffffff', '#000000'].reduce((best, c) => (contrast(c, fill) > contrast(best, fill) ? c : best));

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A currency before an amount ("Rs. 1,499", "रु १,४९९"): the space after it must not break the line. */
const PRICE = /(?<=^|\s)(Rs\.?|NPR|रु\.?|रू\.?) (?=[\d०-९])/giu;

type TextOpts = { size: number; min: number; width: number; maxH: number; color: string; bold?: boolean; leading?: number; cap?: number };

async function draw(str: string, size: number, o: TextOpts, wrap: 'word' | 'word-char' = 'word-char') {
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${o.color}">${esc(str.replace(/\s—\s/g, '\u00A0— ').replace(PRICE, '$1\u00A0').replace(/ (\S+)$/, '\u00A0$1'))}</span>`,
      font: `Noto Sans${o.bold ? ' Bold' : ''} ${size}`,
      ...(o.width ? { width: Math.round(o.width) } : {}),
      dpi: 72,
      rgba: true,
      wrap,
      spacing: Math.round(size * (o.leading ?? 0)),
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { input: data, w: info.width, h: info.height };
}

/**
 * Wraps and shrinks step by step down to `min`; if it still does not fit, keeps the whole lines that do and flags overflow.
 * `cap` is how tall the text may grow before it shrinks; at `min` only the real space, `maxH`, decides overflow.
 */
export async function fitText(str: string, o: TextOpts): Promise<Item & { overflow: boolean }> {
  await loadFonts();
  // A word wider than the box would be broken mid-word, which counts as not fitting. Wrapping at word boundaries only
  // shows it: such a word sticks out past the width, while a web address still breaks at its slashes.
  const fits = async (size: number, t: Item, maxH = Math.min(o.maxH, o.cap ?? Infinity)) =>
    t.h <= maxH && (await draw(str, size, o, 'word')).w <= o.width;
  let size = Math.round(o.size);
  let t = await draw(str, size, o);
  while (!(await fits(size, t)) && size > Math.round(o.min)) {
    size = Math.max(Math.round(o.min), Math.floor(size * 0.9));
    t = await draw(str, size, o);
  }
  if (await fits(size, t, o.maxH)) return { ...t, overflow: false };
  if (t.h <= o.maxH) return { ...t, overflow: true }; // a word is broken, but every line is there
  // Cut below the last whole line that fits: the height of the most words that fit. A drawing is only as tall as its
  // ink, and a line with Devanagari is taller than one without, so no single line height finds the breaks.
  const words = str.split(/\s+/);
  let [fit, lo, hi] = [0, 1, words.length - 1];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const h = (await draw(words.slice(0, mid).join(' '), size, o)).h;
    if (h <= o.maxH) [fit, lo] = [h, mid + 1];
    else hi = mid - 1;
  }
  const cropH = fit || Math.max(1, Math.floor(o.maxH)); // maxH is a fraction of the card; sharp crops whole pixels only
  return { input: await sharp(t.input).extract({ left: 0, top: 0, width: t.w, height: cropH }).png().toBuffer(), w: t.w, h: cropH, overflow: true };
}

const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);

export const rect = (w: number, h: number, fill: string, op = 1, r = 0) =>
  svg(w, h, `<rect width="${w}" height="${h}" rx="${r}" fill="${fill}" fill-opacity="${op}"/>`);
/** The slide's badge: its text on a pill of the accent colour, at most `width` wide. */
export async function badgePill(c: Ctx, width: number): Promise<(Item & { overflow: boolean }) | undefined> {
  if (!c.slide.badge) return undefined;
  const { s, c: col } = c;
  const padX = s * 0.04;
  const t = await fitText(c.slide.badge, { size: s * 0.075, min: s * 0.04, width: width - 2 * padX, maxH: s * 0.2, bold: true, color: readableOn(col.accent, col.bg, col.text) });
  const [w, h] = [Math.round(t.w + 2 * padX), Math.round(t.h + s * 0.03)];
  // fully round ends only up to one line's height: the ends of a taller pill would cut into its first and last lines
  const input = await sharp(rect(w, h, col.accent, 1, Math.min(h / 2, s * 0.05)))
    .composite([{ input: t.input, left: Math.round(padX), top: Math.round((h - t.h) / 2) }])
    .png()
    .toBuffer();
  return { input, w, h, overflow: t.overflow };
}

const disc = (d: number, fill: string, op: number) =>
  svg(d, d, `<circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}" fill="${fill}" fill-opacity="${op}"/>`);

/** The photo cropped to cover w×h, with rounded corners (r = h/2 and w = h gives a circle). */
export async function photoFrame(photo: Uint8Array, w: number, h: number, r: number): Promise<Buffer> {
  w = Math.round(w);
  h = Math.round(h);
  return sharp(photo)
    .rotate()
    .resize(w, h, { fit: 'cover' })
    .ensureAlpha()
    .composite([{ input: rect(w, h, '#000', 1, r), blend: 'dest-in' }])
    .png()
    .toBuffer();
}

/**
 * A full-bleed photo with the background colour fading in over the text side, so the text keeps its contrast.
 * Upright cards fade from the bottom, fully by `textTop` (a long headline reaches higher than a short one).
 */
export async function bleed(c: Ctx, textTop: number): Promise<Layer[]> {
  const { W, H, land } = c;
  const [x2, y2] = land ? [1, 0] : [0, 1];
  const b = land ? 0.62 : Math.min(0.55, (textTop - c.m / 2) / H);
  const a = land ? 0.2 : Math.max(0, b - 0.35);
  const fade = svg(W, H, `<defs><linearGradient id="g" x1="0" y1="0" x2="${x2}" y2="${y2}">
    <stop offset="${a}" stop-color="${c.c.bg}" stop-opacity="${land ? 0.96 : 0}"/>
    <stop offset="${b}" stop-color="${c.c.bg}" stop-opacity="${land ? 0.78 : 0.92}"/>
    <stop offset="1" stop-color="${c.c.bg}" stop-opacity="${land ? 0 : 0.97}"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/>`);
  const photo = await sharp(c.slide.photo!).rotate().resize(W, H, { fit: 'cover' }).png().toBuffer();
  return [
    { input: photo, left: 0, top: 0 },
    { input: fade, left: 0, top: 0 },
  ];
}

/** Soft brand shapes for layouts without a photo. */
export function decor(c: Ctx): Layer[] {
  const d = Math.round(c.s * 0.9);
  const sm = Math.round(c.s * 0.34);
  return [
    { input: disc(d, c.c.primary, 0.1), left: Math.round(c.W - d * 0.55), top: Math.round(c.H - d * 0.55) },
    { input: disc(sm, c.c.accent, 0.16), left: Math.round(c.W - sm * 0.62), top: Math.round(c.top - sm * 0.1) },
  ];
}

/** Stacks items top to bottom at x, centred (or bottom-anchored) in [y0, y1]. */
export function stack(items: Item[], x: number, y0: number, y1: number, anchor: 'center' | 'bottom' | 'top' = 'center'): Layer[] {
  const total = items.reduce((t, i, n) => t + i.h + (n ? (i.gap ?? 0) : 0), 0);
  let y = anchor === 'bottom' ? y1 - total : anchor === 'top' ? y0 : y0 + (y1 - y0 - total) / 2;
  y = Math.max(y0, y);
  return items.map((i, n) => {
    if (n) y += i.gap ?? 0;
    const l = { input: i.input, left: Math.round(x), top: Math.round(y) };
    y += i.h;
    return l;
  });
}
