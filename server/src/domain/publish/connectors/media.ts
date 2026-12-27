// The media of a post as a platform takes it: a photo in a format and size it accepts, a video read from storage piece by piece.
import sharp from 'sharp';
import { logger } from '../../../log.ts';
import { getObject, getObjectRange, objectSize } from '../../../storage/index.ts';
import { ConnectorError } from './types.ts';

/** A storage or conversion failure before anything was posted: logged with its cause, then server. */
const failed = (e: unknown, why: string): ConnectorError => {
  logger.warn({ cause: e instanceof Error ? e.message : String(e) }, `publish: ${why}`);
  return new ConnectorError('server', why);
};

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime' };
export const mimeOf = (key: string): string => MIME[key.slice(key.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

/** The stored photo as it is when the platform takes its format and size, else as a JPEG that fits. */
export async function photo(key: string, o: { formats: string[]; maxBytes: number; maxSide?: number; /** The most the shorter side may be. */ maxShort?: number }): Promise<{ bytes: Uint8Array; mime: string; /** False when it is the stored file itself. */ made: boolean }> {
  try {
    const original = await getObject(key);
    const mime = mimeOf(key);
    const { width = 0, height = 0 } = o.maxSide || o.maxShort ? await sharp(original).metadata() : {};
    // How much it must shrink for its shorter side to fit; resizing by the longer one then keeps both.
    const short = o.maxShort && Math.min(width, height) > o.maxShort ? Math.round((Math.max(width, height) * o.maxShort) / Math.min(width, height)) : Infinity;
    const most = Math.min(o.maxSide ?? Infinity, short);
    if (o.formats.includes(mime) && original.byteLength <= o.maxBytes && Math.max(width, height) <= most) return { bytes: original, mime, made: false };
    for (const [quality, side] of [[90, 4096], [80, 2048], [70, 1440]] as const) {
      const bytes = await sharp(original).rotate().flatten({ background: '#ffffff' }).resize({ width: Math.min(side, most), height: Math.min(side, most), fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer();
      if (bytes.byteLength <= o.maxBytes) return { bytes, mime: 'image/jpeg', made: true };
    }
  } catch (e) {
    throw failed(e, 'Could not prepare the photo');
  }
  throw new ConnectorError('unsupported', 'The photo is too large for this platform');
}

export async function sizeOf(key: string): Promise<number> {
  const n = await objectSize(key).catch((e) => { throw failed(e, 'Could not read the video'); });
  if (!n) throw new ConnectorError('server', 'Could not read the video');
  return n;
}

/** One piece of a stored video. A failure to read it is ours, before the platform saw it: server, never an unknown outcome. */
export const piece = (key: string, from: number, to: number): Promise<Uint8Array> =>
  getObjectRange(key, from, to).catch((e) => { throw failed(e, 'Could not read the video'); });

/** A video's pieces in order, each read from storage only when it is asked for. The last one is what is left. */
export async function* pieces(key: string, total: number, size: number): AsyncGenerator<{ index: number; from: number; to: number; bytes: Uint8Array }> {
  for (let from = 0, index = 0; from < total; from += size, index++) {
    const to = Math.min(from + size, total) - 1;
    yield { index, from, to, bytes: await piece(key, from, to) };
  }
}
