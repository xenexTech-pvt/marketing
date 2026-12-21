import { afterEach, describe, expect, it } from 'vitest';
import { testGraph } from '../publish/connectors/graph.ts';
import { ConnectorError } from '../publish/index.ts';
import { MetaCommentSource } from './meta.ts';

const calls: { url: string; method: string; body: string }[] = [];
const reply = (status: number, body: unknown) => async (url: string | URL | Request, init?: RequestInit) => {
  calls.push({ url: String(url), method: init?.method ?? 'GET', body: String(init?.body ?? '') });
  return new Response(JSON.stringify(body), { status });
};
afterEach(() => { delete testGraph.fetch; calls.length = 0; });
const fb = () => new MetaCommentSource({ platform: 'facebook', accountId: 'page1', token: 'TOKEN' });
const ch = { id: 'c', platform: 'facebook', accountId: 'page1' };

describe('MetaCommentSource', () => {
  it('reads comments and messages, leaves out the page\'s own words and cleans the text', async () => {
    let i = 0;
    const answers: unknown[] = [
      { data: [
        { id: 'c1', message: 'Price for 3 tins?\u0000', from: { id: 'u1', name: 'Bikash' }, created_time: '2026-12-01T04:00:00+0000' },
        { id: 'c2', message: 'Thanks!', from: { id: 'page1', name: 'Pahad Tea' }, created_time: '2026-12-01T05:00:00+0000' },
        { id: 'c3', message: '   ', from: { id: 'u2', name: 'X' } },
      ] },
      { data: [{ messages: { data: [{ id: 'm1', message: 'Hello', from: { id: 'u3', name: 'Anita' }, created_time: '2026-12-01T06:00:00+0000' }] } }] },
    ];
    testGraph.fetch = (async (u: any, init: any) => reply(200, answers[i++])(u, init)) as typeof fetch;
    const out = await fb().pull(ch, ['post1'], null);
    expect(out.map((m) => [m.externalId, m.kind, m.postExternalId, m.body])).toEqual([['c1', 'comment', 'post1', 'Price for 3 tins?'], ['m1', 'dm', null, 'Hello']]);
    expect(calls[0]!.url).toContain('/post1/comments');
    expect(calls[0]!.url).toContain('access_token=TOKEN');
  });

  it('reports Instagram messages as not available', () => {
    expect(new MetaCommentSource({ platform: 'instagram', accountId: 'ig', token: 't' }).capability('instagram')).toMatchObject({ comments: true, dms: false });
    expect(fb().capability('facebook')).toEqual({ comments: true, dms: true, reason: null });
  });

  it('posts a reply once, as the final call, and answers its id', async () => {
    testGraph.fetch = reply(200, { id: 'r1' }) as typeof fetch;
    expect(await fb().reply(ch, { externalId: 'c1', kind: 'comment', postExternalId: 'p', authorExternalId: 'u1' }, 'Hello', 'key')).toEqual({ externalId: 'r1' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST' });
    expect(calls[0]!.url).toContain('/c1/comments');
  });

  it('turns a 5xx on a reply into a timeout (unknown outcome), and a permission error into a scope refusal', async () => {
    testGraph.fetch = reply(500, { error: { message: 'x' } }) as typeof fetch;
    await expect(fb().reply(ch, { externalId: 'c1', kind: 'comment', postExternalId: 'p', authorExternalId: null }, 'Hi', 'k')).rejects.toMatchObject({ kind: 'timeout' });
    testGraph.fetch = reply(403, { error: { code: 200, message: 'Permissions error' } }) as typeof fetch;
    await expect(fb().reply(ch, { externalId: 'c1', kind: 'comment', postExternalId: 'p', authorExternalId: null }, 'Hi', 'k')).rejects.toBeInstanceOf(ConnectorError);
    await expect(fb().reply(ch, { externalId: 'c1', kind: 'comment', postExternalId: 'p', authorExternalId: null }, 'Hi', 'k')).rejects.toMatchObject({ kind: 'scope' });
  });

  it('answers a reply with no id as a timeout, never as a plain success', async () => {
    testGraph.fetch = reply(200, {}) as typeof fetch;
    await expect(fb().reply(ch, { externalId: 'c1', kind: 'comment', postExternalId: 'p', authorExternalId: null }, 'Hi', 'k')).rejects.toMatchObject({ kind: 'timeout' });
  });
});
