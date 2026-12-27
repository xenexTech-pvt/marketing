// TikTok, LinkedIn, YouTube, X and Threads against stand-ins that answer as each platform's documentation says (read 2026-12-27). What matters most:
// nothing is sent twice, a lost answer is never taken for a failure, and no token reaches a message.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const files: Record<string, Uint8Array> = {};
vi.mock('../../../storage/index.ts', () => ({
  presignDownload: vi.fn(async (key: string, seconds?: number) => `https://files.example/${key}?s=${seconds}`),
  getObject: vi.fn(async (key: string) => files[key]!),
  getObjectRange: vi.fn(async (key: string, from: number, to: number) => files[key]!.slice(from, to + 1)),
  objectSize: vi.fn(async (key: string) => files[key]!.byteLength),
  putObject: vi.fn(async (key: string, bytes: Uint8Array) => { files[key] = bytes; }),
}));

import sharp from 'sharp';
import { config } from '../../../config.ts';
import { lengthOn, xLength } from '../../../platforms/text.ts';
import { testHttp } from './http.ts';
import { connectorFor } from './index.ts';
import { linkedin, littleText } from './linkedin.ts';
import { threads } from './threads.ts';
import { tiktok } from './tiktok.ts';
import { ConnectorError, type Connector, type PublishRequest } from './types.ts';
import { x } from './x.ts';
import { titleOf, youtube } from './youtube.ts';

const TOKEN = 'platform-token-secret-1';
type Call = { method: string; url: URL; path: string; headers: Headers; json: any; form: Record<string, string>; multipart: FormData | null; bytes: number };
type Answer = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;
let calls: Call[];
let handle: (c: Call) => Answer | undefined;
const saved = { ...config };
const lost = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

beforeEach(async () => {
  calls = [];
  for (const k of Object.keys(files)) delete files[k];
  files['p.png'] = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#335577' } }).png().toBuffer();
  files['p.webp'] = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#335577' } }).webp().toBuffer();
  files['v.mp4'] = new Uint8Array(20 * 1024 * 1024).fill(7);
  vi.setSystemTime(new Date('2026-12-28T06:00:00Z'));
  testHttp.sleep = async (ms) => { vi.setSystemTime(Date.now() + ms); };
  testHttp.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body;
    const text = typeof body === 'string' ? body : '';
    const c: Call = {
      method: init?.method ?? 'GET', url, path: url.pathname, headers: new Headers(init?.headers), json: text.startsWith('{') ? JSON.parse(text) : null,
      form: text && !text.startsWith('{') ? Object.fromEntries(new URLSearchParams(text)) : {}, multipart: body instanceof FormData ? body : null, bytes: body instanceof Uint8Array ? body.byteLength : 0,
    };
    calls.push(c);
    const a = handle(c) ?? { status: 404, body: { message: `unexpected ${c.method} ${c.path}` } };
    if (a instanceof Error) throw a;
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status ?? 200, headers: a.headers });
  }) as typeof fetch;
  Object.assign(config, {
    PUBLIC_URL: 'https://prachaar.example', X_CLIENT_ID: 'x-id', X_CLIENT_SECRET: 'x-secret-value', LINKEDIN_CLIENT_ID: 'li-id', LINKEDIN_CLIENT_SECRET: 'li-secret-value', LINKEDIN_PAGES: false,
    YOUTUBE_CLIENT_ID: 'yt-id', YOUTUBE_CLIENT_SECRET: 'yt-secret-value', THREADS_APP_ID: 'th-id', THREADS_APP_SECRET: 'th-secret-value',
    TIKTOK_APP_ID: 'tt-id', TIKTOK_APP_SECRET: 'tt-secret-value', TIKTOK_AUTHORIZE_URL: 'https://www.tiktok.com/v2/auth/authorize?client_key=tt-id&scope=user.info.basic,video.publish&response_type=code&redirect_uri=old',
  });
});
afterEach(() => { testHttp.fetch = undefined; testHttp.sleep = undefined; Object.assign(config, saved); vi.useRealTimers(); });

const make = (platform: 'tiktok' | 'linkedin' | 'youtube' | 'x' | 'threads', externalId: string): Connector =>
  connectorFor({ mode: 'api', connector: platform, platform, externalId, accountName: 'himal' }, { token: TOKEN });
