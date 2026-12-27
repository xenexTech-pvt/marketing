// LinkedIn: sign-in and posting (Posts API) for a person's profile and, once LinkedIn has approved the app for the Community Management API,
// for company Pages. Read against learn.microsoft.com/linkedin on 2026-12-27; not yet run on a real account.
// Two apps, one at a time: a self-serve one ("Share on LinkedIn" and "Sign In with OpenID Connect") reaches profiles only; LINKEDIN_PAGES=true
// says the id and secret are the Community Management app's. LinkedIn refuses the whole sign-in if one scope is not the app's.
import { config } from '../../../config.ts';
import { CAPABILITIES } from '../capabilities.ts';
import type { ChannelSecret } from '../channel-secrets.ts';
import type { Account, Provider } from '../login/types.ts';
import { call, pause, redact, SEND_MS, type Call } from './http.ts';
import { photo, piece, sizeOf } from './media.ts';
import { postText, sameText } from './meta.ts';
import { ConnectorError, type Connector, type ConnectorErrorKind, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

const REST = 'https://api.linkedin.com/rest';
/** The latest version; LinkedIn ends it on 2027-11-16 (then every call answers 426). */
const VERSION = '202611';
const DAY = 86_400_000;
const PROFILE_SCOPES = 'openid profile w_member_social';
// Always the same set: asking for another one ends the person's earlier logins.
const PAGE_SCOPES = 'r_basicprofile w_member_social rw_organization_admin r_organization_social w_organization_social';
const MAY_POST = ['ADMINISTRATOR', 'CONTENT_ADMINISTRATOR'];

const messageOf = (b: any) => {
  if (/DUPLICATE_POST|is a duplicate of/i.test(JSON.stringify(b ?? ''))) return 'it says this repeats a recent post. Look at the account before posting it again';
  return typeof b?.message === 'string' ? b.message : typeof b?.error_description === 'string' ? b.error_description : null;
};
const kindOf = (status: number): ConnectorErrorKind | null => (status === 409 ? 'server' : null);
const headers = (token: string) => ({ Authorization: `Bearer ${token}`, 'Linkedin-Version': VERSION, 'X-Restli-Protocol-Version': '2.0.0' });

async function token(form: Record<string, string>): Promise<{ secret: ChannelSecret; endsAt: string }> {
  const { body } = await call('https://www.linkedin.com/oauth/v2/accessToken', {
    who: 'LinkedIn', method: 'POST', messageOf, secrets: [config.LINKEDIN_CLIENT_SECRET, form.code, form.refresh_token],
    form: { client_id: config.LINKEDIN_CLIENT_ID!, client_secret: config.LINKEDIN_CLIENT_SECRET!, ...form }, kindOf: (s) => (s === 400 ? 'auth' : s === 401 ? 'server' : null),
  });
  if (typeof body?.access_token !== 'string') throw new ConnectorError('server', 'LinkedIn answered without a login');
  const now = Date.now();
  const at = (seconds: unknown, fallback: number) => new Date(now + (Number(seconds) || fallback) * 1000).toISOString();
  const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : form.refresh_token;
  const expiresAt = at(body.expires_in, 60 * 86_400);
  // A refresh token keeps the end it had at the sign-in; without one the login ends with the token.
  return {
    secret: { token: body.access_token, expiresAt, ...(refreshToken ? { refreshToken, renewAt: new Date(now + 30 * DAY).toISOString() } : {}) },
    endsAt: refreshToken ? at(body.refresh_token_expires_in, 365 * 86_400) : expiresAt,
  };
}

/** The Pages this person may post to. Names take a call each: the batch lookup is closed to an app on LinkedIn's first tier. */
async function pages(t: string): Promise<{ urn: string; name: string; link: string }[]> {
  const get = async (path: string) => (await call(`${REST}/${path}`, { who: 'LinkedIn', headers: headers(t), secrets: [t], kindOf, messageOf })).body;
  const ids = new Set<string>();
  for (let start = 0; start < 500; start += 100) {
    const { elements = [] } = (await get(`organizationAcls?q=roleAssignee&state=APPROVED&count=100&start=${start}`)) ?? {};
    for (const e of elements) {
      const id = /^urn:li:organization:(\d+)$/.exec(String(e?.organization ?? e?.organizationTarget ?? ''))?.[1];
      if (id && MAY_POST.includes(e.role)) ids.add(id);
    }
    if (elements.length < 100) break;
  }
  const out = [];
  for (const id of ids) {
    // A content admin may post to a Page and not read it: it is offered under its number, not left out.
    const o = await get(`organizations/${id}`).catch((e) => { if (e instanceof ConnectorError && e.kind === 'scope') return { localizedName: `LinkedIn Page ${id}` }; throw e; });
    if (typeof o?.localizedName === 'string') out.push({ urn: `urn:li:organization:${id}`, name: o.localizedName, link: `https://www.linkedin.com/company/${encodeURIComponent(o.vanityName ?? id)}` });
  }
  return out;
}

export const linkedin: Provider = {
  id: 'linkedin', name: 'LinkedIn',
  settings: () => ({ LINKEDIN_CLIENT_ID: config.LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET: config.LINKEDIN_CLIENT_SECRET }),
  authorizeUrl: (i) => `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
    response_type: 'code', client_id: config.LINKEDIN_CLIENT_ID!, redirect_uri: i.redirectUri, state: i.state, scope: config.LINKEDIN_PAGES ? PAGE_SCOPES : PROFILE_SCOPES,
  }).toString().replaceAll('+', '%20')}`,
  async accounts(i) {
    const { secret, endsAt } = await token({ grant_type: 'authorization_code', code: i.code, redirect_uri: i.redirectUri });
    const o = { who: 'LinkedIn', headers: { Authorization: `Bearer ${secret.token}` }, secrets: [secret.token], messageOf };
    const of = (externalId: string, name: string, link: string | null): Account => ({ platform: 'linkedin', externalId, name, link, secret, endsAt });
    if (config.LINKEDIN_PAGES) {
      const { body: me } = await call('https://api.linkedin.com/v2/me', o);
      const name = [me?.localizedFirstName, me?.localizedLastName].filter(Boolean).join(' ');
      const person = typeof me?.id === 'string' && name ? [of(`urn:li:person:${me.id}`, name, me.vanityName ? `https://www.linkedin.com/in/${encodeURIComponent(me.vanityName)}` : null)] : [];
      return [...(await pages(secret.token)).map((p) => of(p.urn, p.name, p.link)), ...person];
    }
    const { body: me } = await call('https://api.linkedin.com/v2/userinfo', o);
    if (typeof me?.sub !== 'string' || typeof me.name !== 'string') throw new ConnectorError('server', 'LinkedIn answered without the profile');
    return [of(`urn:li:person:${me.sub}`, me.name, null)];
  },
  async refresh(old) {
    if (!old.refreshToken) throw new ConnectorError('auth', 'LinkedIn logins last 60 days, and this one has ended');
    return (await token({ grant_type: 'refresh_token', refresh_token: old.refreshToken })).secret;
  },
};

const RESERVED = /[\\|{}@[\]()<>#*_~]/g;
/** Text as LinkedIn's "little text format": every reserved character escaped, since one left bare can cut the post there with no error. A hashtag keeps its #. */
export const littleText = (text: string): string =>
  text.replace(RESERVED, (ch, i: number) => (ch === '#' && (i === 0 || /[\s("'[]/.test(text[i - 1]!)) && /^\p{N}*\p{L}/u.test(text.slice(i + 1)) ? ch : `\\${ch}`));
const plainText = (s: string): string => s.replace(/\{hashtag\|\\?#\|([^}]*)\}/g, '#$1').replace(/\\([\\|{}@[\]()<>#*_~])/g, '$1');


export class LinkedInConnector implements Connector {
  readonly id = 'linkedin' as const;
  private readonly o: { accountId: string; accountName: string; token: string };
  constructor(o: { accountId: string; accountName: string; token: string }) { this.o = o; }

  listCapabilities = () => CAPABILITIES.linkedin;
  redactLogs = (text: string): string => redact(text, [this.o.token]);

  private api = (path: string, o: Omit<Call, 'who'> = {}) =>
    call(`${REST}/${path}`, { who: 'LinkedIn', kindOf, messageOf, ...o, headers: { ...headers(this.o.token), ...o.headers }, secrets: [this.o.token] });
  /** Sends bytes to an address LinkedIn gave for them. A refusal there is about the upload, never about the login. */
  private async put(url: unknown, bytes: Uint8Array, mime: string, signed: boolean): Promise<Headers> {
    if (typeof url !== 'string' || !/^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//.test(url)) throw new ConnectorError('server', 'LinkedIn gave no address to upload to');
    const r = await call(url, { who: 'LinkedIn', method: 'PUT', bytes, timeoutSeconds: 120, headers: { 'Content-Type': mime, ...(signed ? { Authorization: `Bearer ${this.o.token}` } : {}) }, secrets: [this.o.token], kindOf: (s) => (s >= 400 ? 'server' : null) });
    return r.headers;
  }

  private async image(key: string): Promise<string> {
    const p = await photo(key, { formats: ['image/jpeg', 'image/png'], maxBytes: 8_000_000, maxSide: 5000 });
    const { body } = await this.api('images?action=initializeUpload', { method: 'POST', json: { initializeUploadRequest: { owner: this.o.accountId } } });
    const urn = body?.value?.image;
    if (typeof urn !== 'string') throw new ConnectorError('server', 'LinkedIn answered without an image id');
    await this.put(body.value.uploadUrl, p.bytes, p.mime, true);
    for (let n = 0; n < 20; n++) {
      // A login for profiles only may not be allowed to look: then a short wait has to do.
      const s = await this.api(`images/${encodeURIComponent(urn)}`).then((r) => r.body?.status, (e) => { if (e instanceof ConnectorError && e.kind === 'scope') return 'UNSEEN'; throw e; });
      if (s === 'AVAILABLE') return urn;
      if (s === 'PROCESSING_FAILED') throw new ConnectorError('unsupported', 'LinkedIn could not process the photo');
      await pause(3_000);
      if (s === 'UNSEEN') return urn;
    }
    throw new ConnectorError('server', 'LinkedIn was still processing the photo after a minute');
  }

  private async video(key: string, deadline: number): Promise<string> {
    if (!/\.mp4$/i.test(key)) throw new ConnectorError('unsupported', 'LinkedIn takes MP4 videos only');
    const total = await sizeOf(key);
    const { body } = await this.api('videos?action=initializeUpload', { method: 'POST', json: { initializeUploadRequest: { owner: this.o.accountId, fileSizeBytes: total, uploadCaptions: false, uploadThumbnail: false } } });
    const v = body?.value;
    if (typeof v?.video !== 'string' || !Array.isArray(v.uploadInstructions)) throw new ConnectorError('server', 'LinkedIn answered without a video id');
    const parts: string[] = [];
    for (const p of v.uploadInstructions) {
      if (Date.now() > deadline) throw new ConnectorError('server', 'The video took too long to upload to LinkedIn');
      // Cut where LinkedIn says: a part cut elsewhere uploads cleanly and then fails.
      const etag = (await this.put(p.uploadUrl, await piece(key, Number(p.firstByte), Number(p.lastByte)), 'application/octet-stream', false)).get('etag');
      if (!etag) throw new ConnectorError('server', 'LinkedIn did not confirm a part of the video');
      parts.push(etag.replace(/^"|"$/g, ''));
    }
    await this.api('videos?action=finalizeUpload', { method: 'POST', json: { finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken ?? '', uploadedPartIds: parts } } });
    for (;;) {
      const { status, processingFailureReason } = (await this.api(`videos/${encodeURIComponent(v.video)}`)).body ?? {};
      if (status === 'AVAILABLE') return v.video;
      if (status === 'PROCESSING_FAILED') throw new ConnectorError('unsupported', `LinkedIn could not process the video${processingFailureReason ? `: ${processingFailureReason}` : ''}`);
      if (Date.now() > deadline) throw new ConnectorError('server', 'LinkedIn was still processing the video after 12 minutes');
      await pause(10_000);
    }
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const [first] = req.media;
    const deadline = Date.now() + SEND_MS;
    let content: object | undefined;
    if (first?.kind === 'video') content = { media: { id: await this.video(first.key, deadline) } };
    else if (first) {
      const images = [];
      for (const m of req.media) images.push({ id: await this.image(m.key), ...(m.alt ? { altText: m.alt } : {}) });
      content = images.length === 1 ? { media: images[0] } : { multiImage: { images } };
    }
    // Past this the sweep may already have called the job stalled, and a person may be looking: nothing is posted any more.
    if (Date.now() > deadline) throw new ConnectorError('server', 'LinkedIn took too long to take the files');
    const r = await this.api('posts', {
      method: 'POST', final: true,
      json: {
        author: this.o.accountId, commentary: littleText(postText(req)), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(content ? { content } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
      },
    });
    const urn = r.headers.get('x-restli-id');
    if (!urn) throw new ConnectorError('timeout', 'LinkedIn answered without the post');
    return { status: 'published', externalId: urn, url: this.link(urn) };
  }
  private link = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;

  /** Looks for the text among a Page's latest posts. LinkedIn lets no app read a person's posts, so for a profile a person has to look. Never "not found". */
  async reconcile(_key: string, req: PublishRequest): Promise<Reconciled> {
    if (!this.o.accountId.startsWith('urn:li:organization:')) return { found: 'unknown' };
    try {
      const { body } = await this.api(`posts?q=author&author=${encodeURIComponent(this.o.accountId)}&count=10&sortBy=CREATED`, { headers: { 'X-RestLi-Method': 'FINDER' } });
      const sent = postText(req);
      const hit = (Array.isArray(body?.elements) ? body.elements : []).find((p: any) =>
        typeof p?.id === 'string' && typeof p.commentary === 'string' && sameText(plainText(p.commentary), sent) && Date.now() - Number(p.createdAt) < 2 * 3_600_000);
      return hit ? { found: true, externalId: hit.id, url: this.link(hit.id) } : { found: 'unknown' };
    } catch {
      return { found: 'unknown' };
    }
  }

  private me = () => call(`https://api.linkedin.com/v2/${config.LINKEDIN_PAGES ? 'me' : 'userinfo'}`, { who: 'LinkedIn', headers: { Authorization: `Bearer ${this.o.token}` }, secrets: [this.o.token], messageOf });
  validateCredentials = (): Promise<boolean> => this.me().then(() => true, (e) => { if (e instanceof ConnectorError && e.kind === 'auth') return false; throw e; });
  healthCheck = (): Promise<boolean> => this.me().then(() => true, () => false);
}
