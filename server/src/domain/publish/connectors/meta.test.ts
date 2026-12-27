import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../storage/index.ts', () => ({
  presignDownload: vi.fn(async (key: string) => `https://files.example/${key}?sig=1`),
  getObject: vi.fn(),
  putObject: vi.fn(async () => {}),
}));

import sharp from 'sharp';
import { logger } from '../../../log.ts';
import { getObject, presignDownload, putObject } from '../../../storage/index.ts';
import { GRAPH_VERSION, testGraph } from './graph.ts';
import { connectorFor } from './index.ts';
import { MetaConnector, postText, testMeta } from './meta.ts';
import { ConnectorError, type PublishRequest } from './types.ts';

const TOKEN = 'EAAtoken-secret-123';
const V = `/${GRAPH_VERSION}`;

type Answer = { status: number; body: unknown; headers?: Record<string, string> } | Error;
type Call = { host: string; path: string; method: string; params: Record<string, string>; signal: unknown };
let calls: Call[];
let answers: Answer[];
let slept: number[];

const ok = (body: unknown): Answer => ({ status: 200, body });
const fail = (error: Record<string, unknown>, status = 400): Answer => ({ status, body: { error } });
const answer = (...a: Answer[]) => answers.push(...a);
const timeout = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

beforeEach(async () => {
  calls = [];
  answers = [];
  slept = [];
  // The clock stands still and moves only by the waits, so the 5-minute budget is counted exactly.
  vi.setSystemTime(new Date('2026-12-09T00:00:00Z'));
  testMeta.sleep = async (ms) => {
    slept.push(ms);
    vi.setSystemTime(Date.now() + ms);
  };
  vi.clearAllMocks();
  // A render with a transparent corner, as a PNG.
  vi.mocked(getObject).mockResolvedValue(await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 0.5 } } }).png().toBuffer());
  testGraph.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const params = Object.fromEntries(new URLSearchParams(init?.body ? String(init.body) : url.search));
    calls.push({ host: url.host, path: url.pathname, method: init?.method ?? 'GET', params, signal: init?.signal });
    const next = answers.shift() ?? { status: 500, body: {} };
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status, headers: next.headers });
  }) as typeof fetch;
});
afterEach(() => {
  testGraph.fetch = undefined;
  testMeta.sleep = undefined;
  vi.useRealTimers();
});

const img = (key: string) => ({ key, ratio: '1:1', kind: 'image' as const });
const vid = (key: string) => ({ key, ratio: '9:16', kind: 'video' as const });
const req = (media: PublishRequest['media'] = [], over: Partial<PublishRequest> = {}): PublishRequest =>
  ({ platform: 'facebook', accountName: 'Acme', caption: 'Dashain sale', hashtags: ['#acme', '#sale'], media, ...over });
const fb = () => new MetaConnector({ platform: 'facebook', accountId: 'page1', token: TOKEN });
const kindOf = (p: Promise<unknown>) => p.then(() => 'published', (e) => (e instanceof ConnectorError ? e.kind : 'untyped'));

describe('postText', () => {
  it('puts the hashtags on their own line after a blank one, and leaves a caption without them alone', () => {
    expect(postText(req())).toBe('Dashain sale\n\n#acme #sale');
    expect(postText(req([], { hashtags: [] }))).toBe('Dashain sale');
  });
});

