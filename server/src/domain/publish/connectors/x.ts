// X: sign-in (OAuth 2.0 with PKCE) and posting (API v2). Read against docs.x.com and its OpenAPI 2.175 on 2026-12-27; not yet run on a real account.
// X charges per post (USD 0.015, or 0.20 with a link) from one balance for the whole app: when it is empty, every brand's post waits (unpaid).
import { createHash } from 'node:crypto';
import { config } from '../../../config.ts';
import { withoutLinks } from '../../../platforms/text.ts';
import { CAPABILITIES } from '../capabilities.ts';
import type { ChannelSecret } from '../channel-secrets.ts';
import type { Provider } from '../login/types.ts';
import { call, pause, redact, type Call } from './http.ts';
import { mimeOf, photo, pieces, sizeOf } from './media.ts';
import { postText, sameText } from './meta.ts';
import { ConnectorError, type Connector, type ConnectorErrorKind, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

const API = 'https://api.x.com/2';
const SCOPES = 'tweet.read tweet.write users.read media offline.access';
const DAY = 86_400_000;

/** X says what went wrong in `type`; the status alone does not tell a lost permission from a refused post. */
function kindOf(status: number, body: any): ConnectorErrorKind | null {
  const type = typeof body?.type === 'string' ? body.type : '';
  if (status === 402 || /credits-depleted|spend-cap-reached/.test(type)) return 'unpaid';
  if (/missing-scopes/.test(type)) return 'auth';
  if (/client-forbidden/.test(type)) return 'scope';
  if (/idempotency-(response-unavailable|conflict)/.test(type)) return 'timeout'; // an earlier try with this key is still running, or its answer is gone
  if (status === 403) return 'unsupported'; // the post itself was refused: duplicate content, a video too long, a locked account
  return null;
}
const messageOf = (b: any) => (typeof b?.detail === 'string' ? b.detail : typeof b?.error_description === 'string' ? b.error_description : null);

const basic = () => `Basic ${Buffer.from(`${config.X_CLIENT_ID}:${config.X_CLIENT_SECRET}`).toString('base64')}`;

async function tokens(form: Record<string, string>): Promise<ChannelSecret> {
  const { body } = await call(`${API}/oauth2/token`, {
    who: 'X', method: 'POST', headers: { Authorization: basic() }, form, secrets: [config.X_CLIENT_SECRET, form.code, form.code_verifier, form.refresh_token], messageOf,
    // 400: the code or refresh token is spent. 401 is this server's own key being wrong, which no reconnecting would fix.
    kindOf: (s) => (s === 400 ? 'auth' : s === 401 ? 'server' : null),
  });
  if (typeof body?.access_token !== 'string' || typeof body.refresh_token !== 'string') throw new ConnectorError('server', 'X answered without a login');
  const now = Date.now();
  // The refresh token lasts about six months and works once: renewed monthly, an idle account never runs out.
  return { token: body.access_token, refreshToken: body.refresh_token, expiresAt: new Date(now + (Number(body.expires_in) || 7200) * 1000).toISOString(), renewAt: new Date(now + 30 * DAY).toISOString() };
}

export const x: Provider = {
  id: 'x', name: 'X',
  settings: () => ({ X_CLIENT_ID: config.X_CLIENT_ID, X_CLIENT_SECRET: config.X_CLIENT_SECRET }),
  authorizeUrl: (i) => `https://x.com/i/oauth2/authorize?${new URLSearchParams({
    response_type: 'code', client_id: config.X_CLIENT_ID!, redirect_uri: i.redirectUri, scope: SCOPES, state: i.state, code_challenge: i.challenge, code_challenge_method: 'S256',
  }).toString().replaceAll('+', '%20')}`,
  async accounts(i) {
    const secret = await tokens({ grant_type: 'authorization_code', code: i.code, redirect_uri: i.redirectUri, code_verifier: i.verifier });
    const { body } = await call(`${API}/users/me`, { who: 'X', headers: { Authorization: `Bearer ${secret.token}` }, secrets: [secret.token], kindOf, messageOf });
    const u = body?.data;
    if (typeof u?.id !== 'string' || typeof u.username !== 'string') throw new ConnectorError('server', 'X answered without the account');
    return [{ platform: 'x', externalId: u.id, name: u.username, link: `https://x.com/${encodeURIComponent(u.username)}`, secret }];
  },
  refresh: (old) => {
    if (!old.refreshToken) throw new ConnectorError('auth', 'X gave no way to renew this login');
    return tokens({ grant_type: 'refresh_token', refresh_token: old.refreshToken });
  },
  async revoke(s) {
    // Both, whatever the first one answers.
    const ends = await Promise.allSettled([s.refreshToken, s.token].filter((t) => !!t).map((t) => call(`${API}/oauth2/revoke`, { who: 'X', method: 'POST', headers: { Authorization: basic() }, form: { token: t! }, secrets: [t, config.X_CLIENT_SECRET] })));
    for (const e of ends) if (e.status === 'rejected') throw e.reason;
  },
};

const CHUNK = 4 * 1024 * 1024;
const UPLOAD_MS = 10 * 60_000;

export class XConnector implements Connector {
  readonly id = 'x' as const;
  private readonly o: { accountId: string; accountName: string; token: string };
  constructor(o: { accountId: string; accountName: string; token: string }) { this.o = o; }

  listCapabilities = () => CAPABILITIES.x;
  redactLogs = (text: string): string => redact(text, [this.o.token]);

  private api = (path: string, o: Omit<Call, 'who'> = {}) =>
    call(`${API}${path}`, { who: 'X', kindOf, messageOf, ...o, headers: { ...o.headers, Authorization: `Bearer ${this.o.token}` }, secrets: [this.o.token] });
  private link = (id: string) => `https://x.com/${encodeURIComponent(this.o.accountName)}/status/${id}`;

  private async uploadPhoto(key: string): Promise<string> {
    const p = await photo(key, { formats: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 5_000_000 });
    const form = new FormData();
    form.set('media', new Blob([new Uint8Array(p.bytes)], { type: p.mime }), 'photo');
    form.set('media_category', 'tweet_image');
    return this.mediaId((await this.api('/media/upload', { method: 'POST', multipart: form, timeoutSeconds: 60 })).body);
  }

  private mediaId(body: any): string {
    if (typeof body?.data?.id !== 'string') throw new ConnectorError('server', 'X answered without a media id');
    return body.data.id;
  }

  private async uploadVideo(key: string): Promise<string> {
    const total = await sizeOf(key);
    const deadline = Date.now() + UPLOAD_MS;
    const id = this.mediaId((await this.api('/media/upload/initialize', { method: 'POST', json: { media_type: mimeOf(key), total_bytes: total, media_category: 'tweet_video' } })).body);
    for await (const p of pieces(key, total, CHUNK)) {
      if (Date.now() > deadline) throw new ConnectorError('server', 'The video took too long to upload to X');
      const form = new FormData();
      form.set('segment_index', String(p.index));
      form.set('media', new Blob([new Uint8Array(p.bytes)]), 'chunk');
      await this.api(`/media/upload/${id}/append`, { method: 'POST', multipart: form, timeoutSeconds: 60 });
    }
    let info = (await this.api(`/media/upload/${id}/finalize`, { method: 'POST' })).body?.data?.processing_info;
    while (info && info.state !== 'succeeded') {
      if (info.state === 'failed') throw new ConnectorError('unsupported', `X could not process the video${typeof info.error?.message === 'string' ? `: ${info.error.message}` : ''}`);
      if (Date.now() > deadline) throw new ConnectorError('server', 'X was still processing the video after 10 minutes');
      await pause(Math.min(Math.max(Number(info.check_after_secs) || 5, 1), 30) * 1000);
      info = (await this.api(`/media/upload?command=STATUS&media_id=${id}`)).body?.data?.processing_info;
    }
    return id;
  }

  // Only POST /tweets makes the post. The key is sent, but X says it may ignore it, so an unknown outcome is still never sent again.
  async publish(req: PublishRequest, idempotencyKey: string): Promise<PublishResult> {
    const ids: string[] = [];
    for (const m of req.media) ids.push(m.kind === 'video' ? await this.uploadVideo(m.key) : await this.uploadPhoto(m.key));
    const json = { text: postText(req), ...(ids.length ? { media: { media_ids: ids } } : {}) };
    // The body is part of the key: a retry uploads its files again, and X refuses one key with two bodies.
    const key = `${idempotencyKey}-${createHash('sha256').update(JSON.stringify(json)).digest('hex').slice(0, 16)}`;
    const { body } = await this.api('/tweets', { method: 'POST', final: true, headers: { 'Idempotency-Key': key }, json });
    const id = body?.data?.id;
    if (typeof id !== 'string') throw new ConnectorError('timeout', 'X answered without the post');
    return { status: 'published', externalId: id, url: this.link(id) };
  }

  /** Looks for the text among the account's posts of the last two hours. X rewrites links, so they are left out of the comparison. Never "not found". */
  async reconcile(_key: string, req: PublishRequest): Promise<Reconciled> {
    try {
      const q = new URLSearchParams({ start_time: new Date(Date.now() - 2 * 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z'), max_results: '5', exclude: 'retweets', 'tweet.fields': 'created_at' });
      const { body } = await this.api(`/users/${this.o.accountId}/tweets?${q}`);
      const plain = (s: string) => withoutLinks(s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
      const sent = plain(postText(req));
      const hit = (Array.isArray(body?.data) ? body.data : []).find((p: any) => typeof p?.id === 'string' && typeof p.text === 'string' && sameText(plain(p.text), sent));
      return hit ? { found: true, externalId: hit.id, url: this.link(hit.id) } : { found: 'unknown' };
    } catch {
      return { found: 'unknown' };
    }
  }

  private me = () => this.api('/users/me');
  validateCredentials = (): Promise<boolean> => this.me().then(() => true, (e) => { if (e instanceof ConnectorError && e.kind === 'auth') return false; throw e; });
  healthCheck = (): Promise<boolean> => this.me().then(() => true, () => false);
}
