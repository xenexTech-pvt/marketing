import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { imagesFor, pickText } from '../../ai/index.ts';
import { createApp } from '../../test-app.ts';
import { config } from '../../config.ts';
import { checkers } from './integrations.ts';

let t: TestDb;
const app = createApp();
beforeAll(async () => {
  t = await testDb();
});
afterAll(async () => {
  await t.close();
});

const saved = { deepseek: config.DEEPSEEK_API_KEY, openai: config.OPENAI_API_KEY, image: config.IMAGE_MODEL, meta: config.META_APP_SECRET, channel: checkers.channel, storage: checkers.storage };
afterEach(() => {
  config.DEEPSEEK_API_KEY = saved.deepseek;
  config.OPENAI_API_KEY = saved.openai;
  config.IMAGE_MODEL = saved.image;
  checkers.channel = saved.channel;
  checkers.storage = saved.storage;
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as any };
};

describe('models', () => {
  it('lists text and picture models with price, licence and key presence, and never a key value', async () => {
    config.DEEPSEEK_API_KEY = 'sk-do-not-leak-123';
    const brand = await t.makeBrand();
    const r = await call('GET', `/brands/${brand}/settings/models`);
    expect(r.status).toBe(200);
    expect(r.text).not.toContain('sk-do-not-leak-123');
    const byId = Object.fromEntries(r.body.models.map((m: any) => [m.id, m]));
    expect(byId['deepseek:deepseek-chat']).toMatchObject({ kind: 'text', configured: true, price: { unit: '1M tokens', input: { usd: '0.1400' }, output: { usd: '0.2800' } } });
    expect(byId['deepseek:deepseek-chat'].licence).toBeTruthy();
    expect(byId['openai:gpt-image-2.6-flare']).toMatchObject({ kind: 'image', price: { unit: 'picture', input: { usd: '0.0470' }, output: null } });
    expect(byId['mock']).toBeUndefined();
    expect(byId['image:mock']).toBeUndefined();
    expect(r.body.tasks.map((x: any) => x.task)).toEqual(['research', 'copy', 'images']);
    expect(r.body.cap.cap.npr).toBe(config.AI_MONTHLY_CAP_NPR + '.00');
  });

  it('stores a choice per brand, refuses an unknown model, the wrong kind or a missing key, and clears it', async () => {
    const a = await t.makeBrand();
    const b = await t.makeBrand();
    const set = (brand: string, task: string, model: string | null) => call('PUT', `/brands/${brand}/settings/models`, { task, model });
    config.DEEPSEEK_API_KEY = 'k';
    expect((await set(a, 'research', 'deepseek:deepseek-chat')).body.tasks.find((x: any) => x.task === 'research')).toMatchObject({ choice: 'deepseek:deepseek-chat', usingDefault: false });
    expect((await call('GET', `/brands/${b}/settings/models`)).body.tasks.find((x: any) => x.task === 'research').choice).toBeNull();
    expect((await set(a, 'copy', 'nope')).status).toBe(400);
    expect((await set(a, 'copy', 'openai:gpt-image-2.6-flare')).status).toBe(400);
    expect((await set(a, 'images', 'deepseek:deepseek-chat')).status).toBe(400);
    config.OPENAI_API_KEY = undefined;
    expect((await set(a, 'images', 'openai:gpt-image-2.6-flare')).status).toBe(409);
    expect((await set(a, 'research', null)).body.tasks.find((x: any) => x.task === 'research').choice).toBeNull();
    expect((await t.adminQuery(`select 1 from audit_events where brand_id = $1 and action = 'settings.model.set'`, [a])).length).toBe(2);
  });

  it('pickText honours a usable choice and falls back to the server model otherwise; mock stays mock', () => {
    config.DEEPSEEK_API_KEY = 'k';
    expect(pickText('deepseek:deepseek-chat', 'anthropic:claude-opus-5-5')).toBe('deepseek:deepseek-chat');
    expect(pickText(null, 'anthropic:claude-opus-5-5')).toBe('anthropic:claude-opus-5-5');
    expect(pickText('nope', 'anthropic:claude-opus-5-5')).toBe('anthropic:claude-opus-5-5');
    config.DEEPSEEK_API_KEY = undefined;
    expect(pickText('deepseek:deepseek-chat', 'anthropic:claude-opus-5-5')).toBe('anthropic:claude-opus-5-5');
    expect(pickText('deepseek:deepseek-chat', 'mock')).toBe('mock');
  });

  it("imagesFor uses the brand's picture model, but never replaces a mock IMAGE_MODEL", async () => {
    const brand = await t.makeBrand();
    config.OPENAI_API_KEY = 'k';
    expect((await call('PUT', `/brands/${brand}/settings/models`, { task: 'images', model: 'openai:gpt-image-2.6-flare' })).status).toBe(200);
    config.IMAGE_MODEL = 'mock';
    expect((await imagesFor(brand)).name).toBe('mock');
    config.IMAGE_MODEL = undefined;
    expect((await imagesFor(brand)).name).toBe('openai:gpt-image-2.6-flare');
    const other = await t.makeBrand();
    await expect(imagesFor(other)).rejects.toMatchObject({ status: 503 });
  });
});

