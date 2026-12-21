// The Meta connector: a Facebook Page or an Instagram business account, through the Graph API with the Page's token.
// Built per send from the channel and its opened secret.
import sharp from 'sharp';
import { logger } from '../../../log.ts';
import { getObject, presignDownload, putObject } from '../../../storage/index.ts';
import { foldText } from '../../../text/normalise.ts';
import { CAPABILITIES, type Platform } from '../capabilities.ts';
import { graph, redactToken } from './graph.ts';
import { ConnectorError, type Connector, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

/** The text sent: the caption, then the hashtags on their own line. Publish and reconcile both use it. */
export const postText = (req: PublishRequest): string => (req.hashtags.length ? `${req.caption}\n\n${req.hashtags.join(' ')}` : req.caption);

/** The same text once folded; foldText also collapses every whitespace run to one space and trims. */
export const sameText = (a: string, b: string): boolean => foldText(a) === foldText(b);

const facebookLink = (idOrPath: string) => new URL(idOrPath, 'https://www.facebook.com/').href;
const instagramLink = (permalink: unknown) => (typeof permalink === 'string' ? permalink : 'https://www.instagram.com/');

/** Tests set sleep so container polling runs at once. */
export const testMeta: { sleep?: (ms: number) => Promise<void> } = {};

/** Instagram takes only JPEG: the render as a JPEG (quality 90, transparency on white), stored next to it as <key>.ig.jpg, overwritten on a retry. Answers that key. */
export async function jpegFor(key: string): Promise<string> {
  const jpg = `${key}.ig.jpg`;
  await putObject(jpg, await sharp(await getObject(key)).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer(), 'image/jpeg');
  return jpg;
}

/** The id Meta answered. A 2xx without one: timeout on the call that makes the post (it may have posted), server before it. */
function idIn(body: { id?: unknown }, call: string, final = false): string {
  if (typeof body?.id === 'string') return body.id;
  throw new ConnectorError(final ? 'timeout' : 'server', `Meta answered without an id (POST ${call})`);
}

/** A storage or conversion failure before any Graph call: logged with its cause (no token is in play), then server. */
function storageFailed(e: unknown, why: string): ConnectorError {
  logger.warn({ cause: e instanceof Error ? e.message : String(e) }, `meta: ${why}`);
  return new ConnectorError('server', why);
}

export class MetaConnector implements Connector {
  readonly id = 'meta' as const;
  private readonly o: { platform: 'facebook' | 'instagram'; accountId: string; token: string };

  constructor(o: { platform: 'facebook' | 'instagram'; accountId: string; token: string }) {
    this.o = o;
  }

  listCapabilities = (platform: string) => CAPABILITIES[platform as Platform];

  // The Graph API has no idempotency key: a send whose outcome is unknown is reconciled by send.ts, never resent.
  async publish(req: PublishRequest, _idempotencyKey: string): Promise<PublishResult> {
    if (this.o.platform === 'instagram') return this.publishInstagram(req);
    const { accountId: page, token } = this.o;
    const message = postText(req);
    if (req.media.length > 1 && req.media.some((m) => m.kind === 'video')) throw new ConnectorError('unsupported', 'Facebook takes a video only on its own, not with other images or videos');
    // Signed before any call, so a failure here is known to have posted nothing.
    // Facebook's photo upload does not take WebP (an own post may be one): it goes as the same JPEG Instagram gets.
    const urls = await Promise.all(req.media.map(async (m) => presignDownload(m.kind === 'image' && /\.webp$/i.test(m.key) ? await jpegFor(m.key) : m.key))).catch((e) => {
      throw storageFailed(e, 'Could not sign the media links for Meta');
    });
    const post = (path: string, params: Record<string, string>, final = false) => graph(`${page}/${path}`, { token, method: 'POST', params, final });

    let id: string;
    if (!urls.length) id = idIn(await post('feed', { message }, true), 'feed', true);
    else if (req.media[0]!.kind === 'video') {
      // Meta fetches the file during this call, so it gets longer than the others.
      const video = idIn(await graph(`${page}/videos`, { token, method: 'POST', params: { file_url: urls[0]!, description: message }, final: true, host: 'graph-video', timeoutSeconds: 120 }), 'videos', true);
      // shortcut: assumes a Page video's post id is <page>_<video>, as published_posts shows it; check after the first real video.
      id = `${page}_${video}`;
      const link = await graph(video, { token, params: { fields: 'permalink_url' } }).catch(() => null);
      return { status: 'published', externalId: id, url: facebookLink(typeof link?.permalink_url === 'string' ? link.permalink_url : video) };
    }
    else if (urls.length === 1) {
      const photo = await post('photos', { url: urls[0]!, caption: message }, true);
      id = typeof photo.post_id === 'string' ? photo.post_id : idIn(photo, 'photos', true);
    } else {
      const params: Record<string, string> = { message };
      for (const [i, url] of urls.entries()) params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: idIn(await post('photos', { url, published: 'false' }), 'photos') });
      id = idIn(await post('feed', params, true), 'feed', true);
    }
    // The post is made: a failed link lookup must not fail the send, or it would be sent again.
    const link = await graph(id, { token, params: { fields: 'permalink_url' } }).catch(() => null);
    return { status: 'published', externalId: id, url: facebookLink(typeof link?.permalink_url === 'string' ? link.permalink_url : id) };
  }

  // Only media_publish makes the post: every call before it, conversion included, has posted nothing and maps by the table.
  private async publishInstagram(req: PublishRequest): Promise<PublishResult> {
    const { accountId: ig, token } = this.o;
    if (!req.media.length) throw new ConnectorError('unsupported', 'Instagram takes no post without an image or a video');
    const caption = postText(req);
    const urls = await Promise.all(req.media.map(async (m) => presignDownload(m.kind === 'image' ? await jpegFor(m.key) : m.key))).catch((e) => {
      throw storageFailed(e, 'Could not prepare the media links for Instagram');
    });
    const container = async (params: Record<string, string>): Promise<string> => idIn(await graph(`${ig}/media`, { token, method: 'POST', params }), 'media');

    const deadline = Date.now() + 5 * 60_000; // one processing budget for the whole send, however many containers
    let creation: string;
    if (urls.length === 1 && req.media[0]!.kind === 'image') creation = await container({ image_url: urls[0]!, caption });
    else if (urls.length === 1) creation = await container({ media_type: 'REELS', video_url: urls[0]!, caption });
    else {
      const children: string[] = [];
      for (const [i, m] of req.media.entries())
        children.push(await container(m.kind === 'image' ? { image_url: urls[i]!, is_carousel_item: 'true' } : { media_type: 'VIDEO', video_url: urls[i]!, is_carousel_item: 'true' }));
      // Every child is made first, so Meta fetches each link long before it expires; then the videos must finish.
      for (const [i, m] of req.media.entries()) if (m.kind === 'video') await this.processed(children[i]!, deadline);
      creation = await container({ media_type: 'CAROUSEL', children: children.join(','), caption });
    }
    creation = await this.processed(creation, deadline); // media_publish takes only a finished container
    const id = idIn(await graph(`${ig}/media_publish`, { token, method: 'POST', params: { creation_id: creation }, final: true }), 'media_publish', true);
    // The post is made: a failed link lookup must not fail the send, or it would be sent again.
    const link = await graph(id, { token, params: { fields: 'permalink' } }).catch(() => null);
    return { status: 'published', externalId: id, url: instagramLink(link?.permalink) };
  }

  /** Waits for a container to finish processing, every 15 s (Meta asks for about once a minute) until the send's deadline, and answers its id. Nothing is posted yet, so giving up is server. */
  private async processed(container: string, deadline: number): Promise<string> {
    const sleep = testMeta.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (;;) {
      const { status_code: code, status } = await graph(container, { token: this.o.token, params: { fields: 'status_code,status' } });
      if (code === 'FINISHED') return container;
      if (code === 'ERROR' || code === 'EXPIRED') throw new ConnectorError('unsupported', `Instagram could not process the media: ${typeof status === 'string' ? redactToken(status, this.o.token) : code}`);
      if (Date.now() >= deadline) throw new ConnectorError('server', 'Instagram was still processing the media after 5 minutes');
      await sleep(15_000);
    }
  }

  /** Looks for the text sent among the 25 latest posts. Never "not found": a video shows up only once Meta has processed it. */
  async reconcile(_idempotencyKey: string, req: PublishRequest): Promise<Reconciled> {
    const ig = this.o.platform === 'instagram';
    try {
      const { data } = await graph(`${this.o.accountId}/${ig ? 'media' : 'published_posts'}`, {
        token: this.o.token, params: { fields: ig ? 'id,caption,permalink' : 'id,message,permalink_url', limit: '25' },
      });
      const sent = postText(req);
      const p = data.find((x: { message?: unknown; caption?: unknown }) => {
        const text = ig ? x.caption : x.message;
        return typeof text === 'string' && sameText(text, sent);
      });
      if (!p) return { found: 'unknown' };
      return { found: true, externalId: p.id, url: ig ? instagramLink(p.permalink) : facebookLink(p.permalink_url ?? p.id) };
    } catch {
      return { found: 'unknown' };
    }
  }

  private me = () => graph('me', { token: this.o.token, params: { fields: 'id' } });

  validateCredentials = (): Promise<boolean> =>
    this.me().then(() => true, (e) => {
      if (e instanceof ConnectorError && e.kind === 'auth') return false;
      throw e;
    });

  healthCheck = (): Promise<boolean> => this.me().then(() => true, () => false);

  redactLogs = (text: string): string => redactToken(text, this.o.token);
}
