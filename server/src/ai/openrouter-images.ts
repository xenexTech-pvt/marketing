// OpenRouter's image endpoint. Called only by generateImages (ai/images.ts), which checks the cap and records the cost.
import type { Ratio } from '../render/index.ts';
import { AiError } from './errors.ts';

export type GeneratedImage = { bytes: Uint8Array; mime: string; generationId: string | null };

const URL_IMAGES = 'https://openrouter.ai/api/v1/images';
const TIMEOUT_MS = 120_000;

type Answer = {
  id?: string;
  data?: { b64_json?: string; media_type?: string }[];
  usage?: { cost?: number };
  error?: { message?: string };
};

/** The provider's reason, as plain text and short: it is shown to the owner. */
const reason = (a: Answer | undefined, status: number) => (a?.error?.message ?? `HTTP ${status}`).replace(/\s+/g, ' ').slice(0, 300);

function failure(status: number, a: Answer | undefined): AiError {
  if (status === 402) return new AiError('OpenRouter credits are used up. Add credits on openrouter.ai, then retry.', true);
  if (status === 429) return new AiError('The image model is busy right now. Retry in a minute.', true);
  if (status === 502) return new AiError('The image model did not finish the pictures (OpenRouter does not charge for that). Retry.', true);
  return new AiError(`The image model refused the request: ${reason(a, status)}`, status >= 500);
}

/** One call: up to `count` pictures (a model may return fewer). Bytes are returned as sent; the caller checks they are images. */
export async function openrouterImages(
  o: { apiKey: string; modelId: string; prompt: string; aspectRatio: Ratio; count: number; resolution?: string },
  fetchFn: typeof fetch = fetch,
): Promise<{ images: GeneratedImage[]; costUsd: string | null }> {
  let res: Response;
  try {
    res = await fetchFn(URL_IMAGES, {
      method: 'POST',
      headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: o.modelId, prompt: o.prompt, n: o.count, aspect_ratio: o.aspectRatio, ...(o.resolution ? { resolution: o.resolution } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    // No cause: the error would carry the request, prompt included, into the run's stored error.
    throw new AiError(`The image model could not be reached: ${(e as Error).name === 'TimeoutError' ? 'no answer in 120 seconds' : (e as Error).message}`, true);
  }
  const a = (await res.json().catch(() => undefined)) as Answer | undefined;
  if (!res.ok) throw failure(res.status, a);
  const images = (a?.data ?? []).flatMap((d) =>
    d.b64_json ? [{ bytes: new Uint8Array(Buffer.from(d.b64_json, 'base64')), mime: d.media_type ?? 'image/png', generationId: a?.id ?? null }] : [],
  );
  const cost = a?.usage?.cost;
  return { images, costUsd: typeof cost === 'number' && Number.isFinite(cost) ? String(cost) : null };
}
