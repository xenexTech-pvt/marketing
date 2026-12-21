import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { extract, mockAi } from '../../ai/index.ts';
import { createApp } from '../../test-app.ts';
import { isFinal } from '../../workflows/index.ts';
import { roleOf } from './catalog.ts';
import { RoleOffError } from './guard.ts';

let t: TestDb;
let brand: string;
let other: string;
const app = createApp();
const api = (method: string, path: string, body?: unknown) =>
  app.request(`/api/brands/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
const call = (b: string, runType: string) =>
  extract({ brandId: b, runType, runId: 'r1', system: 's', parts: [{ type: 'text', text: 'x' }], schema: z.object({ a: z.number() }) });

beforeAll(async () => {
  t = await testDb();
  brand = await t.makeBrand();
  other = await t.makeBrand();
});
afterAll(() => t.close());
beforeEach(async () => {
  mockAi.reset();
  await t.adminQuery('delete from cost_events');
  await t.adminQuery('delete from ai_role_settings');
});

describe('AI roles', () => {
  it('maps every call site run type to a role', () => {
    for (const [type, role] of [['studio_copy', 'copywriter'], ['research_discovery_keywords', 'researcher'], ['plan_week', 'strategist'], ['studio_picture', 'designer'], ['research_opportunities', 'analyst']] as const)
      expect(roleOf(type)?.key).toBe(role);
    expect(roleOf('test')).toBeUndefined();
  });

  it('leaves a run that hit a switched-off role retryable', () => {
    expect(isFinal(new RoleOffError('Copywriter'))).toBe(false);
  });

  it('lists the six roles, all on, with this month’s spend', async () => {
    mockAi.queue({ a: 1 });
    await call(brand, 'studio_copy');
    const body: any = await (await api("GET", `${brand}/roles`)).json();
    expect(body.roles.map((r: { key: string }) => r.key)).toEqual(['researcher', 'strategist', 'copywriter', 'designer', 'community_manager', 'analyst']);
    const copy = body.roles.find((r: { key: string }) => r.key === 'copywriter');
    expect(copy).toMatchObject({ enabled: true, calls: 1, inUse: true });
    expect(Number(copy.spend.npr)).toBeGreaterThan(0);
    expect(body.roles.find((r: { key: string }) => r.key === 'community_manager')).toMatchObject({ inUse: true, calls: 0 });
  });

  it('refuses a call of a switched-off role before any model call or cost row, for that brand only, and audits the switch', async () => {
    expect((await api('PUT', `${brand}/roles`, { role: 'copywriter', enabled: false })).status).toBe(200);
    await expect(call(brand, 'studio_copy')).rejects.toBeInstanceOf(RoleOffError);
    expect(mockAi.calls).toHaveLength(0);
    expect(await t.adminQuery('select 1 from cost_events')).toHaveLength(0);
    mockAi.queue({ a: 1 });
    await call(brand, 'plan_week'); // another role still runs
    await call(other, 'studio_copy').catch(() => undefined); // another brand is unaffected
    expect(mockAi.calls.length).toBeGreaterThanOrEqual(2);
    expect(await t.adminQuery(`select 1 from audit_events where brand_id = $1 and action = 'ai_role.disable'`, [brand])).toHaveLength(1);
    expect((await api('PUT', `${brand}/roles`, { role: 'copywriter', enabled: true })).status).toBe(200);
    mockAi.queue({ a: 1 });
    await expect(call(brand, 'studio_copy')).resolves.toBeDefined();
  });
});
