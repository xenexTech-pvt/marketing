// OpenAI's image endpoint. Called only by generateImages (ai/images.ts), which checks the cap and records the cost.
import type { Ratio } from '../render/index.ts';
import { AiError } from './errors.ts';
import type { GeneratedImage } from './openrouter-images.ts';

const URL_IMAGES = 'https://api.openai.com/v1/images/generations';
const TIMEOUT_MS = 120_000;

/** The gpt-image models take three sizes; the nearest one stands in for each ratio and the renderer crops to the slide. */
const SIZE: Record<Ratio, string> = { '1:1': '1024x1024', '4:5': '1024x1536', '9:16': '1024x1536', '16:9': '1536x1024' };

type Answer = { created?: number; data?: { b64_json?: string }[]; error?: { message?: string } };

/** The provider's reason, as plain text and short: it is shown to the owner. */
const reason = (a: Answer | undefined, status: number) => (a?.error?.message ?? `HTTP ${status}`).replace(/\s+/g, ' ').slice(0, 300);

function failure(status: number, a: Answer | undefined): AiError {
  if (status === 401) return new AiError('OpenAI refused the API key. Check OPENAI_API_KEY on the server.', false);
  if (status === 429) return new AiError('The image model is busy, or the OpenAI account is out of credit. Check the account, then retry.', true);
  return new AiError(`The image model refused the request: ${reason(a, status)}`, status >= 500);
}

/** One call: up to `count` pictures. OpenAI sends no cost, so `costUsd` is null and the registry's price is what is recorded. */
export async function openaiImages(
  o: { apiKey: string; modelId: string; prompt: string; aspectRatio: Ratio; count: number; quality?: string },
  fetchFn: typeof fetch = fetch,
): Promise<{ images: GeneratedImage[]; costUsd: string | null }> {
  let res: Response;
  try {
    res = await fetchFn(URL_IMAGES, {
      method: 'POST',
      headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: o.modelId, prompt: o.prompt, n: o.count, size: SIZE[o.aspectRatio], ...(o.quality ? { quality: o.quality } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    // No cause: the error would carry the request, prompt included, into the run's stored error.
    throw new AiError(`The image model could not be reached: ${(e as Error).name === 'TimeoutError' ? 'no answer in 120 seconds' : (e as Error).message}`, true);
  }
  const a = (await res.json().catch(() => undefined)) as Answer | undefined;
  if (!res.ok) throw failure(res.status, a);
  const images = (a?.data ?? []).flatMap((d) =>
    d.b64_json ? [{ bytes: new Uint8Array(Buffer.from(d.b64_json, 'base64')), mime: 'image/png', generationId: null }] : [],
  );
  return { images, costUsd: null };
}
