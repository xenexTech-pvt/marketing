import { APICallError, RetryError } from 'ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { testDb, type TestDb } from '../../test/helpers.ts';
import { BudgetError } from '../http/errors.ts';
import { AiError, extract, mockAi } from './index.ts';
import { mockModel } from './mock.ts';
import { modelEntry } from './registry.ts';

let t: TestDb;
let brand: string;
beforeAll(async () => {
  t = await testDb();
  brand = await t.makeBrand();
});
afterAll(() => t.close());
beforeEach(async () => {
  mockAi.reset();
  await t.adminQuery('delete from cost_events');
});

const schema = z.object({ name: z.string(), founded: z.number().int() });
const run = () =>
  extract({
    brandId: brand, runType: 'test', runId: 'run-1', system: 'Extract the brand.',
    parts: [{ type: 'text', text: '<source id="s1">Himal Tea House, founded 1998.</source>' }], schema,
  });
const costRows = () => t.adminQuery('select * from cost_events order by created_at');

describe('extract', () => {
  it('returns the parsed object and records one cost row with its rate snapshot', async () => {
    mockAi.queue({ name: 'Himal Tea House', founded: 1998 });
    const r = await run();
    expect(r.object).toEqual({ name: 'Himal Tea House', founded: 1998 });
    expect(Number(r.cost.npr)).toBeGreaterThan(0);
    const rows = await costRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ok: true, run_type: 'test', run_id: 'run-1', brand_id: brand,
      rate_in_usd: '4.000000', rate_out_usd: '20.000000', usd_npr: '155.0800',
    });
    expect(rows[0].input_tokens).toBeGreaterThan(0);
    expect(mockAi.calls[0]!.system).toContain('Extract the brand.');
    expect(mockAi.calls[0]!.parts).toEqual([{ type: 'text', text: '<source id="s1">Himal Tea House, founded 1998.</source>' }]);
  });

  it('makes exactly one repair call, then fails closed', async () => {
    mockAi.queue({ name: 'Himal' }, 'not json at all');
    await expect(run()).rejects.toMatchObject({ name: 'AiError', retryable: false });
    expect(mockAi.calls).toHaveLength(2);
    expect((await costRows()).map((r) => r.ok)).toEqual([false, false]);
  });

  it('succeeds when the repair answer is valid', async () => {
    mockAi.queue({ name: 'Himal' }, { name: 'Himal', founded: 1998 });
    expect((await run()).object).toEqual({ name: 'Himal', founded: 1998 });
    expect((await costRows()).map((r) => r.ok)).toEqual([false, true]);
  });

  it('throws BudgetError before calling when the estimate exceeds the remaining cap', async () => {
    await t.adminQuery(
      `insert into cost_events (tenant_id, brand_id, run_type, run_id, provider, model, input_tokens, output_tokens,
         ok, rate_in_usd, rate_out_usd, usd_npr, cost_usd, cost_npr)
       values ($1, $2, 'test', 'big', 'anthropic', 'claude-opus-5-5', 1, 1, true, 4, 20, 155.08, 32.24, 4999.99)`,
      [t.tenantId, brand],
    );
    mockAi.queue({ name: 'x', founded: 1 });
    await expect(run()).rejects.toBeInstanceOf(BudgetError);
    expect(mockAi.calls).toEqual([]);
  });

  it('lets only one of two concurrent calls spend the last of the cap', async () => {
    // 500 NPR left; each call may cost about 310 NPR (100k output tokens) and does.
    await t.adminQuery(
      `insert into cost_events (tenant_id, brand_id, run_type, run_id, provider, model, input_tokens, output_tokens,
         ok, rate_in_usd, rate_out_usd, usd_npr, cost_usd, cost_npr)
       values ($1, $2, 'test', 'big', 'anthropic', 'claude-opus-5-5', 1, 1, true, 4, 20, 155.08, 29.02, 4500)`,
      [t.tenantId, brand],
    );
    const answer = JSON.stringify({ name: 'x'.repeat(400_000), founded: 1 });
    mockAi.queue(answer, answer);
    // A real call takes seconds; so does this one.
    const generate = (mockModel as any).doGenerate;
    const slow = vi.spyOn(mockModel as any, 'doGenerate').mockImplementation(async (o) => {
      await new Promise((r) => setTimeout(r, 300));
      return generate.call(mockModel, o);
    });
    const big = () => extract({
      brandId: brand, runType: 'test', runId: 'run-2', system: 'Extract the brand.',
      parts: [{ type: 'text', text: 'Himal' }], schema, maxOutputTokens: 100_000,
    });
    const results = await Promise.allSettled([big(), big()]);
    slow.mockRestore();
    expect(results.filter((r) => r.status === 'rejected').map((r) => r.reason)).toEqual([expect.any(BudgetError)]);
    const [{ spent }] = await t.adminQuery(`select sum(cost_npr) as spent from cost_events`);
    expect(Number(spent)).toBeLessThanOrEqual(5000);
  });

  it('treats a refusal as final', async () => {
    mockAi.queue(mockAi.refusal);
    const e = await run().catch((err) => err);
    expect(e).toBeInstanceOf(AiError);
    expect(e.retryable).toBe(false);
    expect((await costRows()).map((r) => r.ok)).toEqual([false]);
  });

  it('passes no tools to the model', async () => {
    mockAi.queue({ name: 'Himal', founded: 1998 });
    await run();
    expect(mockAi.calls[0]!.tools ?? []).toEqual([]);
  });

  it('gives a model that thinks first room for its thinking on top of the answer cap', async () => {
    const answer = { name: 'Himal', founded: 1998 };
    mockAi.queue(answer, answer);
    const capped = () => extract({ brandId: brand, runType: 'test', runId: 'run-1', system: 'Extract the brand.', parts: [], schema, maxOutputTokens: 512 });
    await capped();
    expect(mockAi.calls[0]!.maxOutputTokens).toBe(512);

    const entry = modelEntry('mock');
    entry.thinkingTokens = 1000;
    try {
      await capped();
    } finally {
      delete entry.thinkingTokens;
    }
    expect(mockAi.calls[1]!.maxOutputTokens).toBe(1512);
  });

  describe('a provider 429', () => {
    // The SDK throws a RetryError holding the provider's error once its retries are used up.
    const rateLimited = async (message: string) => {
      const last = new APICallError({ message, url: 'https://x', requestBodyValues: {}, statusCode: 429 });
      const spy = vi.spyOn(mockModel as unknown as { doGenerate: () => Promise<unknown> }, 'doGenerate').mockRejectedValue(
        new RetryError({ message: `Failed after 3 attempts. Last error: ${message}`, reason: 'maxRetriesExceeded', errors: [last, last, last] }),
      );
      try {
        return await run().catch((err) => err);
      } finally {
        spy.mockRestore();
      }
    };

    it('says a used-up daily limit in plain words and stays retryable', async () => {
      const e = await rateLimited('Rate limit exceeded: free-models-per-day. Add 10 credits: https://openrouter.ai/settings/credits');
      expect(e).toBeInstanceOf(AiError);
      expect(e.retryable).toBe(true);
      expect(e.message).toContain('00:00 UTC');
      expect(e.message).not.toContain('openrouter');
    });

    it('calls any other 429 busy and stays retryable', async () => {
      const e = await rateLimited('Rate limit exceeded: free-models-per-min');
      expect(e).toBeInstanceOf(AiError);
      expect(e.retryable).toBe(true);
      expect(e.message).toContain('busy');
    });
  });
});