const img = (key = 'p.png', alt?: string) => ({ key, ratio: '1:1', kind: 'image' as const, ...(alt ? { alt } : {}) });
const vid = () => ({ key: 'v.mp4', ratio: '9:16', kind: 'video' as const });
const req = (platform: string, media: PublishRequest['media'], o: Partial<PublishRequest> = {}): PublishRequest => ({ platform, accountName: 'himal', caption: 'Dashain offer, Rs 500 off', hashtags: ['#nepal'], media, ...o });
const kind = (p: Promise<unknown>) => p.then(() => 'sent', (e) => { expect(e).toBeInstanceOf(ConnectorError); expect((e as Error).message).not.toContain(TOKEN); return (e as ConnectorError).kind; });
const at = (path: string, method?: string) => calls.filter((c) => c.path === path && (!method || c.method === method));

describe('X', () => {
  const upload = (c: Call): Answer | undefined => {
    if (c.path === '/2/media/upload' && c.method === 'POST') return { body: { data: { id: 'm1' } } };
    if (c.path === '/2/media/upload/initialize') return { body: { data: { id: 'm2' } } };
    if (c.path === '/2/media/upload/m2/append') return { body: { data: {} } };
    if (c.path === '/2/media/upload/m2/finalize') return { body: { data: { id: 'm2', processing_info: { state: 'pending', check_after_secs: 2 } } } };
    if (c.path === '/2/media/upload') return { body: { data: { processing_info: { state: 'succeeded' } } } };
    return undefined;
  };
  it('posts photos, and a video in pieces that add up to the file', async () => {
    handle = (c) => upload(c) ?? (c.path === '/2/tweets' ? { status: 201, body: { data: { id: '99' } } } : undefined);
    expect(await make('x', 'u1').publish(req('x', [img(), img('p.webp')]), 'key-1')).toEqual({ status: 'published', externalId: '99', url: 'https://x.com/himal/status/99' });
    expect(at('/2/tweets')[0]!.json).toEqual({ text: 'Dashain offer, Rs 500 off\n\n#nepal', media: { media_ids: ['m1', 'm1'] } });
    expect(at('/2/tweets')[0]!.headers.get('idempotency-key')).toMatch(/^key-1-[0-9a-f]{16}$/);
    calls = [];
    await make('x', 'u1').publish(req('x', [vid()]), 'key-2');
    const pieces = at('/2/media/upload/m2/append').map((c) => (c.multipart!.get('media') as Blob).size);
    expect(pieces.reduce((a, b) => a + b)).toBe(files['v.mp4']!.byteLength);
    expect(at('/2/media/upload/m2/append').map((c) => c.multipart!.get('segment_index'))).toEqual(['0', '1', '2', '3', '4']);
  });
  it('tells apart an empty balance, a refused post, a dead login, a rate limit and a lost answer', async () => {
    const answer = async (a: Answer) => { handle = () => a; return kind(make('x', 'u1').publish(req('x', []), 'k')); };
    expect(await answer({ status: 402, body: { type: 'https://api.x.com/2/problems/credits-depleted', detail: 'credits depleted' } })).toBe('unpaid');
    expect(await answer({ status: 403, body: { type: 'about:blank', detail: 'You are not allowed to create a Tweet with duplicate content.' } })).toBe('unsupported');
    expect(await answer({ status: 401, body: { type: 'about:blank', detail: `Unauthorized ${TOKEN}` } })).toBe('auth');
    expect(await answer({ status: 429, body: {}, headers: { 'retry-after': '42' } })).toBe('rate_limited');
    for (const a of [{ status: 503, body: {} }, lost()]) expect(await answer(a)).toBe('timeout');
  });
  it('settles a lost answer from the timeline, with links left out of the comparison, and never says "not there"', async () => {
    handle = () => ({ body: { data: [{ id: '7', text: 'See https://t.co/abc &amp; come' }] } });
    expect(await make('x', 'u1').reconcile('k', req('x', [], { caption: 'See https://brand.com.np/offer & come', hashtags: [] }))).toEqual({ found: true, externalId: '7', url: 'https://x.com/himal/status/7' });
    expect(await make('x', 'u1').reconcile('k', req('x', [], { caption: 'Another post' }))).toEqual({ found: 'unknown' });
  });
  it('signs in with PKCE, and keeps the new refresh token each time', async () => {
    const url = new URL(x.authorizeUrl({ redirectUri: 'https://prachaar.example/cb', state: 's', challenge: 'ch' }));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ code_challenge: 'ch', code_challenge_method: 'S256', scope: 'tweet.read tweet.write users.read media offline.access' });
    handle = (c) => (c.path === '/2/oauth2/token' ? { body: { access_token: 'a1', refresh_token: 'r-new', expires_in: 7200 } } : { body: { data: { id: 'u1', username: 'himal' } } });
    expect(await x.accounts({ code: 'c', redirectUri: 'https://prachaar.example/cb', verifier: 'v' })).toMatchObject([{ platform: 'x', externalId: 'u1', name: 'himal', secret: { token: 'a1', refreshToken: 'r-new', expiresAt: '2026-12-28T08:00:00.000Z' } }]);
    expect(calls[0]!.form).toMatchObject({ code_verifier: 'v', grant_type: 'authorization_code' });
    handle = () => ({ status: 400, body: { error: 'invalid_grant' } });
    expect(await kind(x.refresh!({ token: 'a', refreshToken: 'r' }))).toBe('auth');
    handle = () => ({ status: 401, body: {} }); // this server's own key is wrong: no account should be told to reconnect
    expect(await kind(x.refresh!({ token: 'a', refreshToken: 'r' }))).toBe('server');
  });
  it('counts as Threads does: an emoji by its bytes, Nepali by its letters', () => {
    expect(['नेपाल', '😀', 'It’s'].map((s) => lengthOn('threads', s))).toEqual([5, 4, 4]);
  });
  it('treats a send X says is still running as unknown', async () => {
    handle = () => ({ status: 409, body: { type: 'https://api.x.com/2/problems/idempotency-conflict', detail: 'in progress' } });
    expect(await kind(make('x', 'u1').publish(req('x', []), 'k'))).toBe('timeout');
  });
  it('counts as X does', () => {
    expect([['नेपाल', 5], ['नमस्ते नेपाल।', 13], ['hi 😀', 5], ['see https://example.com/a/very/long/path', 27], ['brand.com', 23], ['Rs. 500', 7], ['₹', 2]].map(([t]) => xLength(t as string))).toEqual([5, 13, 5, 27, 23, 7, 2]);
  });
});

