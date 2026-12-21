import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp } from '../../test-app.ts';

let t: TestDb;
let a: string;
let b: string;
const app = createApp();
const api = async (method: string, path: string) => {
  const res = await app.request(`/api/brands/${path}`, { method });
  return { status: res.status, body: (await res.json()) as any };
};
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await testDb();
  a = await t.makeBrand('A');
  b = await t.makeBrand('B');
  const one = async (sql: string, params: unknown[]) => (await t.adminQuery(sql, params))[0].id as string;
  ids.failed = await one(`insert into plan_runs (tenant_id, brand_id, kind, target_id, state, error, started_at) values ($1, $2, 'week', '2026-12-20', 'failed_retryable', 'The model is busy right now. Retry in a minute.', now()) returning id`, [t.tenantId, a]);
  ids.running = await one(`insert into watch_runs (tenant_id, brand_id, trigger, state, started_at) values ($1, $2, 'manual', 'running', now()) returning id`, [t.tenantId, a]);
  ids.done = await one(`insert into discovery_runs (tenant_id, brand_id, keywords, state) values ($1, $2, '{momo}', 'completed') returning id`, [t.tenantId, a]);
  ids.foreign = await one(`insert into watch_runs (tenant_id, brand_id, trigger, state) values ($1, $2, 'manual', 'completed') returning id`, [t.tenantId, b]);
  await t.adminQuery(`insert into cost_events (tenant_id, brand_id, run_type, run_id, provider, model, input_tokens, output_tokens, ok, rate_in_usd, rate_out_usd, usd_npr, cost_usd, cost_npr) values ($1, $2, 'plan_week', $3, 'mock', 'mock', 1, 1, true, 4, 20, 155, 0.5, 77.5)`, [t.tenantId, a, ids.failed]);
  const [draft] = [randomUUID()];
  ids.unknown = await one(
    `insert into publish_jobs (tenant_id, brand_id, draft_id, draft_version, payload_hash, channel_id, scheduled_at, idempotency_key, state, attempts, error)
     values ($1, $2, $3, 1, 'h', $4, now(), $5, 'unknown', 2, 'timed out after send') returning id`,
    [t.tenantId, a, draft, randomUUID(), randomUUID()],
  );
});
afterAll(() => t.close());

describe('workflow runs', () => {
  it('lists the brand’s runs across modules with state, cost, error and what can be done, and none of another brand’s', async () => {
    const { body } = await api('GET', `${a}/runs`);
    const by = Object.fromEntries(body.map((r: { id: string }) => [r.id, r]));
    expect(by[ids.foreign]).toBeUndefined();
    expect(by[ids.failed]).toMatchObject({ kind: 'plan', state: 'failed_retryable', canRetry: true, canCancel: false, cost: { usd: '0.5000', npr: '77.50' }, error: expect.stringContaining('busy') });
    expect(by[ids.running]).toMatchObject({ kind: 'research_watch', canCancel: true, canRetry: false });
    expect(by[ids.done]).toMatchObject({ kind: 'research_discovery', canCancel: false, canRetry: false, cost: null });
    expect(by[ids.unknown]).toMatchObject({ kind: 'publish', state: 'unknown', retries: 1, canRetry: false, canCancel: false });
  });

  it('never cancels or retries a publish send, and refuses a run that is not in the right state', async () => {
    for (const verb of ['retry', 'cancel']) expect((await api('POST', `${a}/runs/${ids.unknown}/${verb}`)).status).toBe(409);
    expect((await api('POST', `${a}/runs/${ids.done}/cancel`)).status).toBe(409);
    expect((await api('POST', `${a}/runs/${ids.done}/retry`)).status).toBe(409);
    expect(await t.adminQuery(`select 1 from audit_events where object_id = $1 and action like '%.retry'`, [ids.unknown])).toHaveLength(0);
  });

  it('answers a run of another brand, and an id that is not one, with 404; shows detail without steps when the engine has none', async () => {
    expect((await api('GET', `${a}/runs/${ids.foreign}`)).status).toBe(404);
    expect((await api('POST', `${a}/runs/${ids.foreign}/cancel`)).status).toBe(404);
    expect((await api('GET', `${a}/runs/not-an-id`)).status).toBe(404);
    const { status, body } = await api('GET', `${a}/runs/${ids.failed}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ stepsAvailable: false, steps: [], calls: 1, failedCalls: 0 });
  });
});
