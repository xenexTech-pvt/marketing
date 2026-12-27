// Connecting an account through a platform's own sign-in, against a stand-in platform: the state, PKCE, the picker, and renewing a login.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../../test/helpers.ts';
import { createApp as createAppAs } from '../../../app.ts';
import { config } from '../../../config.ts';
import { withBrand } from '../../../db/tenant.ts';
import { createApp } from '../../../test-app.ts';
import { openChannelSecret, renewChannelSecret, type ChannelSecret } from '../channel-secrets.ts';
import { ConnectorError, testProviders } from '../connectors/index.ts';
import { renewDueLogins } from './renew.ts';
import type { Account, Provider } from './types.ts';

const SITE = 'https://prachaar.example';
const saved = { ...config };
let t: TestDb;
const app = createApp();
let granted: Account[];
let got: { code: string; redirectUri: string; verifier: string } | undefined;
let refresh: (old: ChannelSecret) => Promise<ChannelSecret>;
let refreshes: number;
const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

const fake: Provider = {
  id: 'tiktok', name: 'TikTok', settings: () => ({ TIKTOK_CLIENT_KEY: 'key', TIKTOK_CLIENT_SECRET: 'secret' }),
  authorizeUrl: (i) => `https://platform.example/auth?${new URLSearchParams({ state: i.state, redirect_uri: i.redirectUri, code_challenge: i.challenge })}`,
  accounts: async (i) => { got = i; if (i.code === 'bad') throw new ConnectorError('auth', 'TikTok: the code is wrong'); return granted; },
  refresh: (old) => { refreshes += 1; return refresh(old); },
};
beforeAll(async () => {
  Object.assign(config, { PUBLIC_URL: SITE, SECRETS_KEY: randomBytes(32).toString('base64') });
  testProviders.tiktok = fake;
  t = await testDb();
});
afterAll(async () => { Object.assign(config, saved); delete testProviders.tiktok; await t.close(); });
beforeEach(() => {
  granted = [{ platform: 'tiktok', externalId: 'open-1', name: 'himal', link: 'https://www.tiktok.com/@himal', secret: { token: 'access-token-1', refreshToken: 'refresh-token-1', expiresAt: inDays(1), renewAt: inDays(30) } }];
  got = undefined; refreshes = 0;
  refresh = async (old) => ({ ...old, token: 'access-token-2', refreshToken: 'refresh-token-2', expiresAt: inDays(1), renewAt: inDays(30) });
});