describe('MetaConnector: Facebook publish', () => {
  it('posts text to the Page feed', async () => {
    answer(ok({ id: 'p_1' }), ok({ id: 'p_1', permalink_url: 'https://www.facebook.com/acme/posts/1' }));
    expect(await fb().publish(req(), 'k1')).toEqual({ status: 'published', externalId: 'p_1', url: 'https://www.facebook.com/acme/posts/1' });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ host: 'graph.facebook.com', path: `${V}/page1/feed`, method: 'POST', params: { message: postText(req()), access_token: TOKEN } });
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(calls[1]).toMatchObject({ path: `${V}/p_1`, method: 'GET', params: { fields: 'permalink_url', access_token: TOKEN } });
  });

  it('posts one image as a photo', async () => {
    answer(ok({ id: 'ph_1', post_id: 'page1_9' }), ok({ permalink_url: 'https://www.facebook.com/acme/posts/9' }));
    expect(await fb().publish(req([img('r/1.png')]), 'k1')).toEqual({ status: 'published', externalId: 'page1_9', url: 'https://www.facebook.com/acme/posts/9' });
    expect(calls[0]).toMatchObject({ path: `${V}/page1/photos`, method: 'POST', params: { url: 'https://files.example/r/1.png?sig=1', caption: postText(req()) } });
    expect(calls[0]!.params.published).toBeUndefined();
    expect(calls[1]!.path).toBe(`${V}/page1_9`);
  });

  it('posts 2 to 10 images as one post', async () => {
    answer(ok({ id: 'm1' }), ok({ id: 'm2' }), ok({ id: 'm3' }), ok({ id: 'page1_7' }), ok({ permalink_url: 'https://www.facebook.com/acme/posts/7' }));
    const res = await fb().publish(req([img('r/1.png'), img('r/2.png'), img('r/3.png')]), 'k1');
    expect(res).toEqual({ status: 'published', externalId: 'page1_7', url: 'https://www.facebook.com/acme/posts/7' });
    for (const i of [0, 1, 2]) {
      expect(calls[i]).toMatchObject({ path: `${V}/page1/photos`, method: 'POST', params: { url: `https://files.example/r/${i + 1}.png?sig=1`, published: 'false' } });
    }
    expect(calls[3]).toMatchObject({
      path: `${V}/page1/feed`, method: 'POST',
      params: { message: postText(req()), 'attached_media[0]': '{"media_fbid":"m1"}', 'attached_media[1]': '{"media_fbid":"m2"}', 'attached_media[2]': '{"media_fbid":"m3"}' },
    });
  });

  it('posts one video to graph-video', async () => {
    answer(ok({ id: 'v1' }), ok({ permalink_url: '/acme/videos/v1/' }));
    // The post id, as published_posts (and so reconcile) answers it, not the video's own id.
    expect(await fb().publish(req([vid('r/1.mp4')]), 'k1')).toEqual({ status: 'published', externalId: 'page1_v1', url: 'https://www.facebook.com/acme/videos/v1/' });
    expect(calls[0]).toMatchObject({
      host: 'graph-video.facebook.com', path: `${V}/page1/videos`, method: 'POST',
      params: { file_url: 'https://files.example/r/1.mp4?sig=1', description: postText(req()) },
    });
    expect(calls[1]!.host).toBe('graph.facebook.com');
  });

  it('gives the video upload 120 seconds and every other call 30', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    answer(ok({ id: 'v1' }), ok({}));
    await fb().publish(req([vid('r/1.mp4')]), 'k1');
    expect(spy.mock.calls.map((c) => c[0])).toEqual([120_000, 30_000]);
    answer(timeout());
    await expect(fb().publish(req([vid('r/1.mp4')]), 'k1')).rejects.toMatchObject({ kind: 'timeout', message: expect.stringContaining('within 120 seconds') });
    spy.mockRestore();
  });

  it('refuses video mixed with images', async () => {
    await expect(fb().publish(req([vid('r/1.mp4'), img('r/2.png')]), 'k1')).rejects.toMatchObject({ kind: 'unsupported' });
    expect(calls).toHaveLength(0);
  });

  it('a failed link lookup after posting still answers published', async () => {
    answer(ok({ id: 'p_1' }), fail({ code: 2, message: 'Service temporarily unavailable' }, 500));
    expect(await fb().publish(req(), 'k1')).toEqual({ status: 'published', externalId: 'p_1', url: 'https://www.facebook.com/p_1' });
  });
});

