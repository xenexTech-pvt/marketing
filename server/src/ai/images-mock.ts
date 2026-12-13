import sharp from 'sharp';
import type { Ratio } from '../render/index.ts';
import type { GeneratedImage } from './openrouter-images.ts';

type Answer = GeneratedImage[] | Error | Promise<GeneratedImage[]>;
const answers: Answer[] = [];

/** An 8x8 PNG in a colour of its own, so each mock picture has its own checksum. */
async function picture(n: number): Promise<GeneratedImage> {
  const shade = (40 + ((n * 37) % 200)).toString(16).padStart(2, '0');
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: `#0f${shade}57` } }).png().toBuffer();
  return { bytes: new Uint8Array(bytes), mime: 'image/png', generationId: `mock-${n}` };
}
let made = 0;

/**
 * The image provider behind IMAGE_MODEL=mock (and mock-single). Each call takes the next queued answer (pictures, a
 * promise of them, to hold a call, or an Error to throw); with nothing queued it answers `count` valid PNGs. Tests only.
 */
export const mockImages = {
  queue(...r: Answer[]): void {
    answers.push(...r);
  },
  calls: [] as { prompt: string; aspectRatio: Ratio; count: number }[],
  reset(): void {
    answers.length = 0;
    mockImages.calls.length = 0;
  },
  async run(prompt: string, aspectRatio: Ratio, count: number): Promise<{ images: GeneratedImage[]; costUsd: string | null }> {
    mockImages.calls.push({ prompt, aspectRatio, count });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    const images = (await next) ?? (await Promise.all(Array.from({ length: count }, () => picture(++made))));
    return { images, costUsd: null };
  },
};