const seen: string[] = [];
const caller = (a: ReturnType<typeof createApp>) => async (method: string, path: string, body?: unknown) => {
  const res = await a.request(`/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  seen.push(text, res.headers.get('location') ?? '');
  return { status: res.status, location: res.headers.get('location'), body: /^[[{]/.test(text) ? JSON.parse(text) : text };
};
const call = caller(app);
const p = (b: string) => `/brands/${b}/publish`;
const start = async (b: string) => new URL((await call('POST', `${p(b)}/connect/tiktok`)).body.url).searchParams;
const back = (q: Record<string, string>, who = call) => who('GET', `/publish/connect/tiktok/callback?${new URLSearchParams(q)}`);
const param = (l: string | null, k: string) => new URL(l!).searchParams.get(k);
async function connected(b: string) {
  const r = await back({ code: 'ok', state: (await start(b)).get('state')! });
  return (await call('POST', `${p(b)}/sign-ins/${param(r.location, 'login')}/channels`, { ids: ['open-1'] })).body[0];
}
const secretOf = (b: string, id: string) => withBrand(b, (tx) => openChannelSecret(tx, b, id));

describe('connecting an account through a platform\'s sign-in', () => {
  it('sends the browser out with a state and a PKCE challenge, and turns the code into a channel', async () => {
    const b = await t.makeBrand();
    await call('POST', `${p(b)}/channels`, { platform: 'tiktok', accountName: '@Himal' });
    const q = await start(b);
    expect(q.get('redirect_uri')).toBe(`${SITE}/api/publish/connect/tiktok/callback`);
    const r = await back({ code: 'ok', state: q.get('state')! });
    expect(r.status).toBe(302);
    expect(createHash('sha256').update(got!.verifier).digest('base64url')).toBe(q.get('code_challenge'));
    const id = param(r.location, 'login')!;
    const login = await call('GET', `${p(b)}/sign-ins/${id}`);
    expect(login.body).toEqual({ provider: 'tiktok', name: 'TikTok', accounts: [{ id: 'open-1', name: 'himal', link: 'https://www.tiktok.com/@himal', connected: false, replaces: '@Himal', endsElsewhere: false }] });
    const [c] = (await call('POST', `${p(b)}/sign-ins/${id}/channels`, { ids: ['open-1'] })).body;
    expect(c).toMatchObject({ platform: 'tiktok', mode: 'api', connector: 'tiktok', accountName: 'himal', status: 'connected' });
    expect((await call('GET', `${p(b)}/channels`)).body).toHaveLength(1); // the hand-posted one was taken over
    expect(await secretOf(b, c.id)).toMatchObject({ token: 'access-token-1', refreshToken: 'refresh-token-1' });
    expect((await call('GET', `${p(b)}/sign-ins/${id}`)).status).toBe(404); // used up
  });

  it('refuses a reused, foreign, cancelled or failed login, and an account it did not grant', async () => {
    const b = await t.makeBrand();
    const state = (await start(b)).get('state')!;
    expect((await back({ code: 'ok', state })).location).toContain('login=');
    expect(param((await back({ code: 'ok', state })).location, 'connect_error')).toMatch(/already used/);
    expect((await back({ code: 'ok', state: 'nonsense' })).status).toBe(400);
    expect(param((await back({ error: '<b>x</b>', state: (await start(b)).get('state')! })).location, 'connect_error')).toBe('The TikTok login was cancelled, or a permission was refused. Connect again.');
    expect(param((await back({ code: 'bad', state: (await start(b)).get('state')! })).location, 'connect_error')).toContain('the code is wrong');
    const id = param((await back({ code: 'ok', state: (await start(b)).get('state')! })).location, 'login');
    expect((await call('POST', `${p(b)}/sign-ins/${id}/channels`, { ids: ['other'] })).status).toBe(400);
  });

  it('gives an account already connected its new login at once, and says when another brand\'s connection to it has ended', async () => {
    const [b, other] = [await t.makeBrand(), await t.makeBrand()];
    const c = await connected(b);
    granted[0]!.secret = { ...granted[0]!.secret, token: 'access-token-9' };
    await back({ code: 'ok', state: (await start(b)).get('state')! }); // and the picker is closed
    expect(await secretOf(b, c.id)).toMatchObject({ token: 'access-token-9' });

    testProviders.x = { ...fake, id: 'x', name: 'X' };
    granted = [{ ...granted[0]!, platform: 'x', externalId: 'x-7' }];
    try {
      const signIn = async (brand: string) => {
        const url = (await call('POST', `${p(brand)}/connect/x`)).body.url;
        const r = await call('GET', `/publish/connect/x/callback?${new URLSearchParams({ code: 'ok', state: new URL(url).searchParams.get('state')! })}`);
        return param(r.location, 'login')!;
      };
      const first = await signIn(b);
      expect((await call('GET', `${p(b)}/sign-ins/${first}`)).body.accounts[0].endsElsewhere).toBe(false);
      await call('POST', `${p(b)}/sign-ins/${first}/channels`, { ids: ['x-7'] });
      expect((await call('GET', `${p(other)}/sign-ins/${await signIn(other)}`)).body.accounts[0].endsElsewhere).toBe(true);
    } finally { delete testProviders.x; }
  });

  it('is open to an Approver of the brand and to nobody below, and says when the platform is not set up', async () => {
    const [b, other] = [await t.makeBrand(), await t.makeBrand()];
    const as = (role: 'approver' | 'editor', brand: string) => caller(createAppAs(async () => ({ tenantId: t.tenantId, userId: role, email: `${role}@example.test`, name: role, isOwner: false, brandRoles: { [brand]: role } })));
    expect((await as('editor', b)('POST', `${p(b)}/connect/tiktok`)).status).toBe(403);
    const url = (await as('approver', b)('POST', `${p(b)}/connect/tiktok`)).body.url;
    const state = new URL(url).searchParams.get('state')!;
    expect((await back({ code: 'ok', state }, as('approver', other))).status).toBe(403);
    expect((await back({ code: 'ok', state }, as('approver', b))).location).toContain('login=');
    testProviders.tiktok = { ...fake, settings: () => ({ TIKTOK_CLIENT_KEY: undefined }) };
    try {
      const r = await call('POST', `${p(b)}/connect/tiktok`);
      expect(r.status).toBe(503);
      expect(r.body.error).toMatchObject({ code: 'platform_unavailable', message: expect.stringContaining('TIKTOK_CLIENT_KEY') });
      expect((await call('GET', `${p(b)}/connect`)).body.find((x: any) => x.provider === 'tiktok')).toEqual({ provider: 'tiktok', name: 'TikTok', ready: false });
    } finally { testProviders.tiktok = fake; }
  });
});

describe('renewing a login', () => {
  it('renews a token about to end once, however many sends ask at the same moment', async () => {
    const b = await t.makeBrand();
    granted[0]!.secret.expiresAt = new Date(Date.now() + 60_000).toISOString();
    const c = await connected(b);
    await Promise.all([1, 2, 3].map(() => renewChannelSecret(b, c.id, fake, new Date())));
    expect(refreshes).toBe(1); // a refresh token that works once is never sent twice
    expect(await secretOf(b, c.id)).toMatchObject({ token: 'access-token-2', refreshToken: 'refresh-token-2' });
    await renewChannelSecret(b, c.id, fake, new Date());
    expect(refreshes).toBe(1);
  });

  it('renews on time a login nothing was sent with, tries again later after an outage, and asks to reconnect when it is refused', async () => {
    const b = await t.makeBrand();
    const c = await connected(b);
    const status = async () => (await call('GET', `${p(b)}/channels`)).body[0].status;
    await renewDueLogins(new Date());
    expect(refreshes).toBe(0);
    const later = new Date(Date.now() + 31 * DAY);
    refresh = async () => { throw new ConnectorError('server', 'TikTok could not be reached'); };
    await renewDueLogins(later);
    const asked = refreshes; // this login, and those the tests above left
    expect(asked).toBeGreaterThan(0);
    await renewDueLogins(later);
    expect(refreshes).toBe(asked); // put off for hours, not asked every minute
    expect(await status()).toBe('connected');
    refresh = async () => { throw new ConnectorError('auth', 'TikTok: refresh token expired'); };
    await renewDueLogins(new Date(later.getTime() + DAY));
    expect(await status()).toBe('needs_reconnect');
    expect((await call('PATCH', `${p(b)}/channels/${c.id}`, { status: 'connected' })).status).toBe(409); // only a new sign-in reconnects it
  });

  it('disconnects: the login is deleted here and ended at the platform, and nothing posts until it is connected again', async () => {
    const b = await t.makeBrand();
    const c = await connected(b);
    let ended: string | undefined;
    testProviders.tiktok = { ...fake, revoke: async (s) => { ended = s.refreshToken; throw new ConnectorError('server', 'TikTok could not be reached'); } };
    try {
      const r = await call('POST', `${p(b)}/channels/${c.id}/disconnect`);
      expect(r).toMatchObject({ status: 200, body: { status: 'needs_reconnect' } }); // also when the platform does not answer
    } finally { testProviders.tiktok = fake; }
    expect(ended).toBe('refresh-token-1');
    expect(await secretOf(b, c.id)).toBeNull();
    const manual = (await call('POST', `${p(b)}/channels`, { platform: 'x', accountName: 'by hand' })).body;
    expect((await call('POST', `${p(b)}/channels/${manual.id}/disconnect`)).status).toBe(409);
  });

  it('never shows a token, a code or a verifier in an answer', () => {
    const all = seen.join('\n');
    for (const s of ['access-token', 'refresh-token', got?.verifier].filter(Boolean)) expect(all).not.toContain(s);
  });
});