describe('MetaConnector: Facebook errors', () => {
  const three = () => req([img('r/1.png'), img('r/2.png'), img('r/3.png')]);

  it('waits as long as Meta says a rate limit lasts, and leaves the wait to send.ts when it does not say', async () => {
    const usage = JSON.stringify({ '123': [{ type: 'pages', call_count: 100, estimated_time_to_regain_access: 0 }, { type: 'pages', estimated_time_to_regain_access: 12 }] });
    answer({ status: 400, body: { error: { code: 80001, message: 'Too many calls' } }, headers: { 'x-business-use-case-usage': usage } });
    await expect(fb().publish(req(), 'k1')).rejects.toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 720 });
    for (const headers of [undefined, { 'x-business-use-case-usage': 'not json' }]) {
      answer({ status: 400, body: { error: { code: 4, message: 'Too many calls' } }, headers });
      const e = await fb().publish(req(), 'k1').catch((x) => x);
      expect(e).toMatchObject({ kind: 'rate_limited' });
      expect(e.retryAfterSeconds).toBeUndefined();
    }
  });

  it('maps each Graph error', async () => {
    const table: [Answer, string][] = [
      ...[190, 102, 463, 467].map((code): [Answer, string] => [fail({ code, message: 'Session expired' }), 'auth']),
      ...[10, 200, 250, 299].map((code): [Answer, string] => [fail({ code, message: 'Missing permission' }, 403), 'scope']),
      ...[4, 17, 32, 613, 80001, 80005, 80009].map((code): [Answer, string] => [fail({ code, message: 'Too many calls' }), 'rate_limited']),
      [fail({ code: 1, message: 'Unknown' }), 'server'],
      [fail({ code: 2, message: 'Service' }), 'server'],
      [fail({ code: 100, message: 'Try again', is_transient: true }), 'server'],
      [fail({ code: 100, message: 'Oops' }, 503), 'server'],
      [{ status: 502, body: 'Bad gateway' }, 'server'],
      [new TypeError('fetch failed'), 'server'],
      [timeout(), 'server'],
      [fail({ code: 100, message: 'Invalid parameter' }), 'unsupported'],
      [fail({ code: 506, message: 'Duplicate status message' }), 'unsupported'],
    ];
    const got: [Answer, string][] = [];
    for (const [a] of table) {
      answers = [a]; // the first photo of three: nothing is posted yet
      got.push([a, await kindOf(fb().publish(three(), 'k1'))]);
    }
    expect(got).toEqual(table);
  });

  it('a timeout or 5xx on the last call is a timeout, on an earlier call is server', async () => {
    const transient = [fail({ code: 2, message: 'Service' }, 500), new TypeError('fetch failed'), timeout(), fail({ code: 1, message: 'Unknown' }), fail({ code: 100, message: 'x', is_transient: true })];
    for (const a of transient) {
      answers = [a];
      expect(await kindOf(fb().publish(three(), 'k1'))).toBe('server'); // an unpublished photo
      answers = [ok({ id: 'm1' }), a];
      expect(await kindOf(fb().publish(three(), 'k1'))).toBe('server');
      answers = [ok({ id: 'm1' }), ok({ id: 'm2' }), ok({ id: 'm3' }), a];
      expect(await kindOf(fb().publish(three(), 'k1'))).toBe('timeout'); // the feed call that makes the post
      // the one call of every other shape is its last
      for (const media of [[], [img('r/1.png')], [vid('r/1.mp4')]]) {
        answers = [a];
        expect(await kindOf(fb().publish(req(media), 'k1'))).toBe('timeout');
      }
    }
  });

  it('a 2xx without an id is a timeout on the call that makes the post, and server on an unpublished photo', async () => {
    for (const media of [[], [img('r/1.png')], [vid('r/1.mp4')]]) {
      answers = [ok({})];
      expect(await kindOf(fb().publish(req(media), 'k1')), JSON.stringify(media)).toBe('timeout');
    }
    answers = [ok({ id: 'm1' }), ok({ id: 'm2' }), ok({ id: 'm3' }), ok({})];
    expect(await kindOf(fb().publish(three(), 'k1'))).toBe('timeout');
    answers = [ok({ id: 'm1' }), ok({})];
    expect(await kindOf(fb().publish(three(), 'k1'))).toBe('server');
    expect(calls.some((c) => c.path.endsWith('/undefined') || c.path.endsWith('/feed') && c.params['attached_media[1]'] === '{}')).toBe(false);
  });

  it('a plain refusal on the last call stays unsupported', async () => {
    answer(ok({ id: 'm1' }), ok({ id: 'm2' }), ok({ id: 'm3' }), fail({ code: 100, message: 'Invalid parameter' }));
    const e = await fb().publish(three(), 'k1').catch((x) => x);
    expect(e).toBeInstanceOf(ConnectorError);
    expect(e).toMatchObject({ kind: 'unsupported', message: 'Invalid parameter' });
    answers = [fail({ code: 190, message: 'Session expired' })];
    expect(await kindOf(fb().publish(req(), 'k1'))).toBe('auth');
  });

  it('no error message carries the token', async () => {
    const leaks: Answer[] = [fail({ code: 190, message: `Malformed access token ${TOKEN}` }), fail({ code: 100, message: `Bad access_token=${TOKEN}` }), new TypeError(`fetch failed for ?access_token=${TOKEN}`), { status: 502, body: TOKEN }];
    for (const a of leaks) {
      answers = [a];
      const e = await fb().publish(req(), 'k1').catch((x) => x);
      expect(e).toBeInstanceOf(ConnectorError);
      expect(e.message).not.toContain(TOKEN);
      expect(JSON.stringify(e)).not.toContain(TOKEN);
    }
  });
});

