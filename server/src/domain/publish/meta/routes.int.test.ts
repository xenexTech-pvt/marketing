import { randomBytes, randomUUID } from 'node:crypto';
import { DBOS } from '@dbos-inc/dbos-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { launchTestWorkflows, testDb, type TestDb } from '../../../../test/helpers.ts';
import { createApp as createAppAs } from '../../../app.ts';
import { createApp } from '../../../test-app.ts';
import { config } from '../../../config.ts';
import { withBrand } from '../../../db/tenant.ts';
import { open } from '../../../secrets.ts';
import { publishTick } from '../../../workflows/publish-run.ts';
import { openChannelSecret } from '../channel-secrets.ts';
import { GRAPH_VERSION, testGraph } from '../connectors/graph.ts';
import { fakeReads } from '../fake-reads.ts';
import { getJob } from '../jobs.ts';
import { testReads } from '../reads.ts';
import { sendJob } from '../send.ts';

const SECRET = 'app-secret-5f1e0c';
const CODE = 'oauth-code-9a7c3e';
const SHORT = 'short-user-token-1b2c';
const LONG = 'long-user-token-3d4e';
const TOKEN1 = 'page-token-acme-77aa';
const TOKEN2 = 'page-token-bakery-88bb';
const TOKEN3 = 'page-token-renamed-99cc';
const SITE = 'https://prachaar.example';
const FIELDS = 'id,name,link,access_token,instagram_business_account{id,username}';

let t: TestDb;
let stop: () => Promise<void>;
const app = createApp();
const fake = fakeReads();
const saved = { ...config };
beforeAll(async () => {
  Object.assign(config, { META_APP_ID: 'app-1', META_APP_SECRET: SECRET, META_CONFIG_ID: 'cfg-1', PUBLIC_URL: SITE, SECRETS_KEY: randomBytes(32).toString('base64') });
  t = await testDb();
  stop = await launchTestWorkflows(t);
  testReads.current = fake.reads;
});
afterAll(async () => {
  Object.assign(config, saved);
  delete testReads.current;
  testGraph.fetch = undefined;
  await stop();
  await t.close();
});

// ---------- a fake Graph API
type Call = { path: string; method: string; params: Record<string, string> };
type Answer = { status: number; body: unknown };
const ACME = { id: 'page1', name: 'ACMÉ NEPAL', link: 'https://www.facebook.com/acmenepal', access_token: TOKEN1, instagram_business_account: { id: 'ig1', username: 'acme.np' } };
const BAKERY = { id: 'page2', name: 'Acme Bakery', access_token: TOKEN2 };
let calls: Call[];
let granted: object[];
let override: ((c: Call) => Answer | undefined) | undefined;

/** Meta as these tests need it: the two token swaps, the granted Pages one per page of results, and a Facebook text post. */
function meta(c: Call): Answer {
  const ok = (body: unknown) => ({ status: 200, body });
  if (c.path === 'oauth/access_token') return ok({ access_token: c.params.grant_type === 'fb_exchange_token' ? LONG : SHORT, token_type: 'bearer' });
  if (c.path === 'me/accounts') {
    const i = Number(c.params.after ?? 0);
    return ok({ data: granted.slice(i, i + 1), paging: i + 1 < granted.length ? { cursors: { after: String(i + 1) }, next: 'https://graph.facebook.com/next' } : {} });
  }
  if (c.path === 'page1/feed') return ok({ id: 'page1_post1' });
  if (c.path === 'page1_post1') return ok({ permalink_url: 'https://www.facebook.com/acmenepal/posts/1' });
  return { status: 400, body: { error: { message: `unexpected ${c.method} ${c.path}`, code: 100 } } };
}
beforeEach(() => {
  calls = [];
  granted = [ACME, BAKERY];
  override = undefined;
  testGraph.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const c = { path: url.pathname.replace(`/${GRAPH_VERSION}/`, ''), method: init?.method ?? 'GET', params: Object.fromEntries(new URLSearchParams(init?.body ? String(init.body) : url.search)) };
    calls.push(c);
    const a = override?.(c) ?? meta(c);
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
});

