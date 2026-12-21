import {currentActor} from '../../auth/context.ts';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { and, asc, eq, sql } from 'drizzle-orm';
import { sources } from '../../db/schema/core.ts';
import { isUuid, tenantOf, type Tx } from '../../db/tenant.ts';
import { HttpError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { posterFrame, probeVideo, RenderUnavailable, type VideoInfo } from '../../render/index.ts';
import { deleteObject, getObject, objectKey, objectSize, presignUpload, putObject } from '../../storage/index.ts';
import { audit } from '../audit/index.ts';
import { extractText } from './extract-text.ts';
import { fetchFile, fetchPage } from './fetch.ts';
import { bytesMatch, maxBytesOf, MAX_UPLOAD_BYTES, sniff, UPLOAD_TYPES, VIDEO_TYPES } from './uploads.ts';

export { FetchError, fetchFailure, fetchPage, fetchText, probePage, type PageProbe } from './fetch.ts';
export { pickPages } from './pick-pages.ts';
export { htmlText } from './html-text.ts';
export { verifyQuote, normalizeQuote } from './verify-quote.ts';
export { MAX_UPLOAD_BYTES, UPLOAD_TYPES, VIDEO_TYPES } from './uploads.ts';
export { JSON_MIME, jsonLine, readJson } from './extract-text.ts';

export type Source = {
  id: string;
  brandId: string;
  kind: 'page' | 'upload';
  uri: string;
  mime: string;
  checksum: string;
  capturedAt: Date;
  objectKey: string;
  text: string | null;
  trust: 'owner' | 'brand_site' | 'external';
  meta: Record<string, unknown>;
};

const columns = {
  id: sources.id,
  brandId: sources.brandId,
  kind: sources.kind,
  uri: sources.uri,
  mime: sources.mime,
  checksum: sources.checksum,
  capturedAt: sources.capturedAt,
  objectKey: sources.objectKey,
  text: sources.text,
  trust: sources.trust,
  meta: sources.meta,
};

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
// The browser PUTs here. Its presigned URL stays valid after completion and the browser picks the
// Content-Type, so only completeUpload writes the source's own key, with the checked bytes and type.
const pendingKey = (key: string) => `${key}.pending`;
/** Where a video's poster frame (a JPEG) is stored: next to the video. */
export const posterKeyOf = (key: string) => `${key}.poster.jpg`;

/** What Meta cannot take, refused at upload: not H.264, audio that is not AAC (no audio is fine), or a length no platform takes. */
function refuseVideo(i: VideoInfo): void {
  if (i.codec !== 'h264') throw new ValidationError(`The video is ${i.codec}; Facebook and Instagram take H.264. Export it again as H.264 (AAC audio or none)`);
  if (i.audioCodec && i.audioCodec !== 'aac') throw new ValidationError(`The audio is ${i.audioCodec}; Facebook and Instagram take AAC audio or none`);
  if (i.seconds < 1) throw new ValidationError('The video is shorter than 1 second');
  if (i.seconds > 15 * 60) throw new ValidationError('The video is longer than 15 minutes; Instagram takes at most 15');
}

async function newId(tx: Tx): Promise<string> {
  return (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows[0]!.id;
}

/** Fetches a page under the fetch guards and stores it: the HTML snapshot in storage, the text on the row. */
export async function savePageSource(tx: Tx, brandId: string, url: string, trust: Source['trust']): Promise<Source> {
  const page = await fetchPage(url);
  const id = await newId(tx);
  const html = new TextEncoder().encode(page.html);
  const key = objectKey(await tenantOf(tx), brandId, 'snapshot', id, 'html');
  await putObject(key, html, 'text/html; charset=utf-8');
  const [row] = await tx
    .insert(sources)
    .values({
      id, brandId, kind: 'page', uri: page.finalUrl, mime: 'text/html', checksum: sha256(html),
      capturedAt: new Date(), objectKey: key, text: page.text, trust,
      meta: { title: page.title, requestedUrl: url },
    })
    .returning(columns);
  return row!;
}

/** Stores text found off the brand's site (a business's search results) as an external source, so quotes from it can be checked. */
export async function saveTextSource(tx: Tx, brandId: string, uri: string, text: string): Promise<Source> {
  const id = await newId(tx);
  const body = new TextEncoder().encode(text);
  const key = objectKey(await tenantOf(tx), brandId, 'snapshot', id, 'txt');
  await putObject(key, body, 'text/plain; charset=utf-8');
  const [row] = await tx
    .insert(sources)
    .values({
      id, brandId, kind: 'page', uri, mime: 'text/plain', checksum: sha256(body), capturedAt: new Date(), objectKey: key, text,
      // The title is what a quote from it is captioned with; its URI is an internal key, not an address.
      trust: 'external', meta: { searchResults: true, title: 'Search results' },
    })
    .returning(columns);
  return row!;
}

const SITE_IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

/**
 * Fetches an image the brand's site points to (its logo) under the fetch guards and stores it as a
 * ready file, for the owner to mark as a logo on Sources. The type comes from the bytes, never the
 * server's header. A brand that already holds the same bytes gets that source back, so a retried step
 * or a later import adds no copy.
 */
export async function saveSiteImage(tx: Tx, brandId: string, url: string): Promise<{ source: Source; bytes: Uint8Array }> {
  const { finalUrl, body } = await fetchFile(url);
  const mime = sniff(body);
  if (!mime || !SITE_IMAGES.includes(mime)) throw new ValidationError(`${finalUrl} is not a PNG, JPEG, WebP or SVG image`);
  const checksum = sha256(body);
  const [same] = await tx.select(columns).from(sources).where(and(eq(sources.brandId, brandId), eq(sources.checksum, checksum)));
  if (same) return { source: same, bytes: body };
  const id = await newId(tx);
  const ext = UPLOAD_TYPES[mime]!;
  const key = objectKey(await tenantOf(tx), brandId, 'upload', id, ext);
  await putObject(key, body, mime);
  const filename = (new URL(finalUrl).pathname.split('/').pop() || `logo.${ext}`).slice(0, 200);
  const [row] = await tx
    .insert(sources)
    .values({
      id, brandId, kind: 'upload', uri: finalUrl, mime, checksum, capturedAt: new Date(), objectKey: key, trust: 'brand_site',
      meta: { filename, bytes: body.byteLength, status: 'ready', foundOnSite: true },
    })
    .returning(columns);
  return { source: row!, bytes: body };
}

/**
 * Stores a picture an image model made as a ready upload the owner chose, in an object of its own. meta.generated says
 * which model made it and from what, as a logo found on the brand's site carries meta.foundOnSite.
 */
export async function saveGeneratedImage(
  tx: Tx, brandId: string, i: { bytes: Uint8Array; mime: string; ext: string; filename: string; capturedAt: Date; generated: Record<string, unknown> },
): Promise<Source> {
  const id = await newId(tx);
  const key = objectKey(await tenantOf(tx), brandId, 'upload', id, i.ext);
  await putObject(key, i.bytes, i.mime);
  const [row] = await tx
    .insert(sources)
    .values({
      id, brandId, kind: 'upload', uri: `generated:${id}`, mime: i.mime, checksum: sha256(i.bytes), capturedAt: i.capturedAt, objectKey: key, trust: 'owner',
      meta: { filename: i.filename, bytes: i.bytes.byteLength, status: 'ready', generated: i.generated },
    })
    .returning(columns);
  return row!;
}

/**
 * Registers an upload and returns a presigned URL to PUT it to. The object key holds IDs only;
 * the file name is kept in meta.filename. The file is checked when the upload is completed.
 */
export async function createUpload(
  tx: Tx, brandId: string, f: { filename: string; mime: string; bytes: number },
): Promise<{ source: Source; uploadUrl: string }> {
  const ext = UPLOAD_TYPES[f.mime];
  if (!ext) throw new ValidationError(`Files of type ${f.mime} cannot be uploaded`);
  if (!Number.isInteger(f.bytes) || f.bytes < 1 || f.bytes > maxBytesOf(f.mime))
    throw new ValidationError(VIDEO_TYPES.includes(f.mime) ? 'A video must be between 1 byte and 300 MB' : 'A file must be between 1 byte and 25 MB');
  const id = await newId(tx);
  const key = objectKey(await tenantOf(tx), brandId, 'upload', id, ext);
  const [row] = await tx
    .insert(sources)
    .values({
      id, brandId, kind: 'upload', uri: `upload:${id}`, mime: f.mime, checksum: '', objectKey: key,
      trust: 'owner', meta: { filename: f.filename, bytes: f.bytes, uploader: currentActor(), status: 'pending' },
    })
    .returning(columns);
  return { source: row!, uploadUrl: await presignUpload(pendingKey(key), f.mime, f.bytes) };
}

/**
 * Checks an uploaded file (size, magic bytes against the declared type, PDF pages) and stores its
 * checksum and text. A file that fails is deleted from storage and the call throws ValidationError.
 */
export async function completeUpload(tx: Tx, brandId: string, sourceId: string): Promise<Source> {
  const source = await getSource(tx, brandId, sourceId);
  if (source.kind !== 'upload') throw new ValidationError('Only an upload can be completed');
  if (source.meta.status === 'ready') return source;

  const pending = pendingKey(source.objectKey);
  let size: number;
  try {
    size = await objectSize(pending);
  } catch {
    throw new ValidationError('The file has not been uploaded yet');
  }
  const video = VIDEO_TYPES.includes(source.mime);
  const limit = maxBytesOf(source.mime);
  if (size > limit) {
    await deleteObject(pending);
    throw new ValidationError(`The file is larger than ${video ? '300' : '25'} MB`);
  }
  let bytes: Uint8Array;
  try {
    bytes = await getObject(pending);
  } catch {
    throw new ValidationError('The file has not been uploaded yet');
  }
  let extracted: Awaited<ReturnType<typeof extractText>> = { text: null };
  let found: Record<string, unknown> = {};
  let poster: Uint8Array | null = null;
  try {
    if (bytes.byteLength > limit) throw new ValidationError(`The file is larger than ${video ? '300' : '25'} MB`);
    if (!bytesMatch(source.mime, bytes)) throw new ValidationError(`The file's contents are not ${source.mime}`);
    if (video) {
      // shortcut: the whole video is read into memory (at most 300 MB) to hash and probe it; stream it if uploads grow or run in parallel.
      let info: VideoInfo;
      try {
        info = await probeVideo(bytes);
      } catch (e) {
        if (e instanceof RenderUnavailable) throw new HttpError(503, 'unavailable', 'Video upload is not available: ffprobe is not installed on the server');
        throw new ValidationError('The file could not be read as a video');
      }
      refuseVideo(info);
      poster = await posterFrame(bytes, info.seconds).catch((e) => {
        if (e instanceof RenderUnavailable) throw new HttpError(503, 'unavailable', 'Video upload is not available: ffmpeg is not installed on the server');
        throw new ValidationError('A picture could not be taken from the video');
      });
      found = { video: { seconds: Math.round(info.seconds * 100) / 100, width: info.width, height: info.height, codec: info.codec, audioCodec: info.audioCodec, poster: true } };
    } else {
      extracted = await extractText(bytes, source.mime);
      if (['image/png', 'image/jpeg', 'image/webp'].includes(source.mime)) {
        const m = await sharp(bytes).metadata().catch(() => null);
        if (m?.width && m.height) found = { image: { width: m.width, height: m.height } };
      }
    }
  } catch (e) {
    // Without ffprobe the file is kept pending, so uploading again is not needed once it is installed.
    if (e instanceof HttpError && e.status === 503) throw e;
    await deleteObject(pending);
    if (e instanceof ValidationError) throw e;
    throw new ValidationError(`The file could not be read as ${source.mime}`);
  }
  await putObject(source.objectKey, bytes, source.mime);
  if (poster) await putObject(posterKeyOf(source.objectKey), poster, 'image/jpeg');
  await deleteObject(pending);
  const meta = {
    ...source.meta,
    bytes: bytes.byteLength,
    status: 'ready',
    ...found,
    ...(extracted.pages ? { pages: extracted.pages } : {}),
  };
  const [row] = await tx
    .update(sources)
    .set({ checksum: sha256(bytes), capturedAt: new Date(), text: extracted.text, meta })
    .where(and(eq(sources.id, sourceId), eq(sources.brandId, brandId)))
    .returning(columns);
  await audit(tx, {
    brandId, actor: currentActor(), action: 'source.upload', objectType: 'source', objectId: sourceId, result: 'ok',
  });
  return row!;
}

export async function getSource(tx: Tx, brandId: string, id: string): Promise<Source> {
  const [row] = isUuid(id)
    ? await tx.select(columns).from(sources).where(and(eq(sources.id, id), eq(sources.brandId, brandId)))
    : [];
  if (!row) throw new NotFoundError('source', id);
  return row;
}

export async function listSources(tx: Tx, brandId: string): Promise<Source[]> {
  return tx.select(columns).from(sources).where(eq(sources.brandId, brandId)).orderBy(asc(sources.createdAt));
}