describe('MetaConnector: Facebook reconcile', () => {
  it('reconcile finds the post by its text', async () => {
    answer(ok({ data: [
      { id: 'page1_4', message: 'Something else', permalink_url: 'https://www.facebook.com/acme/posts/4' },
      { id: 'page1_3', permalink_url: 'https://www.facebook.com/acme/posts/3' }, // a post without text
      { id: 'page1_5', message: `${postText(req())} ​`, permalink_url: 'https://www.facebook.com/acme/posts/5' },
    ] }));
    expect(await fb().reconcile('k1', req())).toEqual({ found: true, externalId: 'page1_5', url: 'https://www.facebook.com/acme/posts/5' });
    expect(calls[0]).toMatchObject({ path: `${V}/page1/published_posts`, method: 'GET', params: { fields: 'id,message,permalink_url', limit: '25', access_token: TOKEN } });
  });

  it('reconcile matches emoji and Devanagari text', async () => {
    const nepali = req([], { caption: 'दशैंको शुभकामना ❤️ 🙏🏽\nअफर ९० दिन मात्र  ', hashtags: ['#दशैं', '#अफर'] });
    // As Meta may store it: the variation selector dropped, the blank line holding a space, no trailing spaces.
    const stored = 'दशैंको शुभकामना ❤ 🙏🏽\nअफर ९० दिन मात्र\n \n#दशैं #अफर';
    answer(ok({ data: [{ id: 'page1_8', message: stored, permalink_url: 'https://www.facebook.com/acme/posts/8' }] }));
    expect(await fb().reconcile('k1', nepali)).toMatchObject({ found: true, externalId: 'page1_8' });
    // One vowel sign apart is another text.
    answer(ok({ data: [{ id: 'page1_8', message: stored.replace('शुभकामना', 'शुभकामनी'), permalink_url: 'https://www.facebook.com/acme/posts/8' }] }));
    expect(await fb().reconcile('k1', nepali)).toEqual({ found: 'unknown' });
  });

  it('reconcile never says not found', async () => {
    answer(ok({ data: [{ id: 'page1_4', message: 'Something else' }] }));
    expect(await fb().reconcile('k1', req())).toEqual({ found: 'unknown' });
    answer(fail({ code: 2, message: 'Service' }, 500));
    expect(await fb().reconcile('k1', req())).toEqual({ found: 'unknown' });
    answer(new TypeError('fetch failed'));
    expect(await fb().reconcile('k1', req())).toEqual({ found: 'unknown' });
    answer(ok({}));
    expect(await fb().reconcile('k1', req())).toEqual({ found: 'unknown' });
  });
});

const ig = () => new MetaConnector({ platform: 'instagram', accountId: 'ig1', token: TOKEN });
const igReq = (media: PublishRequest['media'] = []) => req(media, { platform: 'instagram' });
const signed = (key: string) => `https://files.example/${key}?sig=1`;

