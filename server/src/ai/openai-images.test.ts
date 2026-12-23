import { describe, expect, it } from 'vitest';
import { AiError } from './index.ts';
import { openaiImages } from './openai-images.ts';

// A 1x1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const ask = (fetchFn: typeof fetch) =>
  openaiImages({ apiKey: 'k', modelId: 'gpt-image-2.6-flare', prompt: 'p', aspectRatio: '4:5', count: 2, quality: 'medium' }, fetchFn);

describe('openaiImages', () => {
  it('posts model, prompt, n, size and quality to /v1/images/generations', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ data: [] }));
    }) as unknown as typeof fetch;
    await ask(fetchFn);
    expect(seen!.url).toBe('https://api.openai.com/v1/images/generations');
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(JSON.parse(seen!.init.body as string)).toEqual({ model: 'gpt-image-2.6-flare', prompt: 'p', n: 2, size: '1024x1536', quality: 'medium' });
  });

  it('decodes data[].b64_json as a PNG and reports no provider cost', async () => {
    const r = await ask(answer({ data: [{ b64_json: PNG }, {}] }));
    expect(r.images).toHaveLength(1);
    expect(Buffer.from(r.images[0]!.bytes).equals(Buffer.from(PNG, 'base64'))).toBe(true);
    expect(r.images[0]).toMatchObject({ mime: 'image/png', generationId: null });
    expect(r.costUsd).toBeNull();
  });

  it('maps 401 and 429 to AiError messages the owner can act on, and shows other refusals', async () => {
    const fail = (status: number, message = 'x') => ask(answer({ error: { message } }, status)).catch((e: unknown) => e as AiError);
    expect(await fail(401)).toMatchObject({ retryable: false, message: expect.stringContaining('OPENAI_API_KEY') });
    expect(await fail(429)).toMatchObject({ retryable: true, message: expect.stringContaining('credit') });
    expect(await fail(400, 'content policy')).toMatchObject({ retryable: false, message: expect.stringContaining('content policy') });
  });
});
