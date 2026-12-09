import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../storage/index.ts', () => ({
  presignDownload: vi.fn(async (key: string) => `https://files.example/${key}?sig=1`),
}));

import { GRAPH_VERSION, testGraph } from './graph.ts';
import { connectorFor } from './index.ts';
import { MetaConnector, postText } from './meta.ts';
import { ConnectorError, type PublishRequest } from './types.ts';

const TOKEN = 'EAAtoken-secret-123';
const V = `/${GRAPH_VERSION}`;

type Answer = { status: number; body: unknown } | Error;
type Call = { host: string; path: string; method: string; params: Record<string, string>; signal: unknown };
let calls: Call[];
let answers: Answer[];

const ok = (body: unknown): Answer => ({ status: 200, body });
const fail = (error: Record<string, unknown>, status = 400): Answer => ({ status, body: { error } });
const answer = (...a: Answer[]) => answers.push(...a);
const timeout = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

beforeEach(() => {
  calls = [];
  answers = [];
  testGraph.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const params = Object.fromEntries(new URLSearchParams(init?.body ? String(init.body) : url.search));
    calls.push({ host: url.host, path: url.pathname, method: init?.method ?? 'GET', params, signal: init?.signal });
    const next = answers.shift() ?? { status: 500, body: {} };
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
});
afterEach(() => {
  testGraph.fetch = undefined;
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
    expect(await fb().publish(req([vid('r/1.mp4')]), 'k1')).toEqual({ status: 'published', externalId: 'v1', url: 'https://www.facebook.com/acme/videos/v1/' });
    expect(calls[0]).toMatchObject({
      host: 'graph-video.facebook.com', path: `${V}/page1/videos`, method: 'POST',
      params: { file_url: 'https://files.example/r/1.mp4?sig=1', description: postText(req()) },
    });
    expect(calls[1]!.host).toBe('graph.facebook.com');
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
    const channel = { mode: 'api', connector: 'meta', platform: 'facebook', externalId: 'page1' } as const;
    expect(connectorFor(channel, { token: TOKEN })).toBeInstanceOf(MetaConnector);
    for (const [c, s] of [[channel, null], [{ ...channel, externalId: null }, { token: TOKEN }], [channel, { token: '' }]] as const) {
      expect(() => connectorFor(c, s)).toThrow(expect.objectContaining({ kind: 'auth' }));
    }
  });
});