describe('YouTube', () => {
  const session = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc';
  const total = 20 * 1024 * 1024;
  const start = (c: Call): Answer | undefined => (c.method === 'POST' ? { headers: { location: session } } : undefined);
  const range = (c: Call) => c.headers.get('content-range')!;
  const done = { status: 201, body: { id: 'vid1', status: { privacyStatus: 'public' } } };
  /** A session that stores what it is given and answers as Google's does. */
  function store(breakAt?: number) {
    let have = 0;
    let broke = false;
    return (c: Call): Answer | undefined => {
      if (c.method !== 'PUT') return start(c);
      const m = /bytes (\d+)-(\d+)\//.exec(range(c));
      if (m) { expect(Number(m[1])).toBe(have); have = Number(m[2]) + 1; expect(c.bytes).toBe(Number(m[2]) - Number(m[1]) + 1); }
      if (m && breakAt !== undefined && have >= breakAt && !broke) { broke = true; return lost(); }
      return have >= total ? done : { status: 308, headers: have ? { range: `bytes=0-${have - 1}` } : {} };
    };
  }
  const options = { youtube: { title: 'Dashain <offer>', visibility: 'public' as const, madeForKids: true } };

  it('uploads in pieces, publicly, with the title and the answer about kids', async () => {
    handle = store();
    expect(await make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k')).toEqual({ status: 'published', externalId: 'vid1', url: 'https://www.youtube.com/watch?v=vid1' });
    expect(calls[0]!.json).toEqual({ snippet: { title: 'Dashain offer', description: 'Dashain offer, Rs 500 off\n\n#nepal' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: true } });
    expect(calls.filter((c) => c.method === 'PUT').map(range)).toEqual([`bytes 0-8388607/${total}`, `bytes 8388608-16777215/${total}`, `bytes 16777216-20971519/${total}`]);
  });
  it('after a break asks the upload what arrived: it goes on from there, and a finished one is never sent again', async () => {
    handle = store(8 * 1024 * 1024);
    expect(await make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k')).toMatchObject({ externalId: 'vid1' });
    handle = store(total); // the answer to the very last piece is lost
    calls = [];
    expect(await make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k')).toMatchObject({ externalId: 'vid1' });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
  it('says unknown when the last answer never comes, waits for the next day on the daily limit, and says when a video was kept private', async () => {
    let sent = 0;
    handle = (c) => start(c) ?? (/bytes (\d+)-/.test(range(c)) && ++sent < 3 ? { status: 308, headers: { range: `bytes=0-${sent * 8 * 1024 * 1024 - 1}` } } : lost());
    expect(await kind(make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k'))).toBe('timeout');
    handle = () => ({ status: 429, body: { error: { errors: [{ reason: 'rateLimitExceeded' }], details: [{ metadata: { quota_limit: 'defaultVideoInsertPerDayPerProject' } }] } } });
    await expect(make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k')).rejects.toMatchObject({ kind: 'rate_limited', retryAfterSeconds: expect.any(Number) });
    handle = (c) => start(c) ?? { status: 201, body: { id: 'vid1', status: { privacyStatus: 'private' } } };
    await expect(make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k')).rejects.toMatchObject({ kind: 'altered', message: expect.stringContaining('made it private, not public') });
    expect(await kind(make('youtube', 'UCabc').publish(req('youtube', [img()], { options }), 'k'))).toBe('unsupported');
  });
  it('once the last piece may have arrived, every ending is unknown: a second upload would be a second video', async () => {
    files['v.mp4'] = new Uint8Array(1024 * 1024).fill(7); // one piece, so the first is the last
    const after = (gone: number, then: Answer) => { let puts = 0; return (c: Call): Answer | undefined => start(c) ?? (++puts <= gone ? lost() : then); };
    for (const gone of [1, 2, 3])
      for (const then of [lost(), { status: 429, body: {} }, { status: 401, body: {} }, { status: 404, body: {} }]) {
        handle = after(gone, then);
        expect(await kind(make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k'))).toBe('timeout');
      }
    handle = (c) => start(c) ?? { status: 401, body: {} }; // refused outright: nothing was made
    expect(await kind(make('youtube', 'UCabc').publish(req('youtube', [vid()], { options }), 'k'))).toBe('auth');
  });
  it('says nothing about kids when nobody was asked', async () => {
    handle = store();
    await make('youtube', 'UCabc').publish(req('youtube', [vid()]), 'k');
    expect(calls[0]!.json.status).toEqual({ privacyStatus: 'public' });
  });
  it('uses the first line of the caption when there is no title, and lists the channels of a login that ticked every box', async () => {
    expect(titleOf(req('youtube', [], { caption: `${'x'.repeat(120)}\nmore` }))).toHaveLength(100);
    expect(titleOf(req('youtube', [], { caption: '😀'.repeat(80) })).length).toBeLessThanOrEqual(100);
    const scope = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';
    handle = (c) => (c.path === '/token' ? { body: { access_token: 'a', refresh_token: 'r', expires_in: 3599, scope } } : { body: { items: [{ id: 'UC1', snippet: { title: 'Himal' } }] } });
    expect(await youtube.accounts({ code: 'c', redirectUri: 'u', verifier: 'v' })).toMatchObject([{ externalId: 'UC1', name: 'Himal', secret: { refreshToken: 'r' } }]);
    handle = () => ({ body: { access_token: 'a2', expires_in: 3599, scope } });
    expect(await youtube.refresh!({ token: 'a', refreshToken: 'r' })).toMatchObject({ token: 'a2', refreshToken: 'r' }); // Google sends no new one
    handle = () => ({ body: { access_token: 'a', refresh_token: 'r', scope: scope.split(' ')[0] } });
    expect(await kind(youtube.accounts({ code: 'c', redirectUri: 'u', verifier: 'v' }))).toBe('scope');
  });
});

describe('LinkedIn', () => {
  const ORG = 'urn:li:organization:5';
  const li = (c: Call): Answer | undefined => {
    if (c.url.searchParams.get('action') === 'finalizeUpload') return { body: {} };
    if (c.path === '/rest/images' && c.method === 'POST') return { body: { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/i', image: 'urn:li:image:1' } } };
    if (c.path === '/rest/videos' && c.method === 'POST') return { body: { value: { video: 'urn:li:video:1', uploadToken: '', uploadInstructions: [{ firstByte: 0, lastByte: 4194303, uploadUrl: 'https://www.linkedin.com/dms-uploads/v1' }, { firstByte: 4194304, lastByte: 20971519, uploadUrl: 'https://www.linkedin.com/dms-uploads/v2' }] } } };
    if (c.method === 'PUT') return { headers: { etag: `"tag-${c.path.slice(-2)}"` } };
    if (c.path.startsWith('/rest/images/') || c.path.startsWith('/rest/videos/')) return { body: { status: 'AVAILABLE' } };
    if (c.path === '/rest/posts' && c.method === 'POST') return { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } };
    return undefined;
  };
  it('posts photos with their alt text, and a video cut where LinkedIn says', async () => {
    handle = li;
    expect(await make('linkedin', ORG).publish(req('linkedin', [img('p.png', 'A shawl'), img('p.webp')]), 'k')).toEqual({ status: 'published', externalId: 'urn:li:share:9', url: 'https://www.linkedin.com/feed/update/urn:li:share:9/' });
    expect(at('/rest/posts')[0]!.json).toMatchObject({ author: ORG, visibility: 'PUBLIC', lifecycleState: 'PUBLISHED', content: { multiImage: { images: [{ id: 'urn:li:image:1', altText: 'A shawl' }, { id: 'urn:li:image:1' }] } } });
    calls = [];
    await make('linkedin', ORG).publish(req('linkedin', [vid()]), 'k');
    const parts = calls.filter((c) => c.method === 'PUT');
    expect(parts.map((c) => c.bytes)).toEqual([4194304, 16777216]);
    expect(parts.every((c) => !c.headers.get('authorization'))).toBe(true);
    expect(calls.find((c) => c.url.searchParams.get('action') === 'finalizeUpload')!.json.finalizeUploadRequest.uploadedPartIds).toEqual(['tag-v1', 'tag-v2']);
  });
  it('gives up on a slow video before anything is posted, well before the job counts as stalled', async () => {
    const parts = Array.from({ length: 5 }, (_, i) => ({ firstByte: i * 4194304, lastByte: (i + 1) * 4194304 - 1, uploadUrl: 'https://www.linkedin.com/dms-uploads/v1' }));
    handle = (c) => {
      if (c.method === 'PUT') vi.setSystemTime(Date.now() + 200_000);
      return c.path === '/rest/videos' && c.url.searchParams.get('action') === 'initializeUpload' ? { body: { value: { video: 'urn:li:video:1', uploadInstructions: parts } } } : li(c);
    };
    const began = Date.now();
    expect(await kind(make('linkedin', ORG).publish(req('linkedin', [vid()]), 'k'))).toBe('server');
    expect(at('/rest/posts')).toHaveLength(0);
    expect(Date.now() - began).toBeLessThan(15 * 60_000);
  });
  it('escapes what would cut the post short, and keeps hashtags', () => {
    expect(littleText('Rs 500 (only) #Dashain #नेपाल C# a_b @me')).toBe('Rs 500 \\(only\\) #Dashain #नेपाल C\\# a\\_b \\@me');
  });
  it('takes a lost answer as unknown and looks on a Page, but cannot look on a profile', async () => {
    handle = (c) => (c.path === '/rest/posts' && c.method === 'POST' ? lost() : { body: { elements: [{ id: 'urn:li:share:3', createdAt: Date.now(), commentary: 'Dashain offer, Rs 500 off\n\n{hashtag|\\#|nepal}' }] } });
    expect(await kind(make('linkedin', ORG).publish(req('linkedin', []), 'k'))).toBe('timeout');
    expect(await make('linkedin', ORG).reconcile('k', req('linkedin', []))).toMatchObject({ found: true, externalId: 'urn:li:share:3' });
    calls = [];
    expect(await make('linkedin', 'urn:li:person:x').reconcile('k', req('linkedin', []))).toEqual({ found: 'unknown' });
    expect(calls).toHaveLength(0);
  });
  it('offers the profile with the self-serve app, and the Pages the person may post to with the approved one', async () => {
    expect(new URL(linkedin.authorizeUrl({ redirectUri: 'u', state: 's', challenge: 'c' })).searchParams.get('scope')).toBe('openid profile w_member_social');
    handle = (c) => (c.path.endsWith('/accessToken') ? { body: { access_token: 'a', expires_in: 5184000 } } : { body: { sub: 'p1', name: 'Sita Rai' } });
    expect(await linkedin.accounts({ code: 'c', redirectUri: 'u', verifier: 'v' })).toEqual([{ platform: 'linkedin', externalId: 'urn:li:person:p1', name: 'Sita Rai', link: null, endsAt: '2027-02-26T06:00:00.000Z', secret: { token: 'a', expiresAt: '2027-02-26T06:00:00.000Z' } }]);
    config.LINKEDIN_PAGES = true;
    handle = (c) => {
      if (c.path.endsWith('/accessToken')) return { body: { access_token: 'a', refresh_token: 'r', expires_in: 5184000, refresh_token_expires_in: 31536000 } };
      if (c.path === '/v2/me') return { body: { id: 'p2', localizedFirstName: 'Sita', localizedLastName: 'Rai' } };
      if (c.path === '/rest/organizationAcls') return { body: { elements: [{ role: 'ADMINISTRATOR', organization: ORG }, { role: 'ANALYST', organization: 'urn:li:organization:6' }, { role: 'CONTENT_ADMINISTRATOR', organizationTarget: 'urn:li:organization:7' }] } };
      if (c.path === '/rest/organizations/7') return { status: 403, body: { message: 'ADMIN_ONLY' } }; // a content admin may post, not read the Page
      return { body: { localizedName: 'Unnati', vanityName: 'unnati' } };
    };
    const got = await linkedin.accounts({ code: 'c', redirectUri: 'u', verifier: 'v' });
    expect(got.map((a) => [a.externalId, a.name, a.link])).toEqual([[ORG, 'Unnati', 'https://www.linkedin.com/company/unnati'], ['urn:li:organization:7', 'LinkedIn Page 7', 'https://www.linkedin.com/company/7'], ['urn:li:person:p2', 'Sita Rai', null]]);
    expect(got[0]!.endsAt).toBe('2027-12-28T06:00:00.000Z');
  });
});

describe('TikTok', () => {
  const answers = (status: object) => (c: Call): Answer | undefined => (c.path.endsWith('/publish/') ? { body: { code: 0, data: { share_id: 's1' } } } : c.path.endsWith('/publish/status/') ? { body: { code: 0, data: status } } : undefined);
  const options = { tiktok: { comments: true, duet: false, stitch: true, ownBrand: true, paidPartnership: false } };
  it('posts a video and photos with the person\'s choices, and gives the link', async () => {
    handle = answers({ status: 'PUBLISH_COMPLETE', post_ids: ['7300000000000000001'] });
    expect(await make('tiktok', 'open-1').publish(req('tiktok', [vid()], { options }), 'k')).toEqual({ status: 'published', externalId: '7300000000000000001', url: 'https://www.tiktok.com/@himal/video/7300000000000000001' });
    expect(calls[0]!.json).toMatchObject({ business_id: 'open-1', video_url: 'https://files.example/v.mp4?s=7200', post_info: { caption: 'Dashain offer, Rs 500 off\n\n#nepal', is_brand_organic: true, is_branded_content: false, disable_comment: false, disable_duet: true, disable_stitch: false } });
    expect(calls[0]!.headers.get('access-token')).toBe(TOKEN);
    calls = [];
    await make('tiktok', 'open-1').publish(req('tiktok', [img(), img('p.webp')], { options }), 'k');
    expect(calls[0]!.path).toBe('/open_api/v1.3/business/photo/publish/');
    expect(calls[0]!.json.photo_images).toEqual(['https://files.example/p.png.tt.jpg?s=7200', 'https://files.example/p.webp?s=7200']); // PNG is not taken
  });
  it('sends a phone photo at a size TikTok takes: the short side at most 1080, the long at most 1920', async () => {
    files['phone.jpg'] = await sharp({ create: { width: 3024, height: 4032, channels: 3, background: '#335577' } }).jpeg().toBuffer();
    files['square.jpg'] = await sharp({ create: { width: 1900, height: 1900, channels: 3, background: '#335577' } }).jpeg().toBuffer();
    handle = answers({ status: 'PUBLISH_COMPLETE', post_ids: ['1'] });
    await make('tiktok', 'o').publish(req('tiktok', [img('phone.jpg'), img('square.jpg')]), 'k');
    expect(calls[0]!.json.photo_images[0]).toContain('phone.jpg.tt.jpg');
    for (const [key, w, h] of [['phone.jpg.tt.jpg', 1080, 1440], ['square.jpg.tt.jpg', 1080, 1080]] as const) expect(await sharp(files[key]!).metadata()).toMatchObject({ width: w, height: h });
  });
  it('looks for a lost post only among the last two hours, as a caption may be used every week', async () => {
    const video = (hours: number) => ({ item_id: '5', caption: 'Dashain offer, Rs 500 off #nepal', create_time: String(Math.floor(Date.now() / 1000) - hours * 3600) });
    handle = () => ({ body: { code: 0, data: { videos: [video(168)] } } });
    expect(await make('tiktok', 'o').reconcile('k', req('tiktok', [vid()]))).toEqual({ found: 'unknown' });
    handle = () => ({ body: { code: 0, data: { videos: [video(1)] } } });
    expect(await make('tiktok', 'o').reconcile('k', req('tiktok', [vid()]))).toMatchObject({ found: true, externalId: '5' });
  });
  it('reads a refusal inside a 200, and never sends again what may still go out', async () => {
    handle = () => ({ body: { code: 40105, message: 'Access token is incorrect' } });
    expect(await kind(make('tiktok', 'o').publish(req('tiktok', [vid()]), 'k'))).toBe('auth');
    handle = () => ({ body: { code: 40002, message: 'bad parameter' } });
    expect(await kind(make('tiktok', 'o').publish(req('tiktok', [vid()]), 'k'))).toBe('unsupported');
    handle = answers({ status: 'FAILED', reason: 'spam_risk' });
    expect(await kind(make('tiktok', 'o').publish(req('tiktok', [vid()]), 'k'))).toBe('unsupported');
    handle = answers({ status: 'PROCESSING_DOWNLOAD' });
    calls = [];
    expect(await kind(make('tiktok', 'o').publish(req('tiktok', [vid()]), 'k'))).toBe('timeout');
    expect(at('/open_api/v1.3/business/video/publish/')).toHaveLength(1);
  });
  it('signs in through the address of its app page, always asking which account', async () => {
    const q = new URL(tiktok.authorizeUrl({ redirectUri: 'https://prachaar.example/cb/', state: 's', challenge: 'c' })).searchParams;
    expect([q.get('redirect_uri'), q.get('state'), q.get('disable_auto_auth'), q.get('scope')]).toEqual(['https://prachaar.example/cb/', 's', '1', 'user.info.basic,video.publish']);
    handle = (c) => (c.path.endsWith('/token/') ? { body: { code: 0, data: { access_token: 'a', refresh_token: 'r', open_id: 'open-1', expires_in: 86400, refresh_token_expires_in: 31536000 } } } : { body: { code: 0, data: { username: 'himal' } } });
    expect(await tiktok.accounts({ code: 'c', redirectUri: 'u', verifier: 'v' })).toMatchObject([{ externalId: 'open-1', name: 'himal', endsAt: '2027-12-28T06:00:00.000Z' }]);
  });
});

describe('Threads', () => {
  const th = (o: { publish?: (n: number) => Answer; status?: string } = {}) => {
    let n = 0;
    let c0 = 0;
    return (c: Call): Answer | undefined => {
      if (c.path === '/v1.0/77/threads') return { body: { id: `c${++c0}` } };
      if (c.path === '/v1.0/77/threads_publish') return o.publish?.(++n) ?? { body: { id: 'post1' } };
      if (/^\/v1\.0\/c\d+$/.test(c.path)) return { body: { status: o.status ?? 'FINISHED' } };
      if (c.path === '/v1.0/post1') return { body: { permalink: 'https://www.threads.com/@himal/post/abc' } };
      return undefined;
    };
  };
  it('makes a container, waits, publishes: text, one photo, several', async () => {
    handle = th();
    expect(await make('threads', '77').publish(req('threads', []), 'k')).toEqual({ status: 'published', externalId: 'post1', url: 'https://www.threads.com/@himal/post/abc' });
    expect(at('/v1.0/77/threads')[0]!.form).toEqual({ media_type: 'TEXT', text: 'Dashain offer, Rs 500 off\n\n#nepal' });
    calls = []; handle = th();
    await make('threads', '77').publish(req('threads', [img('p.png', 'A shawl'), img('p.webp')]), 'k');
    const made = at('/v1.0/77/threads').map((c) => c.form);
    expect(made[0]).toMatchObject({ media_type: 'IMAGE', is_carousel_item: 'true', alt_text: 'A shawl' });
    expect(made[1]!.image_url).toContain('p.webp.th.jpg'); // WebP is not taken
    expect(made[2]).toMatchObject({ media_type: 'CAROUSEL', children: 'c1,c2' });
  });
  it('settles a lost answer by asking the same container, and never makes a second one', async () => {
    handle = th({ publish: (n) => (n === 1 ? lost() : { body: { id: 'post1' } }), status: 'PUBLISHED' });
    expect(await make('threads', '77').publish(req('threads', []), 'k')).toMatchObject({ externalId: 'post1' });
    expect(at('/v1.0/77/threads')).toHaveLength(1);
    expect(new Set(at('/v1.0/77/threads_publish').map((c) => c.form.creation_id))).toEqual(new Set(['c1']));
    handle = (c) => (c.path.endsWith('threads_publish') ? lost() : at('/v1.0/77/threads_publish').length ? lost() : th()(c));
    calls = [];
    expect(await kind(make('threads', '77').publish(req('threads', []), 'k'))).toBe('timeout');
  });
  it('after a lost answer never ends as a failure that would be sent again', async () => {
    const limit = { status: 400, body: { error: { message: 'limit', code: 4 } } };
    const dead = { status: 401, body: { error: { message: 'dead', code: 190 } } };
    for (const second of [limit, dead]) {
      handle = th({ publish: (n) => (n === 1 ? lost() : second), status: 'PUBLISHED' }); // it is out: only its id is missing
      expect(await make('threads', '77').publish(req('threads', []), 'k')).toMatchObject({ status: 'published', url: 'https://www.threads.com/@himal' });
      handle = th({ publish: (n) => (n === 1 ? lost() : second) }); // not out yet, but the first request may still land
      expect(await kind(make('threads', '77').publish(req('threads', []), 'k'))).toBe('timeout');
    }
    handle = th({ publish: () => limit });
    expect(await kind(make('threads', '77').publish(req('threads', []), 'k'))).toBe('rate_limited'); // refused at once: nothing went out
  });
  it('shrinks a photo over 8 MB, and does not end a login over a passing error', async () => {
    files['big.jpg'] = await sharp(Buffer.from(Array.from({ length: 3000 * 1400 * 3 }, (_, i) => (i * 2654435761) >>> 24)), { raw: { width: 3000, height: 1400, channels: 3 } }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
    files['big.jpg'] = Buffer.concat([files['big.jpg']!, new Uint8Array(Math.max(0, 8_500_000 - files['big.jpg']!.byteLength))]);
    handle = th();
    await make('threads', '77').publish(req('threads', [img('big.jpg')]), 'k');
    expect(at('/v1.0/77/threads')[0]!.form.image_url).toContain('big.jpg.th.jpg');
    expect(files['big.jpg.th.jpg']!.byteLength).toBeLessThanOrEqual(8_000_000);
    handle = () => ({ status: 400, body: { error: { message: 'x', code: 4 } } });
    expect(await kind(threads.refresh!({ token: 'platform-long-token' }))).toBe('rate_limited');
    handle = () => ({ status: 400, body: { error: { message: 'x', code: 190 } } });
    expect(await kind(threads.refresh!({ token: 'platform-long-token' }))).toBe('auth');
  });
  it('waits when the container is not visible yet, and reads a dead login', async () => {
    handle = th({ publish: (n) => (n < 3 ? { status: 400, body: { error: { message: 'x', error_user_msg: 'Media Not Found', code: 24, error_subcode: 4279009 } } } : { body: { id: 'post1' } }) });
    expect(await make('threads', '77').publish(req('threads', []), 'k')).toMatchObject({ externalId: 'post1' });
    handle = () => ({ status: 401, body: { error: { message: 'Invalid OAuth access token', code: 190 } } });
    expect(await kind(make('threads', '77').publish(req('threads', []), 'k'))).toBe('auth');
  });
  it('swaps the code for a login of 60 days, and takes the id from the profile', async () => {
    handle = (c) => (c.path === '/oauth/access_token' ? { body: { access_token: 'short', user_id: 1 } } : c.path === '/access_token' ? { body: { access_token: 'long', expires_in: 5184000 } } : { body: { id: '17841405793187218', username: 'himal' } });
    expect(await threads.accounts({ code: 'abc#_', redirectUri: 'u', verifier: 'v' })).toMatchObject([{ externalId: '17841405793187218', name: 'himal', secret: { token: 'long', expiresAt: '2027-02-26T06:00:00.000Z' } }]);
    expect(calls[0]!.form.code).toBe('abc');
  });
});
