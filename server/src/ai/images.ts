// The image gateway: every picture Prachaar asks a model for goes through generateImages, as every text call goes through extract.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { config } from '../config.ts';
import type { Money } from '../contracts/common.ts';
import { tenantOf, withBrand } from '../db/tenant.ts';
import { estimateCost, recordCost, remainingMonthlyCap } from '../domain/costs/index.ts';
import { BudgetError, HttpError } from '../http/errors.ts';
import type { Ratio } from '../render/index.ts';
import { mockImages } from './images-mock.ts';
import { openrouterImages, type GeneratedImage } from './openrouter-images.ts';
import { imageModelEntry, type ImageModelEntry } from './registry.ts';

export type { GeneratedImage } from './openrouter-images.ts';
export type { ImageModelEntry } from './registry.ts';

export class ImagesUnavailable extends HttpError {
  constructor() {
    super(503, 'images_unavailable', 'Picture generation is not set up on this server: set IMAGE_MODEL');
  }
}

/** The image model in use. Throws ImagesUnavailable (503) when none is set, or an OpenRouter model has no key. */
export function imagesReady(): ImageModelEntry {
  if (!config.IMAGE_MODEL) throw new ImagesUnavailable();
  const entry = imageModelEntry(config.IMAGE_MODEL);
  if (entry.provider === 'openrouter' && !config.OPENROUTER_API_KEY) throw new ImagesUnavailable();
  return entry;
}

/** The price of `count` pictures at the image model's list price: one input "token" per picture. */
export function picturePrice(count: number): Money {
  return estimateCost(imagesReady().costKey, count, 0);
}

/**
 * Up to `count` pictures, in as few calls as the model allows. Each call checks the tenant's monthly cap (BudgetError,
 * shared with the text model and search) and reserves its price in a cost row under the tenant's lock, then settles the
 * row: the pictures that came back, or zero when the call fails. A failed call is never repeated here.
 */
export async function generateImages(o: {
  brandId: string; runType: string; runId: string; prompt: string; aspectRatio: Ratio; count: number;
}): Promise<{ images: GeneratedImage[]; providerCostUsd: string | null; model: string }> {
  const entry = imagesReady();
  const images: GeneratedImage[] = [];
  let reported: number | null = null;
  for (let left = o.count; left > 0; left -= entry.maxPerCall) {
    const n = Math.min(left, entry.maxPerCall);
    const estimate = estimateCost(entry.costKey, n, 0);
    const cost = { id: randomUUID(), brandId: o.brandId, runType: o.runType, runId: o.runId, model: entry.costKey };
    // As ai.extract and search: the check and a reserving cost row commit together under the tenant's lock.
    await withBrand(o.brandId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ai-cap:${await tenantOf(tx)}`}, 0))`);
      const remaining = await remainingMonthlyCap(tx);
      if (Number(estimate.npr) > Number(remaining.npr))
        throw new BudgetError(`These pictures may cost NPR ${estimate.npr}; NPR ${remaining.npr} of this month's AI budget is left`);
      await recordCost(tx, { ...cost, inputTokens: n, outputTokens: 0, ok: false });
    });
    let got: { images: GeneratedImage[]; costUsd: string | null };
    try {
      got =
        entry.provider === 'mock'
          ? await mockImages.run(o.prompt, o.aspectRatio, n)
          : await openrouterImages({ apiKey: config.OPENROUTER_API_KEY!, modelId: entry.modelId, prompt: o.prompt, aspectRatio: o.aspectRatio, count: n, ...(entry.resolution ? { resolution: entry.resolution } : {}) });
    } catch (e) {
      // shortcut: a call that timed out or lost its connection may still have been charged by the provider, and is
      // recorded here at zero. Reconcile with the provider's usage (the generation id) if that gap proves real.
      await withBrand(o.brandId, (tx) => recordCost(tx, { ...cost, inputTokens: 0, outputTokens: 0, ok: false }));
      throw e;
    }
    const kept = got.images.slice(0, n); // a provider that sends more than asked is paid for what was asked
    await withBrand(o.brandId, (tx) => recordCost(tx, { ...cost, inputTokens: kept.length, outputTokens: 0, ok: kept.length > 0 }));
    images.push(...kept);
    if (got.costUsd !== null) reported = (reported ?? 0) + Number(got.costUsd);
  }
  return { images, providerCostUsd: reported === null ? null : String(Number(reported.toFixed(6))), model: config.IMAGE_MODEL! };
}
