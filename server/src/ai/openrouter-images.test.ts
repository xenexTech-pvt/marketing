import { describe, expect, it } from 'vitest';
import { AiError } from './index.ts';
import { openrouterImages } from './openrouter-images.ts';

// A 1x1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const ask = (fetchFn: typeof fetch) =>
  openrouterImages({ apiKey: 'k', modelId: 'qwen/qwen-image-3', prompt: 'p', aspectRatio: '4:5', count: 3, resolution: '2K' }, fetchFn);

describe('openrouterImages', () => {
  it('posts model, prompt, n, aspect_ratio and resolution to /api/v1/images', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ data: [] }));
    }) as unknown as typeof fetch;
    await ask(fetchFn);
    expect(seen!.url).toBe('https://openrouter.ai/api/v1/images');
    expect(seen!.init.method).toBe('POST');
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(JSON.parse(seen!.init.body as string)).toEqual({ model: 'qwen/qwen-image-3', prompt: 'p', n: 3, aspect_ratio: '4:5', resolution: '2K' });
  });

  it('decodes data[].b64_json with its media_type and reads usage.cost', async () => {
    const r = await ask(answer({ id: 'gen-1', data: [{ b64_json: PNG, media_type: 'image/png' }], usage: { cost: 0.09 } }));
    expect(r.images).toHaveLength(1);
    expect(Buffer.from(r.images[0]!.bytes).equals(Buffer.from(PNG, 'base64'))).toBe(true);
    expect(r.images[0]).toMatchObject({ mime: 'image/png', generationId: 'gen-1' });
    expect(r.costUsd).toBe('0.09');
  });

  it('maps 402, 429 and 502 to AiError messages the owner can act on', async () => {
    const fail = (status: number, message = 'x') => ask(answer({ error: { message } }, status)).catch((e: unknown) => e as AiError);
    const credits = await fail(402);
    expect(credits).toBeInstanceOf(AiError);
    expect(credits).toMatchObject({ retryable: true, message: expect.stringContaining('OpenRouter credits are used up') });
    expect(await fail(429)).toMatchObject({ retryable: true, message: expect.stringContaining('busy') });
    expect(await fail(502)).toMatchObject({ retryable: true, message: expect.stringContaining('did not finish') });
    expect(await fail(400, 'aspect_ratio 7:3 is not supported')).toMatchObject({ retryable: false, message: expect.stringContaining('aspect_ratio 7:3 is not supported') });
  });
});
