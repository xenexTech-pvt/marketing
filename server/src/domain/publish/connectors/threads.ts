// Threads: its own sign-in (Facebook Login cannot grant it) and posting in two steps, a container and then its publish. Read against Meta's
// Threads documentation on 2026-12-27; not yet run on a real profile. The app id and secret are the Threads ones, not the Meta app's.
import { config } from '../../../config.ts';
import { logger } from '../../../log.ts';
import { presignDownload, putObject } from '../../../storage/index.ts';
import { CAPABILITIES } from '../capabilities.ts';
import type { ChannelSecret } from '../channel-secrets.ts';
import type { Provider } from '../login/types.ts';
import { call, pause, redact, SEND_MS, type Call } from './http.ts';
import { photo } from './media.ts';
import { postText, sameText } from './meta.ts';
import { ConnectorError, type Connector, type ConnectorErrorKind, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

const HOST = 'https://graph.threads.com';
const API = `${HOST}/v1.0`;
const DAY = 86_400_000;

function kindOf(status: number, body: any): ConnectorErrorKind | null {
  const code = body?.error?.code;
  if (typeof code !== 'number') return null;
  if ([190, 102].includes(code)) return 'auth';
  if ([10, 3].includes(code) || (code >= 200 && code <= 299)) return 'scope';
  if ([4, 17, 32, 613].includes(code) || status === 429) return 'rate_limited';
  if ([1, 2].includes(code) || status >= 500) return 'server';
  return 'unsupported';
}
/** The code goes with the message: one of them (4279009) means "not visible yet, ask again". */
const messageOf = (b: any) => {
  const e = b?.error;
  if (typeof e?.message === 'string') return `${e.error_user_msg ?? e.message}${e.error_subcode ? ` (${e.code}/${e.error_subcode})` : ''}`;
  return typeof b?.error_message === 'string' ? b.error_message : null;
};

/** At the sign-in every refusal means the code or token is no good; Meta's "try again" codes do not apply there. */
const signIn = async (url: string, o: Omit<Call, 'who'>): Promise<any> =>
  (await call(url, { who: 'Threads', messageOf, kindOf: (s) => (s >= 400 && s < 500 ? 'auth' : null), ...o })).body;

function lasting(body: any): ChannelSecret {
  if (typeof body?.access_token !== 'string') throw new ConnectorError('server', 'Threads answered without a login');
  const now = Date.now();
  // It lasts 60 days and renews itself for 60 more, any time after its first day.
  return { token: body.access_token, expiresAt: new Date(now + (Number(body.expires_in) || 60 * 86_400) * 1000).toISOString(), renewAt: new Date(now + 20 * DAY).toISOString() };
}

export const threads: Provider = {
  id: 'threads', name: 'Threads',
  settings: () => ({ THREADS_APP_ID: config.THREADS_APP_ID, THREADS_APP_SECRET: config.THREADS_APP_SECRET }),
  authorizeUrl: (i) => `https://www.threads.com/oauth/authorize?${new URLSearchParams({ client_id: config.THREADS_APP_ID!, redirect_uri: i.redirectUri, scope: 'threads_basic,threads_content_publish', response_type: 'code', state: i.state })}`,
  async accounts(i) {
    const code = i.code.replace(/#_$/, '');
    const secrets = [config.THREADS_APP_SECRET, code];
    const short = await signIn(`${HOST}/oauth/access_token`, { method: 'POST', secrets, form: { client_id: config.THREADS_APP_ID!, client_secret: config.THREADS_APP_SECRET!, grant_type: 'authorization_code', redirect_uri: i.redirectUri, code } });
    if (typeof short?.access_token !== 'string') throw new ConnectorError('server', 'Threads answered without a login');
    const secret = lasting(await signIn(`${HOST}/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: config.THREADS_APP_SECRET!, access_token: short.access_token })}`, { secrets: [...secrets, short.access_token] }));
    // The id comes from here: the one in the first answer is a number too large for JSON to hold exactly.
    const { body } = await call(`${API}/me?fields=id,username`, { who: 'Threads', headers: { Authorization: `Bearer ${secret.token}` }, secrets: [secret.token], kindOf, messageOf });
    if (typeof body?.id !== 'string' || typeof body.username !== 'string') throw new ConnectorError('server', 'Threads answered without the profile');
    return [{ platform: 'threads', externalId: body.id, name: body.username, link: `https://www.threads.com/@${encodeURIComponent(body.username)}`, secret }];
  },
  // A limit or an outage here says nothing about the login: only a refusal ends it.
  refresh: async (old) => lasting(await signIn(`${HOST}/refresh_access_token?${new URLSearchParams({ grant_type: 'th_refresh_token', access_token: old.token })}`, {
    secrets: [old.token], kindOf: (s, b) => { const k = kindOf(s, b); return k === 'unsupported' || k === 'scope' ? 'auth' : k; },
  })),
};

const WAIT_MS = 8 * 60_000;
const LINK_SECONDS = 2 * 3600;

export class ThreadsConnector implements Connector {
  readonly id = 'threads' as const;
  private readonly o: { accountId: string; accountName: string; token: string };
  constructor(o: { accountId: string; accountName: string; token: string }) { this.o = o; }

  listCapabilities = () => CAPABILITIES.threads;
  redactLogs = (text: string): string => redact(text, [this.o.token]);

  private api = (path: string, o: Omit<Call, 'who'> = {}) =>
    call(`${API}/${path}`, { who: 'Threads', kindOf, messageOf, ...o, headers: { Authorization: `Bearer ${this.o.token}` }, secrets: [this.o.token] });
  private profile = () => `https://www.threads.com/@${encodeURIComponent(this.o.accountName)}`;

  private async mediaUrl(m: PublishRequest['media'][number]): Promise<string> {
    try {
      if (m.kind === 'video') return await presignDownload(m.key, LINK_SECONDS);
      const p = await photo(m.key, { formats: ['image/jpeg', 'image/png'], maxBytes: 8_000_000 });
      const key = p.made ? `${m.key}.th.jpg` : m.key;
      if (p.made) await putObject(key, p.bytes, p.mime);
      return await presignDownload(key, LINK_SECONDS);
    } catch (e) {
      if (e instanceof ConnectorError) throw e;
      logger.warn({ cause: e instanceof Error ? e.message : String(e) }, 'threads: could not prepare the media');
      throw new ConnectorError('server', 'Could not prepare the media links for Threads');
    }
  }

  /** A container is invisible until it is published, so a failure here has posted nothing. */
  private async container(form: Record<string, string>): Promise<string> {
    const { body } = await this.api(`${this.o.accountId}/threads`, { method: 'POST', form });
    if (typeof body?.id !== 'string') throw new ConnectorError('server', 'Threads answered without an id');
    return body.id;
  }
  private status = async (id: string): Promise<{ status?: string; error_message?: string }> => (await this.api(`${id}?fields=status,error_message`)).body ?? {};

  private async ready(id: string, deadline: number, wait = true): Promise<void> {
    for (;; wait = true) {
      if (wait) await pause(30_000); // Meta asks for about 30 seconds before the first look, for a text too
      const s = await this.status(id);
      if (s.status === 'FINISHED' || s.status === 'PUBLISHED') return;
      if (s.status === 'ERROR' || s.status === 'EXPIRED') throw new ConnectorError('unsupported', `Threads could not process the media: ${s.error_message ?? s.status}`);
      if (Date.now() > deadline) throw new ConnectorError('server', 'Threads was still processing the media after 8 minutes');
    }
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const text = postText(req);
    const deadline = Date.now() + WAIT_MS;
    const end = Date.now() + SEND_MS;
    const item = async (m: PublishRequest['media'][number]): Promise<Record<string, string>> => ({
      ...(m.kind === 'video' ? { media_type: 'VIDEO', video_url: await this.mediaUrl(m) } : { media_type: 'IMAGE', image_url: await this.mediaUrl(m) }), ...(m.alt ? { alt_text: m.alt } : {}),
    });
    let id: string;
    if (!req.media.length) id = await this.container({ media_type: 'TEXT', text });
    else if (req.media.length === 1) id = await this.container({ ...(await item(req.media[0]!)), text });
    else {
      const children: string[] = [];
      for (const m of req.media) children.push(await this.container({ ...(await item(m)), is_carousel_item: 'true' }));
      for (const [i, c] of children.entries()) await this.ready(c, deadline, i === 0); // they are processed side by side: one wait serves all
      id = await this.container({ media_type: 'CAROUSEL', children: children.join(','), text });
    }
    await this.ready(id, deadline);
    const post = await this.go(id, end);
    return post ? this.result(post) : { status: 'published', externalId: id, url: this.profile() };
  }

  /**
   * Publishes one container and answers the post's id, or null when it is out but its id never came. A lost answer is settled by asking the
   * container, and publishing the same one again never posts twice (Meta's documentation). Once an answer was lost, only a post that is known
   * to be out, or an unknown outcome, may come of it: any other ending would be sent again, as a second post.
   */
  private async go(id: string, deadline: number): Promise<string | null> {
    let lost = false;
    let live = false;
    for (let n = 0; n < 5; n++) {
      let early = false;
      try {
        const { body } = await this.api(`${this.o.accountId}/threads_publish`, { method: 'POST', form: { creation_id: id }, final: true });
        if (typeof body?.id === 'string') return body.id;
        lost = true;
      } catch (e) {
        if (!(e instanceof ConnectorError)) throw e;
        if (live) return null;
        early = /4279009/.test(e.message); // finished, but not visible yet: a clear "no", nothing went out
        if (e.kind === 'timeout') lost = true;
        else if (!early && !lost) throw e;
      }
      if (Date.now() > deadline) break;
      await pause(30_000);
      if (!lost) continue;
      const s = await this.status(id).catch(() => null);
      if (s?.status === 'PUBLISHED') live = true;
      else if (s?.status !== 'FINISHED') break;
    }
    if (live) return null;
    throw lost ? new ConnectorError('timeout', 'Threads did not say whether it posted') : new ConnectorError('server', 'Threads did not make the post visible in time');
  }

  private async result(id: string): Promise<PublishResult> {
    // The post is made: a failed link lookup must not fail the send.
    const link = await this.api(`${id}?fields=permalink`).then((r) => r.body?.permalink, () => null);
    return { status: 'published', externalId: id, url: typeof link === 'string' ? link : this.profile() };
  }

  /** Looks for the text among the profile's posts of the last two hours. Never "not found": a new post can be missing from the list for a while. */
  async reconcile(_key: string, req: PublishRequest): Promise<Reconciled> {
    try {
      const { body } = await this.api(`me/threads?fields=id,text,permalink&limit=25&since=${Math.floor(Date.now() / 1000) - 7200}`);
      const sent = postText(req);
      const hit = (Array.isArray(body?.data) ? body.data : []).find((p: any) => typeof p?.id === 'string' && typeof p.text === 'string' && sameText(p.text, sent));
      return hit ? { found: true, externalId: hit.id, url: typeof hit.permalink === 'string' ? hit.permalink : this.profile() } : { found: 'unknown' };
    } catch {
      return { found: 'unknown' };
    }
  }

  private me = () => this.api('me?fields=id');
  validateCredentials = (): Promise<boolean> => this.me().then(() => true, (e) => { if (e instanceof ConnectorError && e.kind === 'auth') return false; throw e; });
  healthCheck = (): Promise<boolean> => this.me().then(() => true, () => false);
}
