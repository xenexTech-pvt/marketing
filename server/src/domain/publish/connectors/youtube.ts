// YouTube: sign-in with Google and a video upload (Data API v3, resumable). Read against developers.google.com on 2026-12-27; not yet run on a real channel.
// 100 uploads a day for the whole Google project, shared by every brand. The channel's owner must connect it: Google gives a person invited
// in YouTube Studio no API access to the channel.
import { config } from '../../../config.ts';
import { YOUTUBE_TITLE_MAX } from '../../../platforms/options.ts';
import { CAPABILITIES } from '../capabilities.ts';
import type { ChannelSecret } from '../channel-secrets.ts';
import type { Provider } from '../login/types.ts';
import { call, pause, redact, type Answer, type Call } from './http.ts';
import { mimeOf, piece, sizeOf } from './media.ts';
import { postText, sameText } from './meta.ts';
import { ConnectorError, type Connector, type ConnectorErrorKind, type PublishRequest, type PublishResult, type Reconciled } from './types.ts';

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=true';
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
const DAY = 86_400_000;

const reasonOf = (b: any): string => (typeof b?.error?.errors?.[0]?.reason === 'string' ? b.error.errors[0].reason : '');
const dailyLimit = (b: any): boolean => /PerDay/i.test(JSON.stringify(b?.error?.details ?? '')) || ['quotaExceeded', 'dailyLimitExceeded'].includes(reasonOf(b));

function kindOf(status: number, body: any): ConnectorErrorKind | null {
  const reason = reasonOf(body);
  if (dailyLimit(body) || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || reason === 'uploadLimitExceeded') return 'rate_limited';
  if (reason === 'insufficientPermissions' || reason === 'youtubeSignupRequired') return 'auth';
  return status === 400 ? 'unsupported' : null;
}
const messageOf = (b: any) => (typeof b?.error?.message === 'string' ? b.error.message.replace(/<[^>]*>/g, '') : typeof b?.error_description === 'string' ? b.error_description : null);
/** Google's day starts at midnight Pacific time: 08:00 UTC in winter, an hour earlier in summer, so 08:00 is never too soon. */
function untilReset(now: number): number {
  const d = new Date(now);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8, 5);
  return Math.ceil(((at > now ? at : at + DAY) - now) / 1000);
}

async function token(form: Record<string, string>): Promise<{ secret: ChannelSecret; scope: string }> {
  const { body } = await call('https://oauth2.googleapis.com/token', {
    who: 'Google', method: 'POST', messageOf, secrets: [config.YOUTUBE_CLIENT_SECRET, form.code, form.refresh_token, form.code_verifier],
    form: { client_id: config.YOUTUBE_CLIENT_ID!, client_secret: config.YOUTUBE_CLIENT_SECRET!, ...form },
    kindOf: (s, b) => (b?.error === 'invalid_grant' ? 'auth' : s === 401 ? 'server' : null), // 401: this server's own key is wrong
  });
  if (typeof body?.access_token !== 'string') throw new ConnectorError('server', 'Google answered without a login');
  const now = Date.now();
  return {
    scope: String(body.scope ?? ''),
    // A renewal carries no refresh token: the old one stays good. It ends after six months unused, so it is used monthly.
    secret: {
      token: body.access_token, refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : form.refresh_token,
      expiresAt: new Date(now + (Number(body.expires_in) || 3600) * 1000).toISOString(), renewAt: new Date(now + 30 * DAY).toISOString(),
    },
  };
}