describe('integrations', () => {
  it('lists channels, the Meta app, storage, providers and the unbuilt ones, and tests a connection with a fake check', async () => {
    const brand = await t.makeBrand();
    const ch = (await call('POST', `/brands/${brand}/publish/channels`, { platform: 'instagram', accountName: '@shop' })).body;
    let list = (await call('GET', `/brands/${brand}/settings/integrations`)).body.integrations as any[];
    const get = (key: string) => list.find((i) => i.key === key);
    expect(get(`channel:${ch.id}`)).toMatchObject({ group: 'publish', status: 'connected', canTest: true, channelId: ch.id });
    expect(get('meta-insights')).toMatchObject({ status: 'not_built', canTest: false });
    expect(get('planned:whatsapp')).toMatchObject({ status: 'not_built', needsOauth: true });
    expect(get('storage')).toMatchObject({ status: 'untested', lastCheckedAt: null });

    checkers.storage = async () => ({ ok: false, message: 'The storage bucket did not answer' });
    const bad = await call('POST', `/brands/${brand}/settings/integrations/test`, { key: 'storage' });
    expect(bad.body).toMatchObject({ key: 'storage', ok: false });
    list = (await call('GET', `/brands/${brand}/settings/integrations`)).body.integrations;
    expect(get('storage')).toMatchObject({ status: 'needs_attention', lastCheckMessage: 'The storage bucket did not answer' });
    checkers.storage = async () => ({ ok: true, message: 'The storage bucket answered' });
    await call('POST', `/brands/${brand}/settings/integrations/test`, { key: 'storage' });
    list = (await call('GET', `/brands/${brand}/settings/integrations`)).body.integrations;
    expect(get('storage').status).toBe('connected');

    checkers.channel = async () => ({ ok: true, message: 'The account answered' });
    expect((await call('POST', `/brands/${brand}/settings/integrations/test`, { key: `channel:${ch.id}` })).body.ok).toBe(true);
    expect((await t.adminQuery(`select 1 from audit_events where brand_id = $1 and action = 'settings.integration.test'`, [brand])).length).toBe(3);
  });

  it('tests a provider by key presence only and never returns the key', async () => {
    const brand = await t.makeBrand();
    config.DEEPSEEK_API_KEY = 'sk-secret-456';
    const r = await call('POST', `/brands/${brand}/settings/integrations/test`, { key: 'provider:deepseek' });
    expect(r.body.ok).toBe(true);
    expect(r.text).not.toContain('sk-secret-456');
    const list = await call('GET', `/brands/${brand}/settings/integrations`);
    expect(list.text).not.toContain('sk-secret-456');
    config.DEEPSEEK_API_KEY = undefined;
    expect((await call('POST', `/brands/${brand}/settings/integrations/test`, { key: 'provider:deepseek' })).body.ok).toBe(false);
  });

  it("answers 404 for another brand's channel, a bad id and an unknown key, with a denied event for the channel", async () => {
    const a = await t.makeBrand();
    const b = await t.makeBrand();
    const ch = (await call('POST', `/brands/${b}/publish/channels`, { platform: 'facebook', accountName: 'Page B' })).body;
    expect((await call('POST', `/brands/${a}/settings/integrations/test`, { key: `channel:${ch.id}` })).status).toBe(404);
    expect((await t.adminQuery(`select 1 from audit_events where result = 'denied' and object_id = $1`, [ch.id])).length).toBe(1);
    expect((await call('POST', `/brands/${a}/settings/integrations/test`, { key: 'channel:not-an-id' })).status).toBe(404);
    expect((await call('POST', `/brands/${a}/settings/integrations/test`, { key: 'bogus' })).status).toBe(404);
    expect(((await call('GET', `/brands/${a}/settings/integrations`)).body.integrations as any[]).some((i) => i.key === `channel:${ch.id}`)).toBe(false);
  });
});
