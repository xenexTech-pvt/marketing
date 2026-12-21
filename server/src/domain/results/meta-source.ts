// Meta's Graph API insights for a Facebook Page post or an Instagram media object, with the Page's token. Each
// metric is asked for on its own, so a metric Meta does not offer for this post (or this API version) leaves only
// that number null. Metric names are from Meta's documentation for the pinned GRAPH_VERSION; check them on the
// first live run (docs/status.md).
import { ConnectorError, graph } from '../publish/index.ts';
import { NO_METRICS, type Metrics, type MetricsSource, type PostRef } from './metrics.ts';

type Graph = typeof graph;

const FACEBOOK_INSIGHTS: Partial<Record<keyof Metrics, string>> = { reach: 'post_total_media_view_unique', impressions: 'post_media_view', clicks: 'post_clicks' };
const INSTAGRAM_INSIGHTS: Partial<Record<keyof Metrics, string>> = { reach: 'reach', impressions: 'views', saves: 'saved', shares: 'shares', comments: 'comments', engagement: 'total_interactions' };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/** The value of the first metric in an insights answer (`values[0].value` or `total_value.value`). */
export function insightValue(body: any): number | null {
  const d = body?.data?.[0];
  return num(d?.values?.[0]?.value ?? d?.total_value?.value);
}

export class MetaMetricsSource implements MetricsSource {
  readonly id = 'meta' as const;
  private token: string;
  private call: Graph;
  constructor(token: string, call: Graph = graph) {
    this.token = token;
    this.call = call;
  }

  /** One metric; null when Meta does not offer it (an `unsupported` answer). Auth, scope, rate limits and outages propagate. */
  private async insight(id: string, metric: string): Promise<number | null> {
    try {
      return insightValue(await this.call(`${id}/insights`, { token: this.token, params: { metric }, timeoutSeconds: 20 }));
    } catch (e) {
      if (e instanceof ConnectorError && e.kind === 'unsupported') return null;
      throw e;
    }
  }

  async fetch(post: PostRef): Promise<Partial<Metrics>> {
    const out: Metrics = { ...NO_METRICS };
    if (post.platform === 'instagram') {
      for (const [k, metric] of Object.entries(INSTAGRAM_INSIGHTS)) out[k as keyof Metrics] = await this.insight(post.externalId, metric);
      return out;
    }
    if (post.platform !== 'facebook') throw new ConnectorError('unsupported', `No insights for ${post.platform}`);
    for (const [k, metric] of Object.entries(FACEBOOK_INSIGHTS)) out[k as keyof Metrics] = await this.insight(post.externalId, metric);
    const counts = await this.call(post.externalId, {
      token: this.token, timeoutSeconds: 20,
      params: { fields: 'shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)' },
    });
    const reactions = num(counts?.reactions?.summary?.total_count);
    out.comments = num(counts?.comments?.summary?.total_count);
    out.shares = num(counts?.shares?.count) ?? (reactions !== null || out.comments !== null ? 0 : null); // Meta leaves `shares` out when there are none
    // Engagement is reactions, comments and shares; null when Meta reported none of them.
    out.engagement = [reactions, out.comments, out.shares].some((x) => x !== null) ? (reactions ?? 0) + (out.comments ?? 0) + (out.shares ?? 0) : null;
    return out;
  }
}