export const youtube: Provider = {
  id: 'youtube', name: 'YouTube',
  settings: () => ({ YOUTUBE_CLIENT_ID: config.YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET: config.YOUTUBE_CLIENT_SECRET }),
  authorizeUrl: (i) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: config.YOUTUBE_CLIENT_ID!, redirect_uri: i.redirectUri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline',
    prompt: 'select_account consent', state: i.state, code_challenge: i.challenge, code_challenge_method: 'S256',
  })}`,
  async accounts(i) {
    const { secret, scope } = await token({ grant_type: 'authorization_code', code: i.code, redirect_uri: i.redirectUri, code_verifier: i.verifier });
    if (SCOPES.some((s) => !scope.split(' ').includes(s))) throw new ConnectorError('scope', 'tick every box on Google\'s permission page, then connect again');
    if (!secret.refreshToken) throw new ConnectorError('auth', 'Google gave no lasting login: connect again');
    const { body } = await call(`${API}/channels?part=snippet&mine=true`, { who: 'YouTube', headers: { Authorization: `Bearer ${secret.token}` }, secrets: [secret.token], kindOf, messageOf });
    return (Array.isArray(body?.items) ? body.items : []).filter((c: any) => typeof c?.id === 'string' && typeof c.snippet?.title === 'string')
      .map((c: any) => ({ platform: 'youtube' as const, externalId: c.id, name: c.snippet.title, link: `https://www.youtube.com/channel/${encodeURIComponent(c.id)}`, secret }));
  },
  async refresh(old) {
    if (!old.refreshToken) throw new ConnectorError('auth', 'Google gave no way to renew this login');
    return (await token({ grant_type: 'refresh_token', refresh_token: old.refreshToken })).secret;
  },
  async revoke(s) {
    const t = s.refreshToken ?? s.token;
    await call('https://oauth2.googleapis.com/revoke', { who: 'Google', method: 'POST', form: { token: t }, secrets: [t] });
  },
};

const CHUNK = 8 * 1024 * 1024; // a multiple of 256 KiB, as the protocol asks
const UPLOAD_MS = 11 * 60_000;
/** YouTube takes neither < nor > in a title or a description. */
const clean = (s: string) => s.replace(/[<>]/g, '');
/** At most 100 UTF-16 units, never half a character. */
function cutTitle(line: string): string {
  let out = '';
  for (const ch of line) { if (out.length + ch.length > YOUTUBE_TITLE_MAX) break; out += ch; }
  return out.trim();
}
export const titleOf = (req: PublishRequest): string =>
  clean(req.options?.youtube?.title.trim() || cutTitle(req.caption.trim().split('\n')[0] ?? ''));

export class YouTubeConnector implements Connector {
  readonly id = 'youtube' as const;
  private readonly o: { accountId: string; accountName: string; token: string };
  constructor(o: { accountId: string; accountName: string; token: string }) { this.o = o; }

  listCapabilities = () => CAPABILITIES.youtube;
  redactLogs = (text: string): string => redact(text, [this.o.token]);

  private async api(url: string, o: Omit<Call, 'who'> = {}): Promise<Answer> {
    try {
      return await call(url, { who: 'YouTube', kindOf, messageOf, ...o, headers: { ...o.headers, Authorization: `Bearer ${this.o.token}` }, secrets: [this.o.token] });
    } catch (e) {
      // Without a wait of its own, a limit on the day is over at the next reset, not in a minute.
      if (e instanceof ConnectorError && e.kind === 'rate_limited' && !e.retryAfterSeconds) throw new ConnectorError('rate_limited', e.message, untilReset(Date.now()));
      throw e;
    }
  }
  private link = (id: string) => `https://www.youtube.com/watch?v=${id}`;

  async publish(req: PublishRequest): Promise<PublishResult> {
    const video = req.media[0];
    if (video?.kind !== 'video') throw new ConnectorError('unsupported', 'YouTube takes a video, not photos');
    const title = titleOf(req);
    if (!title) throw new ConnectorError('unsupported', 'YouTube needs a title');
    const wanted = req.options?.youtube?.visibility ?? 'public';
    const total = await sizeOf(video.key);
    const mime = mimeOf(video.key);
    const started = await this.api(UPLOAD, {
      method: 'POST', headers: { 'X-Upload-Content-Length': String(total), 'X-Upload-Content-Type': mime },
      json: {
        snippet: { title, description: clean(postText(req)) },
        // Only a person can answer YouTube's question about kids: with no answer nothing is declared, and YouTube asks the channel.
        status: { privacyStatus: wanted, ...(req.options?.youtube ? { selfDeclaredMadeForKids: req.options.youtube.madeForKids } : {}) },
      },
    });
    const session = started.headers.get('location');
    if (!session || new URL(session).hostname !== 'www.googleapis.com') throw new ConnectorError('server', 'YouTube did not open an upload');
    return this.done(await this.upload(session, video.key, mime, total), wanted);
  }

