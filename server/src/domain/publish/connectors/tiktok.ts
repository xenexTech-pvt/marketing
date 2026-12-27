// TikTok, through the Accounts API of TikTok API for Business (v1.3): the API TikTok offers for publishing to the accounts of brands. Its
// other one, the Content Posting API, refuses a tool for accounts a team manages, and keeps every post private until an audit.
// Read against business-api.tiktok.com on 2026-12-27; not yet run on a real account. A failure arrives as HTTP 200 with a code that is not 0.
import { config } from '../../../config.ts';
import { logger } from '../../../log.ts';
import { presignDownload, putObject } from '../../../storage/index.ts';
import { CAPABILITIES } from '../capabilities.ts';
import type { ChannelSecret } from '../channel-secrets.ts';
import type { Provider } from '../login/types.ts';
import { call, pause, redact, type Call } from './http.ts';
import { photo } from './media.ts';
import { postText, sameText } from './meta.ts';
import { ConnectorError, type Connector, type ConnectorErrorKind, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

const API = 'https://business-api.tiktok.com/open_api/v1.3';
const DAY = 86_400_000;

function kindOf(status: number, body: any): ConnectorErrorKind | null {
  const code = body?.code;
  if (status >= 400 || typeof code !== 'number') return status >= 400 ? null : 'server';
  if (code === 0) return null;
  if ([40102, 40104, 40105].includes(code)) return 'auth';
  if (code === 40100 || code === 40016) return 'rate_limited';
  if (code === 40001) return 'scope';
  return code >= 50000 ? 'server' : 'unsupported';
}
const messageOf = (b: any) => (typeof b?.message === 'string' ? b.message : null);

async function tokens(path: string, json: Record<string, string>): Promise<{ secret: ChannelSecret; openId: string; endsAt: string }> {
  const { body } = await call(`${API}/tt_user/oauth2/${path}/`, {
    who: 'TikTok', method: 'POST', json: { client_id: config.TIKTOK_APP_ID, client_secret: config.TIKTOK_APP_SECRET, ...json }, messageOf,
    secrets: [config.TIKTOK_APP_SECRET, json.auth_code, json.refresh_token],
    // A refused code or refresh token: only a new sign-in helps.
    kindOf: (s, b) => { const k = kindOf(s, b); return k === 'unsupported' ? 'auth' : k; },
  });
  const d = body?.data;
  if (typeof d?.access_token !== 'string' || typeof d.refresh_token !== 'string' || typeof d.open_id !== 'string') throw new ConnectorError('server', 'TikTok answered without a login');
  const now = Date.now();
  const refreshFor = (Number(d.refresh_token_expires_in) || 365 * 86_400) * 1000;
  return {
    openId: d.open_id,
    endsAt: new Date(now + refreshFor).toISOString(), // renewing does not move it: once a year the account is connected again
    secret: { token: d.access_token, refreshToken: d.refresh_token, expiresAt: new Date(now + (Number(d.expires_in) || 86_400) * 1000).toISOString(), renewAt: new Date(now + Math.min(30 * DAY, refreshFor / 2)).toISOString() },
  };
}

export const tiktok: Provider = {
  id: 'tiktok', name: 'TikTok', trailingSlash: true,
  settings: () => ({ TIKTOK_APP_ID: config.TIKTOK_APP_ID, TIKTOK_APP_SECRET: config.TIKTOK_APP_SECRET, TIKTOK_AUTHORIZE_URL: config.TIKTOK_AUTHORIZE_URL }),
  // The app page gives this URL with the app's own scopes in it. TikTok takes no PKCE from a web app.
  authorizeUrl(i) {
    const u = new URL(config.TIKTOK_AUTHORIZE_URL!);
    u.searchParams.set('redirect_uri', i.redirectUri);
    u.searchParams.set('state', i.state);
    u.searchParams.set('disable_auto_auth', '1'); // always ask: a browser signed in to another brand's account would connect that one
    return u.href;
  },
  async accounts(i) {
    const { secret, openId, endsAt } = await tokens('token', { grant_type: 'authorization_code', auth_code: i.code, redirect_uri: i.redirectUri });
    const q = new URLSearchParams({ business_id: openId, fields: JSON.stringify(['username', 'display_name']) });
    const { body } = await call(`${API}/business/get/?${q}`, { who: 'TikTok', headers: { 'Access-Token': secret.token }, secrets: [secret.token], kindOf, messageOf });
    const username = body?.data?.username;
    if (typeof username !== 'string' || !username) throw new ConnectorError('scope', 'TikTok did not share the account name: allow every permission it asks for');
    return [{ platform: 'tiktok', externalId: openId, name: username, link: `https://www.tiktok.com/@${encodeURIComponent(username)}`, secret, endsAt }];
  },
  async refresh(old) {
    if (!old.refreshToken) throw new ConnectorError('auth', 'TikTok gave no way to renew this login');
    return (await tokens('refresh_token', { grant_type: 'refresh_token', refresh_token: old.refreshToken })).secret;
  },
  async revoke(s) {
    await call(`${API}/tt_user/oauth2/revoke/`, { who: 'TikTok', method: 'POST', json: { client_id: config.TIKTOK_APP_ID, client_secret: config.TIKTOK_APP_SECRET, access_token: s.token }, secrets: [s.token, config.TIKTOK_APP_SECRET], kindOf });
  },
};

const WAIT_MS = 8 * 60_000;
/** TikTok fetches the files itself, and says to leave the links open this long. */
const LINK_SECONDS = 2 * 3600;

export class TikTokConnector implements Connector {
  readonly id = 'tiktok' as const;
  private readonly o: { accountId: string; accountName: string; token: string };
  constructor(o: { accountId: string; accountName: string; token: string }) { this.o = o; }

  listCapabilities = () => CAPABILITIES.tiktok;
  redactLogs = (text: string): string => redact(text, [this.o.token]);

  private api = (path: string, o: Omit<Call, 'who'> = {}) =>
    call(`${API}${path}`, { who: 'TikTok', kindOf, messageOf, ...o, headers: { 'Access-Token': this.o.token }, secrets: [this.o.token] });
  private profile = () => `https://www.tiktok.com/@${encodeURIComponent(this.o.accountName)}`;
  private link = (id: string, kind: 'video' | 'photo') => `${this.profile()}/${kind}/${id}`;

  /** A photo TikTok takes (JPEG or WebP, at most 1080 pixels on the short side and 1920 on the long), stored beside the original so it can be fetched from this server's own domain. */
  private async photoUrl(key: string): Promise<string> {
    const p = await photo(key, { formats: ['image/jpeg', 'image/webp'], maxBytes: 20_000_000, maxSide: 1920, maxShort: 1080 });
    const copy = `${key}.tt.jpg`;
    if (p.made) await putObject(copy, p.bytes, p.mime).catch((e) => { throw this.storage(e); });
    return this.sign(p.made ? copy : key);
  }
  private sign = (key: string) => presignDownload(key, LINK_SECONDS).catch((e) => { throw this.storage(e); });
  private storage(e: unknown): ConnectorError {
    logger.warn({ cause: e instanceof Error ? e.message : String(e) }, 'tiktok: could not prepare the media');
    return new ConnectorError('server', 'Could not prepare the media links for TikTok');
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const [first] = req.media;
    if (!first) throw new ConnectorError('unsupported', 'TikTok takes no post without a photo or a video');
    const t = req.options?.tiktok;
    const common = { caption: postText(req), is_brand_organic: !!t?.ownBrand, is_branded_content: !!t?.paidPartnership, disable_comment: t ? !t.comments : false };
    const kind = first.kind === 'video' ? 'video' : 'photo';
    const json = kind === 'video'
      ? { business_id: this.o.accountId, video_url: await this.sign(first.key), post_info: { ...common, disable_duet: t ? !t.duet : false, disable_stitch: t ? !t.stitch : false } }
      : { business_id: this.o.accountId, photo_images: await Promise.all(req.media.map((m) => this.photoUrl(m.key))), photo_cover_index: 0, post_info: { ...common, privacy_level: 'PUBLIC_TO_EVERYONE' } };
    // From here TikTok fetches the files and posts by itself: no answer means it may have.
    const { body } = await this.api(`/business/${kind}/publish/`, { method: 'POST', json, final: true, timeoutSeconds: 60 });
    const share = body?.data?.share_id;
    if (typeof share !== 'string') throw new ConnectorError('timeout', 'TikTok answered without the post');

    const deadline = Date.now() + WAIT_MS;
    for (let wait = 5_000; ; wait = Math.min(wait * 1.5, 20_000)) {
      await pause(wait);
      const q = new URLSearchParams({ business_id: this.o.accountId, publish_id: share });
      const s = await this.api(`/business/publish/status/?${q}`).then((r) => r.body?.data, () => null); // a failed look is only a failed look
      if (s?.status === 'PUBLISH_COMPLETE') {
        const id = Array.isArray(s.post_ids) && s.post_ids[0] ? String(s.post_ids[0]) : null;
        return { status: 'published', externalId: id ?? share, url: id ? this.link(id, kind) : this.profile() };
      }
      if (s?.status === 'FAILED') {
        const reason = String(s.reason ?? s.fail_reason ?? 'no reason given');
        throw new ConnectorError(/auth_removed/.test(reason) ? 'auth' : 'unsupported', `TikTok did not post it (${reason})`);
      }
      if (Date.now() > deadline) throw new ConnectorError('timeout', 'TikTok was still processing the post after 8 minutes');
    }
  }

  /** Looks for the caption among the account's posts of the last two hours. Never "not found": TikTok lists a post only once it has checked it. */
  async reconcile(_key: string, req: PublishRequest): Promise<Reconciled> {
    try {
      const q = new URLSearchParams({ business_id: this.o.accountId, fields: JSON.stringify(['item_id', 'caption', 'share_url', 'create_time']), max_count: '10' });
      const { body } = await this.api(`/business/video/list/?${q}`);
      const sent = postText(req);
      const hit = (Array.isArray(body?.data?.videos) ? body.data.videos : []).find((v: any) => typeof v?.item_id === 'string' && typeof v.caption === 'string' && sameText(v.caption, sent) && Date.now() - Number(v.create_time) * 1000 < 2 * 3_600_000);
      return hit ? { found: true, externalId: hit.item_id, url: this.link(hit.item_id, req.media[0]?.kind === 'image' ? 'photo' : 'video') } : { found: 'unknown' };
    } catch {
      return { found: 'unknown' };
    }
  }

  private me = () => this.api(`/business/get/?${new URLSearchParams({ business_id: this.o.accountId, fields: JSON.stringify(['username']) })}`);
  validateCredentials = (): Promise<boolean> => this.me().then(() => true, (e) => { if (e instanceof ConnectorError && e.kind === 'auth') return false; throw e; });
  healthCheck = (): Promise<boolean> => this.me().then(() => true, () => false);
}
