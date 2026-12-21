import { describe, expect, it } from 'vitest';
import { ConnectorError } from '../publish/index.ts';
import { insightValue, MetaMetricsSource } from './meta-source.ts';

const insights = (v: number) => ({ data: [{ values: [{ value: v }] }] });

describe('Meta insights', () => {
  it('reads both answer shapes and rejects anything that is not a count', () => {
    expect(insightValue(insights(12))).toBe(12);
    expect(insightValue({ data: [{ total_value: { value: 7 } }] })).toBe(7);
    expect(insightValue({ data: [] })).toBeNull();
    expect(insightValue({ data: [{ values: [{ value: 'x' }] }] })).toBeNull();
    expect(insightValue({ data: [{ values: [{ value: -1 }] }] })).toBeNull();
  });

  it('builds a Facebook post from insights and counts; a metric Meta does not offer stays null', async () => {
    const seen: string[] = [];
    const src = new MetaMetricsSource('tok', async (path, o) => {
      seen.push(path + (o.params?.metric ? `:${o.params.metric}` : ''));
      if (o.params?.metric === 'post_clicks') throw new ConnectorError('unsupported', 'invalid metric');
      if (path.endsWith('/insights')) return insights(o.params!.metric === 'post_media_view' ? 900 : 400);
      return { reactions: { summary: { total_count: 30 } }, comments: { summary: { total_count: 4 } } }; // no `shares` key: none
    });
    const m = await src.fetch({ platform: 'facebook', externalId: '1_2', publishedAt: new Date() });
    expect(m).toMatchObject({ reach: 400, impressions: 900, clicks: null, saves: null, comments: 4, shares: 0, engagement: 34 });
  });

  it('lets an auth failure or a rate limit out so the run can stop', async () => {
    const src = new MetaMetricsSource('tok', async () => {
      throw new ConnectorError('auth', 'expired');
    });
    await expect(src.fetch({ platform: 'instagram', externalId: '9', publishedAt: new Date() })).rejects.toMatchObject({ kind: 'auth' });
  });

  it('has no insights for another platform', async () => {
    await expect(new MetaMetricsSource('t').fetch({ platform: 'x', externalId: '1', publishedAt: new Date() })).rejects.toMatchObject({ kind: 'unsupported' });
  });
});