describe('MetaConnector: Instagram publish', () => {
  it('posts one image as a container, waits for it to finish, then publishes it', async () => {
    answer(ok({ id: 'c1' }), ok({ status_code: 'IN_PROGRESS' }), ok({ status_code: 'FINISHED' }), ok({ id: 'm1' }), ok({ id: 'm1', permalink: 'https://www.instagram.com/p/AbC1/' }));
    expect(await ig().publish(igReq([img('r/1.png')]), 'k1')).toEqual({ status: 'published', externalId: 'm1', url: 'https://www.instagram.com/p/AbC1/' });
    expect(calls).toHaveLength(5);
    expect(calls[0]).toMatchObject({ host: 'graph.facebook.com', path: `${V}/ig1/media`, method: 'POST', params: { image_url: signed('r/1.png.ig.jpg'), caption: postText(req()), access_token: TOKEN } });
    expect(calls[0]!.params.media_type).toBeUndefined();
    for (const i of [1, 2]) expect(calls[i]).toMatchObject({ path: `${V}/c1`, method: 'GET', params: { fields: 'status_code,status' } });
    expect(slept).toEqual([15_000]);
    expect(calls[3]).toMatchObject({ path: `${V}/ig1/media_publish`, method: 'POST', params: { creation_id: 'c1' } });
    expect(calls[4]).toMatchObject({ path: `${V}/m1`, method: 'GET', params: { fields: 'permalink' } });
    // A failed link lookup after posting still answers published.
    answer(ok({ id: 'c1' }), ok({ status_code: 'FINISHED' }), ok({ id: 'm1' }), fail({ code: 2, message: 'Service' }, 500));
    expect(await ig().publish(igReq([img('r/1.png')]), 'k1')).toEqual({ status: 'published', externalId: 'm1', url: 'https://www.instagram.com/' });
  });

  it('converts the PNG render to JPEG', async () => {
    answer(ok({ id: 'c1' }), ok({ status_code: 'FINISHED' }), ok({ id: 'm1' }), ok({ permalink: 'https://www.instagram.com/p/AbC1/' }));
    await ig().publish(igReq([img('tenant/t/brand/b/snapshot/r1.png')]), 'k1');
    expect(getObject).toHaveBeenCalledWith('tenant/t/brand/b/snapshot/r1.png');
    expect(putObject).toHaveBeenCalledTimes(1);
    const [key, bytes, type] = vi.mocked(putObject).mock.calls[0]!;
    expect([key, type]).toEqual(['tenant/t/brand/b/snapshot/r1.png.ig.jpg', 'image/jpeg']);
    expect(await sharp(bytes).metadata()).toMatchObject({ format: 'jpeg', width: 4, height: 4, hasAlpha: false });
    expect(calls[0]!.params.image_url).toBe(signed('tenant/t/brand/b/snapshot/r1.png.ig.jpg'));
  });

  it('posts a carousel', async () => {
    answer(ok({ id: 'c1' }), ok({ id: 'c2' }), ok({ id: 'c3' }), ok({ status_code: 'FINISHED' }), ok({ id: 'c4' }), ok({ status_code: 'FINISHED' }), ok({ id: 'm1' }), ok({ permalink: 'https://www.instagram.com/p/AbC1/' }));
    const res = await ig().publish(igReq([img('r/1.png'), vid('r/2.mp4'), img('r/3.png')]), 'k1');
    expect(res).toEqual({ status: 'published', externalId: 'm1', url: 'https://www.instagram.com/p/AbC1/' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `POST ${V}/ig1/media`, `POST ${V}/ig1/media`, `POST ${V}/ig1/media`, `GET ${V}/c2`, `POST ${V}/ig1/media`, `GET ${V}/c4`, `POST ${V}/ig1/media_publish`, `GET ${V}/m1`,
    ]);
    expect(calls[0]!.params).toEqual({ image_url: signed('r/1.png.ig.jpg'), is_carousel_item: 'true', access_token: TOKEN });
    expect(calls[1]!.params).toEqual({ media_type: 'VIDEO', video_url: signed('r/2.mp4'), is_carousel_item: 'true', access_token: TOKEN });
    expect(calls[2]!.params).toEqual({ image_url: signed('r/3.png.ig.jpg'), is_carousel_item: 'true', access_token: TOKEN });
    expect(calls[3]!.params.fields).toBe('status_code,status'); // the video child must finish processing before the carousel is made
    expect(calls[4]!.params).toEqual({ media_type: 'CAROUSEL', children: 'c1,c2,c3', caption: postText(req()), access_token: TOKEN });
    expect(calls[5]!.params.fields).toBe('status_code,status'); // and the carousel container before it is published
    expect(calls[6]!.params).toMatchObject({ creation_id: 'c4' });
    expect(vi.mocked(putObject).mock.calls.map((c) => c[0]).sort()).toEqual(['r/1.png.ig.jpg', 'r/3.png.ig.jpg']); // converted in parallel
  });

  it('posts one video as a Reel after it finishes processing', async () => {
    answer(ok({ id: 'c1' }), ok({ status_code: 'IN_PROGRESS' }), ok({ status_code: 'IN_PROGRESS' }), ok({ status_code: 'FINISHED' }), ok({ id: 'm1' }), ok({ permalink: 'https://www.instagram.com/reel/AbC1/' }));
    expect(await ig().publish(igReq([vid('r/1.mp4')]), 'k1')).toEqual({ status: 'published', externalId: 'm1', url: 'https://www.instagram.com/reel/AbC1/' });
    expect(calls[0]).toMatchObject({ path: `${V}/ig1/media`, method: 'POST', params: { media_type: 'REELS', video_url: signed('r/1.mp4'), caption: postText(req()) } });
    for (const i of [1, 2, 3]) expect(calls[i]).toMatchObject({ path: `${V}/c1`, method: 'GET', params: { fields: 'status_code,status' } });
    expect(slept).toEqual([15_000, 15_000]);
    expect(calls[4]).toMatchObject({ path: `${V}/ig1/media_publish`, method: 'POST', params: { creation_id: 'c1' } });
    expect(putObject).not.toHaveBeenCalled();
  });

  it('a Reel that ends in ERROR is unsupported, and one still processing after 5 minutes is server', async () => {
    answer(ok({ id: 'c1' }), ok({ status_code: 'IN_PROGRESS' }), ok({ status_code: 'ERROR', status: 'Error: Unsupported video format (2207026)' }));
    const e = await ig().publish(igReq([vid('r/1.mp4')]), 'k1').catch((x) => x);
    expect(e).toBeInstanceOf(ConnectorError);
    expect(e.kind).toBe('unsupported');
    expect(e.message).toContain('Unsupported video format (2207026)');
    answers = [ok({ id: 'c1' }), ok({ status_code: 'EXPIRED' })];
    expect(await kindOf(ig().publish(igReq([vid('r/1.mp4')]), 'k1'))).toBe('unsupported');

    calls = [];
    slept = [];
    answers = [ok({ id: 'c1' }), ...Array.from({ length: 21 }, () => ok({ status_code: 'IN_PROGRESS' })), ok({ id: 'm1' })];
    expect(await kindOf(ig().publish(igReq([vid('r/1.mp4')]), 'k1'))).toBe('server');
    expect(slept.reduce((a, b) => a + b, 0)).toBe(5 * 60_000);
    expect(slept.every((ms) => ms === 15_000)).toBe(true); // Meta asks for about one check a minute; 15 s keeps a Reel quick
    expect(calls).toHaveLength(22);
    expect(calls.some((c) => c.path.endsWith('/media_publish'))).toBe(false);
  });

  it('a carousel shares one 5-minute budget across its videos', async () => {
    const inProgress = (n: number) => Array.from({ length: n }, () => ok({ status_code: 'IN_PROGRESS' }));
    // The first video finishes after 4 minutes; the second never does (enough answers to poll it a full 5 minutes more).
    answer(ok({ id: 'c1' }), ok({ id: 'c2' }), ...inProgress(16), ok({ status_code: 'FINISHED' }), ...inProgress(21), ok({ id: 'c3' }), ok({ id: 'm1' }));
    const e = await ig().publish(igReq([vid('r/1.mp4'), vid('r/2.mp4')]), 'k1').catch((x) => x);
    expect(e).toBeInstanceOf(ConnectorError);
    expect(e).toMatchObject({ kind: 'server', message: expect.stringContaining('still processing') });
    expect(slept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(5 * 60_000);
    expect(calls.filter((c) => c.path === `${V}/c2`)).toHaveLength(5); // the 1 minute left: 4 waits, 5 polls
    expect(calls.some((c) => c.path.endsWith('/media_publish') || c.params.media_type === 'CAROUSEL')).toBe(false);
  });

  it('refuses text only', async () => {
    await expect(ig().publish(igReq(), 'k1')).rejects.toMatchObject({ kind: 'unsupported' });
    expect(calls).toHaveLength(0);
  });

  it('only media_publish is the final call', async () => {
    const transient = [fail({ code: 2, message: 'Service' }, 500), new TypeError('fetch failed'), timeout(), fail({ code: 1, message: 'Unknown' }), fail({ code: 100, message: 'x', is_transient: true })];
    const carousel = igReq([img('r/1.png'), vid('r/2.mp4')]);
    for (const a of transient) {
      // Before media_publish: a container and its status, a child, the child's status, the carousel container and its status, the Reel's status.
      for (const [media, before] of [
        [[img('r/1.png')], []], [[img('r/1.png')], [ok({ id: 'c1' })]], [[vid('r/1.mp4')], []], [[vid('r/1.mp4')], [ok({ id: 'c1' })]],
      ] as [PublishRequest['media'], Answer[]][]) {
        answers = [...before, a];
        expect(await kindOf(ig().publish(igReq(media), 'k1'))).toBe('server');
      }
      for (const n of [0, 1, 2, 3, 4]) {
        answers = [...[ok({ id: 'c1' }), ok({ id: 'c2' }), ok({ status_code: 'FINISHED' }), ok({ id: 'c3' })].slice(0, n), a];
        expect(await kindOf(ig().publish(carousel, 'k1'))).toBe('server');
      }
      // media_publish itself, in every shape.
      answers = [ok({ id: 'c1' }), ok({ status_code: 'FINISHED' }), a];
      expect(await kindOf(ig().publish(igReq([img('r/1.png')]), 'k1'))).toBe('timeout');
      answers = [ok({ id: 'c1' }), ok({ status_code: 'FINISHED' }), a];
      expect(await kindOf(ig().publish(igReq([vid('r/1.mp4')]), 'k1'))).toBe('timeout');
      answers = [ok({ id: 'c1' }), ok({ id: 'c2' }), ok({ status_code: 'FINISHED' }), ok({ id: 'c3' }), ok({ status_code: 'FINISHED' }), a];
      expect(await kindOf(ig().publish(carousel, 'k1'))).toBe('timeout');
    }
    // A 2xx from media_publish without an id may have posted: reconcile it, never record an undefined id.
    answers = [ok({ id: 'c1' }), ok({ status_code: 'FINISHED' }), ok({})];
    expect(await kindOf(ig().publish(igReq([img('r/1.png')]), 'k1'))).toBe('timeout');
    // A plain refusal there keeps its kind.
    answers = [ok({ id: 'c1' }), ok({ status_code: 'FINISHED' }), fail({ code: 9007, message: 'Media ID is not available' })];
    expect(await kindOf(ig().publish(igReq([img('r/1.png')]), 'k1'))).toBe('unsupported');
  });

  it('a container answer without an id is server, and nothing is published', async () => {
    const carousel = igReq([img('r/1.png'), vid('r/2.mp4')]);
    for (const [r, a] of [
      [igReq([img('r/1.png')]), [ok({})]], [igReq([vid('r/1.mp4')]), [ok({})]], [carousel, [ok({ id: 'c1' }), ok({ id: 7 })]],
      [carousel, [ok({ id: 'c1' }), ok({ id: 'c2' }), ok({ status_code: 'FINISHED' }), ok({})]],
    ] as [PublishRequest, Answer[]][]) {
      answers = a;
      expect(await kindOf(ig().publish(r, 'k1'))).toBe('server');
    }
    expect(calls.some((c) => c.path.endsWith('/media_publish'))).toBe(false);
  });

  it('a storage failure before any call is server, and its cause is logged', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      vi.mocked(getObject).mockRejectedValueOnce(new Error('NoSuchKey'));
      expect(await kindOf(ig().publish(igReq([img('r/1.png')]), 'k1'))).toBe('server');
      vi.mocked(presignDownload).mockRejectedValueOnce(new Error('signer broke'));
      expect(await kindOf(fb().publish(req([img('r/1.png')]), 'k1'))).toBe('server');
      expect(calls).toHaveLength(0);
      expect(warn.mock.calls.map(([o]) => o)).toEqual([expect.objectContaining({ cause: 'NoSuchKey' }), expect.objectContaining({ cause: 'signer broke' })]);
    } finally {
      warn.mockRestore();
    }
  });

  it("a container's ERROR status text never carries the token", async () => {
    answer(ok({ id: 'c1' }), ok({ status_code: 'ERROR', status: `Error: could not fetch ?access_token=${TOKEN} (${TOKEN})` }));
    const e = await ig().publish(igReq([vid('r/1.mp4')]), 'k1').catch((x) => x);
    expect(e).toMatchObject({ kind: 'unsupported', message: expect.stringContaining('could not fetch') });
    expect(e.message).not.toContain(TOKEN);
  });
});

