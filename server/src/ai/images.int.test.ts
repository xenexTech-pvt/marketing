import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../test/helpers.ts';
import { config } from '../config.ts';
import { BudgetError } from '../http/errors.ts';
import { generateImages, imagesReady, ImagesUnavailable, mockImages, picturePrice } from './index.ts';

let t: TestDb;
let brand: string;
const saved = { model: config.IMAGE_MODEL, key: config.OPENROUTER_API_KEY, cap: config.AI_MONTHLY_CAP_NPR };
beforeAll(async () => {
  t = await testDb();
  brand = await t.makeBrand();
});
afterAll(() => t.close());
beforeEach(async () => {
  mockImages.reset();
  await t.adminQuery('delete from cost_events');
});
afterEach(() => {
  config.IMAGE_MODEL = saved.model;
  config.OPENROUTER_API_KEY = saved.key;
  config.AI_MONTHLY_CAP_NPR = saved.cap;
});

const make = (count: number) => generateImages({ brandId: brand, runType: 'studio_picture', runId: 'run-1', prompt: 'Tea gardens at dawn', aspectRatio: '4:5', count });
const png = async () => ({ bytes: new Uint8Array(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#0f5257' } }).png().toBuffer()), mime: 'image/png', generationId: null });

describe('generateImages', () => {
  it('records one cost row per call, priced per picture', async () => {
    const r = await make(3);
    expect(r.images).toHaveLength(3);
    expect((await sharp(r.images[0]!.bytes).metadata()).format).toBe('png');
    expect(mockImages.calls).toEqual([{ prompt: 'Tea gardens at dawn', aspectRatio: '4:5', count: 3 }]);
    const rows = await t.adminQuery('select * from cost_events');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ run_type: 'studio_picture', provider: 'mock', model: 'image', input_tokens: 3, output_tokens: 0, ok: true });
    expect(Number(rows[0]!.cost_usd)).toBe(0.09);
    expect(picturePrice(3)).toEqual({ usd: '0.0900', npr: '13.96' });
  });

  it('splits a count over maxPerCall', async () => {
    config.IMAGE_MODEL = 'mock-single';
    expect((await make(3)).images).toHaveLength(3);
    expect(mockImages.calls.map((c) => c.count)).toEqual([1, 1, 1]);
    expect(await t.adminQuery('select input_tokens from cost_events')).toEqual([{ input_tokens: 1 }, { input_tokens: 1 }, { input_tokens: 1 }]);
  });

  it('refuses over the monthly cap before calling the provider', async () => {
    config.AI_MONTHLY_CAP_NPR = '0';
    await expect(make(3)).rejects.toBeInstanceOf(BudgetError);
    expect(mockImages.calls).toEqual([]);
    expect(await t.adminQuery('select * from cost_events')).toHaveLength(0);
  });

  it('settles a failed call at zero and rethrows', async () => {
    mockImages.queue(new Error('provider down'));
    await expect(make(3)).rejects.toThrow('provider down');
    const rows = await t.adminQuery('select * from cost_events');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ok: false, input_tokens: 0 });
    expect(Number(rows[0]!.cost_usd)).toBe(0);
  });

  it('settles for the pictures that came back', async () => {
    mockImages.queue([await png(), await png()]);
    expect((await make(3)).images).toHaveLength(2);
    expect(await t.adminQuery('select input_tokens, ok from cost_events')).toEqual([{ input_tokens: 2, ok: true }]);
  });

  it('refuses to repeat a call whose attempt already has a cost row, before calling the provider', async () => {
    const once = () => generateImages({ brandId: brand, runType: 'studio_picture', runId: 'run-1', prompt: 'p', aspectRatio: '1:1', count: 2, attempt: 'wf-1:0' });
    await once();
    await expect(once()).rejects.toThrow(expect.objectContaining({ retryable: true, message: expect.stringContaining('interrupted') }));
    expect(mockImages.calls).toHaveLength(1);
    expect(await t.adminQuery('select input_tokens from cost_events')).toEqual([{ input_tokens: 2 }]);
  });

  it('imagesReady throws ImagesUnavailable when IMAGE_MODEL is unset, or an OpenRouter model has no key', () => {
    config.IMAGE_MODEL = undefined;
    expect(imagesReady).toThrow(ImagesUnavailable);
    expect(() => imagesReady()).toThrow(expect.objectContaining({ status: 503, code: 'images_unavailable' }));
    config.IMAGE_MODEL = 'openrouter:qwen/qwen-image-3';
    config.OPENROUTER_API_KEY = undefined;
    expect(imagesReady).toThrow(ImagesUnavailable);
    config.OPENROUTER_API_KEY = 'k';
    expect(imagesReady()).toMatchObject({ provider: 'openrouter', modelId: 'qwen/qwen-image-3', maxPerCall: 6, resolution: '2K' });
  });
});
