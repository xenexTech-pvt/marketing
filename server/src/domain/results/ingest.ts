// The fetch of post numbers: every post published in the last 30 days that has an API channel, once a day
// (workflows/results-ingest.ts) or when the owner asks. A number the owner typed is never overwritten.
import { and, eq, sql } from 'drizzle-orm';
import { config } from '../../config.ts';
import { resultMetrics, resultSyncs } from '../../db/schema/results.ts';
import { withBrand, withTenant, type Tx } from '../../db/tenant.ts';
import { logger } from '../../log.ts';
import { audit } from '../audit/index.ts';
import { listBrands } from '../brands/index.ts';
import { getDraft as studioDraft } from '../studio/index.ts';
import { ConnectorError, listChannels, listPublished, openChannelSecret } from '../publish/index.ts';
import { hasAny, METRICS, testSource, type Metrics, type MetricsSource } from './metrics.ts';
import { MetaMetricsSource } from './meta-source.ts';

export const REFRESH_DAYS = 30;
const DAY = 86_400_000;

/** True when the five Meta settings are all present (the same test Publish uses before it connects a Page). */
export const metaConfigured = () => !!(config.META_APP_ID && config.META_APP_SECRET && config.META_CONFIG_ID && config.PUBLIC_URL && config.SECRETS_KEY);

export type SyncResult = { fetched: number; skipped: number; failed: number; error: string | null };

/** The draft's campaign, or null when the draft or its plan item is gone. */
export async function campaignOf(tx: Tx, brandId: string, draftId: string): Promise<string | null> {
  try {
    return (await studioDraft(tx, brandId, draftId, [])).campaignId;
  } catch {
    return null;
  }
}

export async function saveSync(tx: Tx, brandId: string, r: SyncResult, now: Date) {
  const set = {
    lastAttemptAt: now, lastError: r.error, fetched: r.fetched, skipped: r.skipped, failed: r.failed,
    ...(r.error ? {} : { lastSuccessAt: now }),
  };
  await tx.insert(resultSyncs).values({ brandId, ...set })
    .onConflictDoUpdate({ target: [resultSyncs.brandId], set });
}

/**
 * Fetches the numbers of one brand's recent posts. The login of a channel is opened here and goes no further than
 * the source built from it; only counts leave. A channel whose login or scope fails is skipped for the rest of the
 * run; a rate limit ends the run; one post failing never stops the others.
 */
export async function ingestBrand(brandId: string, o: { now?: Date; source?: MetricsSource | null } = {}): Promise<SyncResult> {
  const now = o.now ?? new Date();
  const result: SyncResult = { fetched: 0, skipped: 0, failed: 0, error: null };
  const from = new Date(now.getTime() - REFRESH_DAYS * DAY);
  const posts = await withBrand(brandId, async (tx) => {
    const published = await listPublished(tx, brandId, { from, to: new Date(now.getTime() + 1000) });
    const channels = new Map((await listChannels(tx, brandId)).map((c) => [c.id, c]));
    const manual = new Set((await tx.select({ jobId: resultMetrics.jobId }).from(resultMetrics).where(and(eq(resultMetrics.brandId, brandId), eq(resultMetrics.source, 'manual')))).map((r) => r.jobId));
    const sources = new Map<string, MetricsSource | null>();
    const out: { jobId: string; draftId: string; channelId: string; platform: string; externalId: string; publishedAt: Date; source: MetricsSource }[] = [];
    for (const p of published) {
      const ch = channels.get(p.channelId);
      if (!p.externalId || !p.publishedAt || p.manual || manual.has(p.jobId) || !ch || ch.mode !== 'api') {
        if (!manual.has(p.jobId)) result.skipped++;
        continue;
      }
      if (!sources.has(ch.id)) {
        let s: MetricsSource | null = o.source ?? testSource.current ?? null;
        if (!s && ch.connector === 'meta' && metaConfigured()) {
          const secret = await openChannelSecret(tx, brandId, ch.id).catch(() => null);
          s = secret?.token ? new MetaMetricsSource(secret.token) : null;
        }
        sources.set(ch.id, s);
      }
      const source = sources.get(ch.id);
      if (!source) {
        result.skipped++;
        continue;
      }
      out.push({ jobId: p.jobId, draftId: p.draftId, channelId: p.channelId, platform: p.platform ?? ch.platform, externalId: p.externalId, publishedAt: p.publishedAt, source });
    }
    return out;
  });

  const broken = new Set<string>();
  for (const p of posts) {
    if (broken.has(p.channelId)) {
      result.skipped++;
      continue;
    }
    let m: Partial<Metrics>;
    try {
      m = await p.source.fetch({ platform: p.platform, externalId: p.externalId, publishedAt: p.publishedAt });
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
      if (e.kind === 'rate_limited') {
        result.error = 'Meta is limiting requests; the rest waits for the next fetch';
        result.skipped += posts.length - posts.indexOf(p);
        break;
      }
      if (e.kind === 'auth' || e.kind === 'scope') {
        broken.add(p.channelId);
        result.error = e.kind === 'auth' ? 'A channel needs reconnecting before its numbers can be fetched' : 'Meta has not granted the insights permission for a channel';
      }
      if (e.kind === 'unsupported') result.skipped++;
      else result.failed++;
      logger.warn({ brandId, jobId: p.jobId, kind: e.kind }, 'results: fetching a post failed');
      continue;
    }
    if (!hasAny(m)) {
      result.skipped++; // Meta has no numbers for it yet
      continue;
    }
    await withBrand(brandId, async (tx) => {
      const campaignId = await campaignOf(tx, brandId, p.draftId);
      const v = Object.fromEntries(METRICS.map((k) => [k, m[k] ?? null])) as Metrics;
      await tx.insert(resultMetrics).values({ brandId, jobId: p.jobId, channelId: p.channelId, platform: p.platform, draftId: p.draftId, campaignId, ...v, source: 'meta', note: null, measuredAt: now })
        .onConflictDoUpdate({
          target: [resultMetrics.brandId, resultMetrics.jobId],
          set: { ...v, campaignId, source: 'meta', measuredAt: now },
          setWhere: sql`${resultMetrics.source} = 'meta'`, // never over a number the owner typed
        });
    });
    result.fetched++;
  }
  await withBrand(brandId, async (tx) => {
    await saveSync(tx, brandId, result, now);
    if (result.fetched || result.failed || result.error) await audit(tx, { brandId, actor: 'system', action: 'results.sync', objectType: 'result_sync', objectId: brandId, result: result.error || result.failed ? 'failed' : 'ok', reason: `${result.fetched} fetched, ${result.skipped} skipped, ${result.failed} failed${result.error ? `: ${result.error}` : ''}` });
  });
  return result;
}

/** Active brands of the tenant. */
export async function activeBrandIds(): Promise<string[]> {
  return (await withTenant(listBrands)).filter((b) => b.status === 'active').map((b) => b.id);
}