  /**
   * Sends the file piece by piece. After any break the session itself says how much arrived, or that the video is already made, so nothing is
   * sent as a second video. Once the last piece may have arrived, no ending may lead to a new upload: every one is an unknown outcome.
   */
  private async upload(session: string, key: string, mime: string, total: number): Promise<any> {
    const deadline = Date.now() + UPLOAD_MS;
    let from = 0;
    let breaks = 0;
    let mayExist = false;
    const ending = (e: unknown) => (mayExist ? new ConnectorError('timeout', 'YouTube stopped answering; the video may have been made') : e);
    const ask = () => this.api(session, { method: 'PUT', accept: [308], headers: { 'Content-Range': `bytes */${total}` } });
    for (;;) {
      if (Date.now() > deadline) throw ending(new ConnectorError('server', 'The upload to YouTube took too long'));
      const to = Math.min(from + CHUNK, total) - 1;
      let r: Answer;
      try {
        const bytes = from < total ? await piece(key, from, to) : null;
        r = bytes ? await this.api(session, { method: 'PUT', accept: [308], timeoutSeconds: 120, headers: { 'Content-Type': mime, 'Content-Range': `bytes ${from}-${to}/${total}` }, bytes }) : await ask();
      } catch (e) {
        const away = e instanceof ConnectorError && e.kind === 'server';
        if (away && to === total - 1) mayExist = true;
        if (!away || ++breaks > 6) throw ending(e);
        await pause(Math.min(2 ** breaks, 30) * 1000);
        try {
          r = await ask();
        } catch (again) {
          if (again instanceof ConnectorError && again.kind === 'server') continue; // still away: the same piece is tried again, in the same session
          throw ending(again);
        }
      }
      if (r.status !== 308) return r.body;
      const got = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? '');
      from = got ? Number(got[1]) + 1 : 0;
    }
  }

  private done(body: any, wanted: string): PublishResult {
    if (typeof body?.id !== 'string') throw new ConnectorError('timeout', 'YouTube answered without the video');
    if (body.status?.privacyStatus && body.status.privacyStatus !== wanted)
      throw new ConnectorError('altered', `YouTube took the video but made it ${body.status.privacyStatus}, not ${wanted}. Change it in YouTube Studio: ${this.link(body.id)}`);
    return { status: 'published', externalId: body.id, url: this.link(body.id) };
  }

  /** Looks for the title among the channel's latest uploads of the last two hours. Never "not found": how soon a new video is listed is not promised. */
  async reconcile(_key: string, req: PublishRequest): Promise<Reconciled> {
    try {
      const { body } = await this.api(`${API}/playlistItems?part=snippet,contentDetails&maxResults=10&playlistId=${encodeURIComponent(this.o.accountId.replace(/^UC/, 'UU'))}`);
      const title = titleOf(req);
      const hit = (Array.isArray(body?.items) ? body.items : []).find((v: any) =>
        typeof v?.contentDetails?.videoId === 'string' && sameText(String(v.snippet?.title ?? ''), title) && Date.now() - Date.parse(v.snippet?.publishedAt) < 2 * 3_600_000);
      return hit ? { found: true, externalId: hit.contentDetails.videoId, url: this.link(hit.contentDetails.videoId) } : { found: 'unknown' };
    } catch {
      return { found: 'unknown' };
    }
  }

  private me = () => this.api(`${API}/channels?part=id&mine=true`);
  validateCredentials = (): Promise<boolean> => this.me().then(() => true, (e) => { if (e instanceof ConnectorError && e.kind === 'auth') return false; throw e; });
  healthCheck = (): Promise<boolean> => this.me().then(() => true, () => false);
}
