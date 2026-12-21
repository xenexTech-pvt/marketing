// The numbers of one post and where they come from. A source answers only what the platform reported: a count
// it does not report is null, never zero, and nothing here invents a number.
import { ConnectorError } from '../publish/index.ts';

export const METRICS = ['reach', 'impressions', 'engagement', 'clicks', 'saves', 'shares', 'comments'] as const;
export type MetricKey = (typeof METRICS)[number];
export type Metrics = Record<MetricKey, number | null>;

export const NO_METRICS: Metrics = { reach: null, impressions: null, engagement: null, clicks: null, saves: null, shares: null, comments: null };
export const hasAny = (m: Partial<Metrics>) => METRICS.some((k) => m[k] != null);

/** A published post as a source needs to find it. */
export type PostRef = { platform: string; externalId: string; publishedAt: Date };

export interface MetricsSource {
  readonly id: 'meta' | 'fake';
  /** The post's numbers now. Throws ConnectorError: auth and scope end the channel's fetch, rate_limited ends the whole run. */
  fetch(post: PostRef): Promise<Partial<Metrics>>;
}

/**
 * A source for tests, and what an unconfigured server could use to exercise the flow: it answers only the numbers
 * given to set(); a post it knows nothing about is "not supported", so nothing is ever made up.
 */
export class FakeMetricsSource implements MetricsSource {
  readonly id = 'fake' as const;
  readonly calls: PostRef[] = [];
  private data = new Map<string, Partial<Metrics> | ConnectorError>();
  set(externalId: string, m: Partial<Metrics> | ConnectorError) {
    this.data.set(externalId, m);
    return this;
  }
  async fetch(post: PostRef): Promise<Partial<Metrics>> {
    this.calls.push(post);
    const m = this.data.get(post.externalId);
    if (m instanceof ConnectorError) throw m;
    if (!m) throw new ConnectorError('unsupported', 'The fake source has no numbers for this post');
    return m;
  }
}

/** Tests set current; the daily fetch uses it for any channel before looking at Meta. */
export const testSource: { current?: MetricsSource } = {};