describe('MetaConnector: Instagram reconcile', () => {
  it('reconcile reads /<ig>/media captions', async () => {
    answer(ok({ data: [
      { id: 'm4', caption: 'Something else', permalink: 'https://www.instagram.com/p/4/' },
      { id: 'm3', permalink: 'https://www.instagram.com/p/3/' }, // a post without a caption
      { id: 'm5', caption: `${postText(req())} ​`, permalink: 'https://www.instagram.com/p/5/' },
    ] }));
    expect(await ig().reconcile('k1', igReq([img('r/1.png')]))).toEqual({ found: true, externalId: 'm5', url: 'https://www.instagram.com/p/5/' });
    expect(calls[0]).toMatchObject({ path: `${V}/ig1/media`, method: 'GET', params: { fields: 'id,caption,permalink', limit: '25', access_token: TOKEN } });

    answer(ok({ data: [{ id: 'm4', caption: 'Something else' }] }));
    expect(await ig().reconcile('k1', igReq([img('r/1.png')]))).toEqual({ found: 'unknown' });
    answer(fail({ code: 2, message: 'Service' }, 500));
    expect(await ig().reconcile('k1', igReq([img('r/1.png')]))).toEqual({ found: 'unknown' });
  });
});

describe('MetaConnector: the rest', () => {
  it('redactLogs blanks the token', () => {
    const out = fb().redactLogs(`GET ${V}/me?fields=id&access_token=${TOKEN} failed; token ${TOKEN}; other access_token=EAAother&x=1`);
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('EAAother');
    expect(out).toContain('access_token=[redacted]&x=1');
  });

  it('validateCredentials asks /me', async () => {
    answer(ok({ id: 'page1' }));
    expect(await fb().validateCredentials()).toBe(true);
    expect(calls[0]).toMatchObject({ path: `${V}/me`, method: 'GET', params: { fields: 'id', access_token: TOKEN } });
    answer(fail({ code: 190, message: 'Session expired' }));
    expect(await fb().validateCredentials()).toBe(false);
    answer(fail({ code: 2, message: 'Service' }, 500));
    expect(await fb().healthCheck()).toBe(false);
  });

  it('connectorFor builds it for a Meta channel with a login, and blocks one without', () => {
    const channel = { mode: 'api', connector: 'meta', platform: 'facebook', externalId: 'page1', accountName: 'Page' } as const;
    expect(connectorFor(channel, { token: TOKEN })).toBeInstanceOf(MetaConnector);
    for (const [c, s] of [[channel, null], [{ ...channel, externalId: null }, { token: TOKEN }], [channel, { token: '' }]] as const) {
      expect(() => connectorFor(c, s)).toThrow(expect.objectContaining({ kind: 'auth' }));
    }
  });
});
