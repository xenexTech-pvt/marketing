// The Meta connector: a Facebook Page or an Instagram business account, through the Graph API with the Page's token.
// Built per send from the channel and its opened secret.
import { presignDownload } from '../../../storage/index.ts';
import { foldText } from '../../../text/normalise.ts';
import { CAPABILITIES, type Platform } from '../capabilities.ts';
import { graph, redactToken } from './graph.ts';
import { ConnectorError, type Connector, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

/** The text sent: the caption, then the hashtags on their own line. Publish and reconcile both use it. */
export const postText = (req: PublishRequest): string => (req.hashtags.length ? `${req.caption}\n\n${req.hashtags.join(' ')}` : req.caption);

/** The same text once folded; foldText also collapses every whitespace run to one space and trims. */
export const sameText = (a: string, b: string): boolean => foldText(a) === foldText(b);

const facebookLink = (idOrPath: string) => new URL(idOrPath, 'https://www.facebook.com/').href;

export class MetaConnector implements Connector {
  readonly id = 'meta' as const;
  private readonly o: { platform: 'facebook' | 'instagram'; accountId: string; token: string };

  constructor(o: { platform: 'facebook' | 'instagram'; accountId: string; token: string }) {
    this.o = o;
  }

  listCapabilities = (platform: string) => CAPABILITIES[platform as Platform];

  // The Graph API has no idempotency key: a send whose outcome is unknown is reconciled by send.ts, never resent.
  async publish(req: PublishRequest, _idempotencyKey: string): Promise<PublishResult> {
    if (this.o.platform !== 'facebook') throw new ConnectorError('unsupported', 'Instagram publishing is not built yet');
    const { accountId: page, token } = this.o;
    const message = postText(req);
    if (req.media.length > 1 && req.media.some((m) => m.kind === 'video')) throw new ConnectorError('unsupported', 'Facebook takes a video only on its own, not with other images or videos');
    // Signed before any call, so a failure here is known to have posted nothing.
    const urls = await Promise.all(req.media.map((m) => presignDownload(m.key))).catch(() => {
      throw new ConnectorError('server', 'Could not sign the media links for Meta');
    });
    const post = (path: string, params: Record<string, string>, final = false, host: 'graph' | 'graph-video' = 'graph') =>
      graph(`${page}/${path}`, { token, method: 'POST', params, final, host });

    let id: string;
    if (!urls.length) id = (await post('feed', { message }, true)).id;
    else if (req.media[0]!.kind === 'video') id = (await post('videos', { file_url: urls[0]!, description: message }, true, 'graph-video')).id;
    else if (urls.length === 1) {
      const photo = await post('photos', { url: urls[0]!, caption: message }, true);
      id = photo.post_id ?? photo.id;
    } else {
      const params: Record<string, string> = { message };
      for (const [i, url] of urls.entries()) params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: (await post('photos', { url, published: 'false' })).id });
      id = (await post('feed', params, true)).id;
    }
    // The post is made: a failed link lookup must not fail the send, or it would be sent again.
    const link = await graph(id, { token, params: { fields: 'permalink_url' } }).catch(() => null);
    return { status: 'published', externalId: id, url: facebookLink(typeof link?.permalink_url === 'string' ? link.permalink_url : id) };
  }

  /** Looks for the text sent among the 25 latest posts. Never "not found": a video shows up only once Meta has processed it. */
  async reconcile(_idempotencyKey: string, req: PublishRequest): Promise<Reconciled> {
    if (this.o.platform !== 'facebook') return { found: 'unknown' };
    try {
      const { data } = await graph(`${this.o.accountId}/published_posts`, { token: this.o.token, params: { fields: 'id,message,permalink_url', limit: '25' } });
      const sent = postText(req);
      const p = data.find((x: { message?: unknown }) => typeof x.message === 'string' && sameText(x.message, sent));
      return p ? { found: true, externalId: p.id, url: facebookLink(p.permalink_url ?? p.id) } : { found: 'unknown' };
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