// ---------- calling the API
const seen: string[] = []; // every response body and Location of the file, scanned for secrets at the end
async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(`/api${path}`, {
    method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const location = res.headers.get('location');
  const type = res.headers.get('content-type') ?? '';
  seen.push(text, location ?? '');
  return { status: res.status, body: type.includes('json') ? JSON.parse(text) : text, location, type };
}
const p = (brand: string) => `/brands/${brand}/publish`;
async function connect(brand: string): Promise<string> {
  const r = await call('POST', `${p(brand)}/meta/connect`);
  expect(r.status).toBe(200);
  return new URL(r.body.url).searchParams.get('state')!;
}
const callback = (q: Record<string, string>) => call('GET', `/publish/meta/callback?${new URLSearchParams(q)}`);
const param = (location: string | null, name: string) => (location ? new URL(location).searchParams.get(name) : null);
/** Logs the brand in through the fake Meta and answers the login id the callback redirected to. */
async function login(brand: string): Promise<string> {
  const r = await callback({ code: CODE, state: await connect(brand) });
  expect(r.status).toBe(302);
  return param(r.location, 'meta')!;
}
const pages = (brand: string, id: string) => call('GET', `${p(brand)}/meta/logins/${id}`);
const add = (brand: string, id: string, pick: { facebook: string[]; instagram: string[] }) => call('POST', `${p(brand)}/meta/logins/${id}/channels`, pick);
const loginRow = async (id: string) => (await t.adminQuery(`select * from meta_logins where id = $1`, [id]))[0];
const byNonce = async (state: string) => (await t.adminQuery(`select * from meta_logins where nonce = $1`, [state.split('.')[1]]))[0];
const channelCount = async (brand: string) => (await t.adminQuery(`select count(*)::int as n from channels where brand_id = $1`, [brand]))[0].n;
const AT = `${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}T10:00:00+05:45`;
const sendInWorkflow = DBOS.registerWorkflow(
  async (brand: string, id: string) => void (await sendJob(brand, id, { reads: fake.reads, now: () => new Date(new Date(AT).getTime() + 60_000), sleep: async () => {} })),
  { name: 'testMetaTakeoverSend' },
);

describe('connecting Facebook and Instagram', () => {
  it('connect answers 503 without the Meta settings', async () => {
    const brand = await t.makeBrand();
    config.META_APP_ID = undefined;
    try {
      const r = await call('POST', `${p(brand)}/meta/connect`);
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('meta_unavailable');
    } finally {
      config.META_APP_ID = 'app-1';
    }
    expect(await t.adminQuery(`select 1 from meta_logins where brand_id = $1`, [brand])).toEqual([]);
  });

  it('an Approver of the brand connects its accounts, all the way through; an Editor and another brand\'s Approver cannot', async () => {
    const [brand, other] = [await t.makeBrand(), await t.makeBrand()];
    const as = (role: 'approver' | 'editor', b: string) => {
      const mine = createAppAs(async () => ({ tenantId: t.tenantId, userId: role, email: `${role}@example.test`, name: role, isOwner: false, brandRoles: { [b]: role } }));
      return async (method: string, path: string, body?: unknown) => {
        const res = await mine.request(`/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await res.text();
        return { status: res.status, location: res.headers.get('location'), body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
      };
    };
    const person = as('approver', brand);
    const started = await person('POST', `${p(brand)}/meta/connect`);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const back = `/publish/meta/callback?${new URLSearchParams({ code: CODE, state: new URL(started.body.url).searchParams.get('state')! })}`;
    expect((await as('editor', brand)('GET', back)).status).toBe(403);
    expect((await as('approver', other)('GET', back)).status).toBe(403);
    const done = await person('GET', back);
    expect(done.status).toBe(302);
    const added = await person('POST', `${p(brand)}/meta/logins/${param(done.location, 'meta')}/channels`, { facebook: ['page1'], instagram: ['ig1'] });
    expect(added.body.map((c: any) => [c.platform, c.status])).toEqual([['facebook', 'connected'], ['instagram', 'connected']]);
    expect((await person('POST', `${p(brand)}/channels`, { platform: 'tiktok', accountName: '@acme' })).status).toBe(201);
    expect((await as('editor', brand)('POST', `${p(brand)}/meta/connect`)).status).toBe(403);
  });

  it("connect returns Meta's dialog with config_id, the redirect URI and a state of brand.nonce", async () => {
    const brand = await t.makeBrand();
    const r = await call('POST', `${p(brand)}/meta/connect`);
    expect(r.status).toBe(200);
    const url = new URL(r.body.url);
    expect(`${url.origin}${url.pathname}`).toBe(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
    const q = Object.fromEntries(url.searchParams);
    expect(q).toEqual({
      client_id: 'app-1', redirect_uri: `${SITE}/api/publish/meta/callback`, state: expect.stringMatching(new RegExp(`^${brand}\\.[0-9a-f]{64}$`)),
      response_type: 'code', config_id: 'cfg-1',
    });
    const row = await byNonce(q.state!);
    expect(row).toMatchObject({ brand_id: brand, status: 'pending', sealed: null });
    expect(row.expires_at.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(row.expires_at.getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);
  });

  it('the callback swaps the code, keeps no user token and redirects to the picker', async () => {
    const brand = await t.makeBrand();
    const state = await connect(brand);
    const r = await callback({ code: CODE, state });
    const { id } = await byNonce(state);
    expect(r.status).toBe(302);
    expect(r.location).toBe(`${SITE}/app/b/${brand}/publish/channels?meta=${id}`);
    const appKeys = { client_id: 'app-1', client_secret: SECRET };
    expect(calls).toEqual([
      { path: 'oauth/access_token', method: 'GET', params: { ...appKeys, redirect_uri: `${SITE}/api/publish/meta/callback`, code: CODE } },
      { path: 'oauth/access_token', method: 'GET', params: { ...appKeys, grant_type: 'fb_exchange_token', fb_exchange_token: SHORT } },
      { path: 'me/accounts', method: 'GET', params: { fields: FIELDS, limit: '100', access_token: LONG } },
      { path: 'me/accounts', method: 'GET', params: { fields: FIELDS, limit: '100', after: '1', access_token: LONG } },
    ]);
    const row = await loginRow(id);
    expect(row.status).toBe('authorized');
    expect(row.expires_at.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    const sealed = open(row.sealed, `meta-login:${id}`);
    expect(JSON.parse(sealed)).toMatchObject([
      { id: 'page1', name: 'ACMÉ NEPAL', token: TOKEN1, instagram: { id: 'ig1', username: 'acme.np' } },
      { id: 'page2', name: 'Acme Bakery', token: TOKEN2, instagram: null },
    ]);
    for (const user of [SHORT, LONG, CODE]) expect(sealed).not.toContain(user);
  });

  it('the picker lists Pages, their Instagram accounts and what each replaces', async () => {
    const brand = await t.makeBrand();
    expect((await call('POST', `${p(brand)}/channels`, { platform: 'facebook', accountName: 'Acme Nepal' })).status).toBe(201);
    expect((await call('POST', `${p(brand)}/channels`, { platform: 'instagram', accountName: 'ACME.NP' })).status).toBe(201);
    const r = await pages(brand, await login(brand));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      pages: [
        {
          pageId: 'page1', name: 'ACMÉ NEPAL', link: 'https://www.facebook.com/acmenepal', facebook: { connected: false, replaces: 'Acme Nepal' },
          instagram: { id: 'ig1', username: 'acme.np', connected: false, replaces: 'ACME.NP' },
        },
        { pageId: 'page2', name: 'Acme Bakery', link: null, facebook: { connected: false, replaces: null }, instagram: null },
      ],
    });
  });

  it('no Pages granted still reaches the picker with an empty list', async () => {
    const brand = await t.makeBrand();
    granted = [];
    const id = await login(brand);
    expect(id).toBeTruthy();
    expect((await pages(brand, id)).body).toEqual({ pages: [] });
  });

  it('adding channels creates Meta channels with sealed tokens', async () => {
    const brand = await t.makeBrand();
    const id = await login(brand);
    const r = await add(brand, id, { facebook: ['page1', 'page2'], instagram: ['ig1'] });
    expect(r.status).toBe(200);
    const api = { connector: 'meta', mode: 'api', status: 'connected', lastVerifiedAt: expect.any(String) };
    expect(r.body).toMatchObject([
      { platform: 'facebook', accountName: 'ACMÉ NEPAL', accountUrl: 'https://www.facebook.com/acmenepal', ...api },
      { platform: 'facebook', accountName: 'Acme Bakery', accountUrl: null, ...api },
      { platform: 'instagram', accountName: 'acme.np', accountUrl: 'https://www.instagram.com/acme.np', ...api },
    ]);
    const rows = await t.adminQuery(`select id, external_id from channels where brand_id = $1`, [brand]);
    const idOf = Object.fromEntries(rows.map((c) => [c.external_id, c.id]));
    expect(Object.keys(idOf).sort()).toEqual(['ig1', 'page1', 'page2']);
    const tokenOf = (ext: string) => withBrand(brand, (tx) => openChannelSecret(tx, brand, idOf[ext]));
    expect(await tokenOf('page1')).toEqual({ token: TOKEN1 });
    expect(await tokenOf('page2')).toEqual({ token: TOKEN2 });
    expect(await tokenOf('ig1')).toEqual({ token: TOKEN1 }); // an Instagram account posts with its Page's token
    const audited = await t.adminQuery(`select object_id from audit_events where brand_id = $1 and action = 'publish.channel.connect'`, [brand]);
    expect(audited.map((a) => a.object_id).sort()).toEqual(Object.values(idOf).sort());
    expect(await loginRow(id)).toMatchObject({ status: 'used', sealed: null });
    expect((await pages(brand, id)).status).toBe(404);
    expect((await add(brand, id, { facebook: ['page1'], instagram: [] })).status).toBe(404);
  });

  it('takes over a same-name manual channel, and its scheduled job then sends through Meta', async () => {
    const brand = await t.makeBrand();
    const manual = (await call('POST', `${p(brand)}/channels`, { platform: 'facebook', accountName: 'Acme Nepal' })).body;
    const draft = fake.add(brand);
    const job = await call('POST', `${p(brand)}/jobs`, { draftId: draft.id, channelId: manual.id, scheduledAt: AT });
    expect(job.status).toBe(201);
    const r = await add(brand, await login(brand), { facebook: ['page1'], instagram: [] });
    expect(r.body).toMatchObject([{ id: manual.id, platform: 'facebook', connector: 'meta', mode: 'api', accountName: 'ACMÉ NEPAL', accountUrl: 'https://www.facebook.com/acmenepal', status: 'connected' }]);
    expect(await channelCount(brand)).toBe(1);
    expect((await t.adminQuery(`select external_id from channels where id = $1`, [manual.id]))[0].external_id).toBe('page1');

    calls = [];
    const h = await DBOS.startWorkflow(sendInWorkflow)(brand, job.body.id);
    await h.getResult();
    expect(await withBrand(brand, (tx) => getJob(tx, brand, job.body.id))).toMatchObject({
      state: 'published', externalId: 'page1_post1', externalUrl: 'https://www.facebook.com/acmenepal/posts/1', manual: false,
    });
    expect(calls[0]).toMatchObject({ path: 'page1/feed', method: 'POST', params: { access_token: TOKEN1, message: expect.stringMatching(/pashmina/) } });
    expect((await t.adminQuery(`select 1 from dbos.operation_outputs where workflow_uuid = $1`, [h.workflowID])).length).toBeGreaterThan(2);
    expect(await t.adminQuery(`select output from dbos.operation_outputs where output like '%' || $1 || '%' or error like '%' || $1 || '%'`, [TOKEN1])).toEqual([]);
  });

  it('takes over a hand-posted channel whose name starts with @', async () => {
    const brand = await t.makeBrand();
    const manual = (await call('POST', `${p(brand)}/channels`, { platform: 'instagram', accountName: '@Acme.NP' })).body;
    const id = await login(brand);
    expect((await pages(brand, id)).body.pages[0].instagram).toEqual({ id: 'ig1', username: 'acme.np', connected: false, replaces: '@Acme.NP' });
    const r = await add(brand, id, { facebook: [], instagram: ['ig1'] });
    expect(r.body).toMatchObject([{ id: manual.id, platform: 'instagram', connector: 'meta', mode: 'api', accountName: 'acme.np' }]);
    expect(await channelCount(brand)).toBe(1);
  });

  it('two granted Pages of the same name are a 409 that names the clash, and nothing changes', async () => {
    const brand = await t.makeBrand();
    granted = [ACME, { id: 'page3', name: 'ACMÉ NEPAL', access_token: TOKEN3 }];
    const id = await login(brand);
    const r = await add(brand, id, { facebook: ['page1', 'page3'], instagram: [] });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe('Another facebook channel is already named ACMÉ NEPAL: rename it, then add this Page again');
    expect(await channelCount(brand)).toBe(0);
    expect(await t.adminQuery(`select 1 from channel_secrets where brand_id = $1`, [brand])).toEqual([]);
    expect((await loginRow(id)).status).toBe('authorized');
  });

  it('reconnecting a renamed Page updates the existing channel', async () => {
    const brand = await t.makeBrand();
    const [first] = (await add(brand, await login(brand), { facebook: ['page1'], instagram: [] })).body;
    granted = [{ ...ACME, name: 'Acme Nepal Official', access_token: TOKEN3 }];
    const id = await login(brand);
    expect((await pages(brand, id)).body.pages[0].facebook).toEqual({ connected: true, replaces: null });
    await t.adminQuery(`update channels set status = 'needs_reconnect' where id = $1`, [first.id]);
    expect((await pages(brand, id)).body.pages[0].facebook).toEqual({ connected: false, replaces: null });
    const r = await add(brand, id, { facebook: ['page1'], instagram: [] });
    expect(r.body).toMatchObject([{ id: first.id, accountName: 'Acme Nepal Official', connector: 'meta', status: 'connected' }]);
    expect(await channelCount(brand)).toBe(1);
    expect(await withBrand(brand, (tx) => openChannelSecret(tx, brand, first.id))).toEqual({ token: TOKEN3 });
  });

  it('an id not granted is a 400, and nothing changes', async () => {
    const brand = await t.makeBrand();
    const id = await login(brand);
    // An unknown Page; a Page without Instagram offered as an Instagram account; an unknown Instagram account.
    for (const pick of [{ facebook: ['page9'], instagram: [] }, { facebook: ['page1'], instagram: ['page2'] }, { facebook: [], instagram: ['ig9'] }]) {
      const r = await add(brand, id, pick);
      expect(r.status, JSON.stringify(pick)).toBe(400);
    }
    expect(await channelCount(brand)).toBe(0);
    expect((await loginRow(id)).status).toBe('authorized');
    expect((await pages(brand, id)).status).toBe(200);
  });

  it('an expired, replayed or forged state redirects with meta_error and changes nothing', async () => {
    const brand = await t.makeBrand();
    const toChannels = `${SITE}/app/b/${brand}/publish/channels?meta_error=`;

    const late = await connect(brand);
    await t.adminQuery(`update meta_logins set expires_at = now() - interval '1 minute' where nonce = $1`, [late.split('.')[1]]);
    const expired = await callback({ code: CODE, state: late });
    expect(expired.status).toBe(302);
    expect(expired.location!.startsWith(toChannels)).toBe(true);
    expect(param(expired.location, 'meta_error')).toMatch(/expired or was already used/);
    expect((await byNonce(late)).status).toBe('pending');
    expect(calls).toEqual([]);

    const state = await connect(brand);
    const id = param((await callback({ code: CODE, state })).location, 'meta');
    const before = await loginRow(id!);
    calls = [];
    const replayed = await callback({ code: CODE, state });
    expect(replayed.location!.startsWith(toChannels)).toBe(true);
    expect(param(replayed.location, 'meta_error')).toMatch(/expired or was already used/);
    expect(await loginRow(id!)).toEqual(before);

    const other = await t.makeBrand();
    const theirs = await connect(other);
    const forged = await callback({ code: CODE, state: `${brand}.${theirs.split('.')[1]}` });
    expect(forged.location!.startsWith(toChannels)).toBe(true);
    expect((await byNonce(theirs)).status).toBe('pending');

    expect(calls).toEqual([]);
    expect(await channelCount(brand)).toBe(0);
  });

  it("an abandoned login loses its Page tokens once it expires: at the every-minute check for every brand, and at the brand's next connect", async () => {
    const x = await t.makeBrand();
    const y = await t.makeBrand();
    const [a, fresh, c] = [await login(x), await login(x), await login(y)];
    const expire = (...ids: string[]) => t.adminQuery(`update meta_logins set expires_at = now() - interval '1 minute' where id = any($1::uuid[])`, [ids]);
    await expire(a, c);
    await publishTick();
    for (const id of [a, c]) expect(await loginRow(id)).toMatchObject({ status: 'used', sealed: null });
    expect(await loginRow(fresh)).toMatchObject({ status: 'authorized', sealed: expect.any(String) });

    const b = await login(x);
    await expire(b);
    await connect(x);
    expect(await loginRow(b)).toMatchObject({ status: 'used', sealed: null });
    expect(await loginRow(fresh)).toMatchObject({ status: 'authorized', sealed: expect.any(String) });
  });

  it('?error=access_denied from Meta redirects with meta_error', async () => {
    const brand = await t.makeBrand();
    const state = await connect(brand);
    const r = await callback({ error: 'access_denied', error_reason: 'user_denied', error_description: 'Permissions error', state });
    expect(r.status).toBe(302);
    expect(r.location!.startsWith(`${SITE}/app/b/${brand}/publish/channels?meta_error=`)).toBe(true);
    expect(param(r.location, 'meta_error')).toMatch(/cancelled/);
    expect(calls).toEqual([]);
    expect((await byNonce(state)).status).toBe('used');
  });

  it('a malformed state is a 400 page', async () => {
    const brand = await t.makeBrand();
    const nonce = 'a'.repeat(64);
    for (const state of [undefined, '', 'nope', brand, `${brand}.short`, `not-a-uuid.${nonce}`, `${brand}.${nonce}.x`, `${randomUUID()}.${nonce}`]) {
      const r = await callback(state === undefined ? { code: CODE } : { code: CODE, state });
      expect(r.status, state).toBe(400);
      expect(r.type).toMatch(/^text\/plain/);
      expect(r.location).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  it('no response or audit row carries a token', async () => {
    const brand = await t.makeBrand();
    const id = await login(brand);
    await pages(brand, id);
    await add(brand, id, { facebook: ['page1', 'page2'], instagram: ['ig1'] });
    await call('GET', `${p(brand)}/channels`);
    // Meta refuses the code with a message that repeats it and the app secret.
    override = (c) => (c.path === 'oauth/access_token' ? { status: 400, body: { error: { message: `Invalid code ${CODE} for client_secret=${SECRET}`, type: 'OAuthException', code: 100 } } } : undefined);
    const refused = await callback({ code: CODE, state: await connect(brand) });
    expect(param(refused.location, 'meta_error')).toBe('Facebook did not finish the login: Invalid code [redacted] for client_secret=[redacted]');
    const audit = JSON.stringify(await t.adminQuery(`select * from audit_events`));
    for (const secret of [SECRET, CODE, SHORT, LONG, TOKEN1, TOKEN2, TOKEN3]) {
      expect(seen.filter((s) => s.includes(secret)), secret).toEqual([]);
      expect(audit.includes(secret), secret).toBe(false);
    }
  });
});
