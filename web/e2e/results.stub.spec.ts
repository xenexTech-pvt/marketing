import { expect, test, type Page } from './signed';

// The Results and Learn screens against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-12-21T06:00:00.000Z';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };

const none = { reach: null, impressions: null, engagement: null, clicks: null, saves: null, shares: null, comments: null };
const rollup = (o: object = {}) => ({ key: 'all', label: 'All posts', posts: 2, withNumbers: 1, ...none, engagementRate: { value: null, numerator: 0, denominator: 0 }, ctr: { value: null, numerator: 0, denominator: 0 }, ...o });
const post = (o: object = {}) => ({
  jobId: 'job-1', draftId: 'd1', title: 'Shawl care tips', kind: 'static', platform: 'facebook', accountName: '@himal', externalUrl: 'https://facebook.com/1', publishedAt: '2026-12-19T04:00:00.000Z',
  manual: false, campaignId: null, campaignName: null, metrics: { ...none, reach: 400, engagement: 20, saves: null }, source: 'meta', note: null, measuredAt: '2026-12-21T01:00:00.000Z', ...o,
});
const overview = (o: object = {}) => ({
  days: 30, from: '2026-11-21T06:00:00.000Z', to: NOW, metaConfigured: true, sync: { lastAttemptAt: NOW, lastSuccessAt: '2026-12-21T01:00:00.000Z', lastError: null, fetched: 1, skipped: 1, failed: 0 },
  posts: [post(), post({ jobId: 'job-2', title: 'Eid offer', metrics: null, source: null, measuredAt: null, manual: true })],
  totals: rollup({ reach: 400, engagement: 20, engagementRate: { value: 0.05, numerator: 20, denominator: 400 } }),
  byChannel: [rollup({ key: 'facebook', label: 'facebook', reach: 400, engagement: 20, engagementRate: { value: 0.05, numerator: 20, denominator: 400 } })],
  byCampaign: [rollup({ key: '', label: 'No campaign' })],
  reliability: { published: 2, intended: 3, rate: 2 / 3 },
  paid: { spendNpr: 1500, impressions: 9000, clicks: 120, leads: 5, conversions: null, costPerLeadNpr: 300, costPerConversionNpr: null, days: 2, campaigns: 1 }, ...o,
});
const learning = (o: object = {}) => ({
  id: 'l1', batchId: 'b1', statement: 'The shawl care post reached 400, more than the offer post.', action: 'Post a care tip each week.', status: 'proposed', decidedAt: null, createdAt: NOW,
  evidence: [{ jobId: 'job-1', ref: 'p1', label: 'facebook 2026-12-19: Shawl care tips', metric: 'reach', value: 400 }], ...o,
});

const variant = (draftId: string, label: string) => ({ draftId, label, posts: 0, withNumbers: 0, value: null, numerator: null, denominator: null });

type Stub = { outcomes?: any[]; experiments?: any[]; overview?: unknown; overviewStatus?: number; learnings?: unknown[]; calls: string[]; learnResult?: unknown };
async function open(page: Page, path: string, stub: Stub) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const send = (data: unknown, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(data) });
    const p = url.pathname;
    if (p === '/api/brands') return send([brand]);
    if (p === `/api/brands/${B}`) return send(brand);
    stub.calls.push(`${req.method()} ${p}`);
    if (p === `/api/brands/${B}/results`) return send(stub.overview ?? overview(), stub.overviewStatus);
    if (p === `/api/brands/${B}/results/sync`) return send({ fetched: 1, skipped: 0, failed: 0, error: null });
    if (p === `/api/brands/${B}/results/jobs/job-2/metrics`) { stub.calls.push(req.postData() ?? ''); return send({ ...none, reach: 50 }); }
    if (p === `/api/brands/${B}/results/learnings` && req.method() === 'GET') return send(stub.learnings ?? []);
    if (p === `/api/brands/${B}/results/learn`) return send(stub.learnResult ?? { created: [], dropped: 0 });
    if (p === `/api/brands/${B}/results/learnings/l1`) { stub.calls.push(req.postData() ?? ''); return send(learning({ status: 'accepted' })); }
    if (p === `/api/brands/${B}/results/funnel`) return send({ days: 30, steps: [
      { key: 'reached', label: 'Reached', value: 18420, source: 'results' }, { key: 'clicks', label: 'Link clicks', value: 387, source: 'results' }, { key: 'leads', label: 'Leads', value: stub.outcomes?.length ? 46 : null, source: 'entered' },
      { key: 'customers', label: 'Customers', value: null, source: 'entered' }, { key: 'orders', label: 'Orders', value: null, source: 'entered' }, { key: 'revenue_npr', label: 'Revenue (NPR)', value: null, source: 'entered' }], entries: stub.outcomes ?? [] });
    if (p === `/api/brands/${B}/results/outcomes` && req.method() === 'POST') {
      stub.calls.push(req.postData() ?? '');
      const o = { id: 'oc1', ...JSON.parse(req.postData()!), campaignId: null, campaignName: null, enteredBy: 'Owner', createdAt: NOW };
      (stub.outcomes ??= []).push(o);
      return send(o, 201);
    }
    if (p === `/api/brands/${B}/results/experiments/variants`) return send([{ draftId: 'd1', label: 'Short video', channel: 'instagram', day: '2026-12-20', status: 'draft' }, { draftId: 'd2', label: 'Carousel', channel: 'instagram', day: '2026-12-20', status: 'draft' }]);
    if (p === `/api/brands/${B}/results/experiments` && req.method() === 'GET') return send(stub.experiments ?? []);
    if (p === `/api/brands/${B}/results/experiments` && req.method() === 'POST') {
      stub.calls.push(req.postData() ?? '');
      const e = { id: 'e1', number: 1, code: 'EXP-001', ...JSON.parse(req.postData()!), status: 'draft', startsOn: null, endsOn: null, conclusion: null, createdAt: NOW, a: variant('d1', 'Short video'), b: variant('d2', 'Carousel'), result: { state: 'no_data', leader: null, pValue: null, note: 'Not started. Start it, publish both variants, and the numbers of the posts made from now on are compared.' } };
      (stub.experiments ??= []).push(e);
      return send(e, 201);
    }
    if (p === `/api/brands/${B}/results/competitors`) return send({ days: 30, total: 3, ownPosts: 2, rows: [{ competitorId: 'c1', name: 'Himalayan Leaf', observations: 2, share: 2 / 3, types: { price_change: 2 } }, { competitorId: 'c2', name: 'Everest Chai House', observations: 1, share: 1 / 3, types: { new_offer: 1 } }], note: 'Share of the changes the watch saw.' });
    if (p === `/api/brands/${B}/results/cost`) return send({ days: 30, spendNpr: '12.50', calls: 4, attributedNpr: '9.00', perPostNpr: '4.50', perClickNpr: '0.03', perThousandReachNpr: '1.20', perLeadNpr: null, leads: null,
      posts: [{ jobId: 'job-1', title: 'Shawl care tips', platform: 'facebook', publishedAt: '2026-12-19T04:00:00.000Z', spendNpr: '9.00', reach: 400, clicks: 12 }, { jobId: 'job-2', title: 'Eid offer', platform: 'facebook', publishedAt: '2026-12-19T05:00:00.000Z', spendNpr: null, reach: null, clicks: null }], note: 'Only the AI cost Prachaar records is counted.' });
    return send({ error: { code: 'not_stubbed', message: p } }, 404);
  });
  await page.goto(`/app/b/${B}${path}`);
}

test.describe('results', () => {
  test('shows the totals, roll-ups and each post, with a dash where nothing was reported', async ({ page }) => {
    await open(page, '/results', { calls: [] });
    await expect(page.getByRole('heading', { level: 1, name: 'Results' })).toBeVisible();
    const stats = page.locator('dl[aria-label="This period"]');
    await expect(stats).toContainText('400');
    await expect(stats).toContainText('5.0%');
    await expect(stats).toContainText('2 of 3 publish actions reconciled');
    await expect(page.locator('dl[aria-label="Paid media"]')).toContainText('NPR 1,500');
    const posts = page.getByRole('region', { name: 'Posts' });
    await expect(posts.getByRole('row', { name: /Shawl care tips/ })).toContainText('Fetched');
    await expect(posts.getByRole('row', { name: /Eid offer/ })).toContainText('Posted by hand');
    await expect(page.getByRole('region', { name: 'By channel' })).toContainText('Facebook');
    await expect(page.getByRole('link', { name: 'Results', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('learn', () => {
  test('lists a proposed learning with its evidence and accepts it', async ({ page }) => {
    const stub: Stub = { calls: [], learnings: [learning()] };
    await open(page, '/results/learn', stub);
    await expect(page.getByText('The shawl care post reached 400')).toBeVisible();
    await page.getByText('Evidence (1)').click();
    await expect(page.getByText('Reach 400')).toBeVisible();
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect.poll(() => stub.calls.find((c) => c.startsWith('{'))).toBe('{"status":"accepted"}');
  });
});

test.describe('results tabs', () => {
  test('funnel shows reach and clicks from posts, leaves the typed steps empty, and adds a figure with its source', async ({ page }) => {
    const stub: Stub = { calls: [] };
    await open(page, '/results/funnel', stub);
    const steps = page.getByRole('region', { name: 'Content to revenue' });
    await expect(steps).toContainText('18,420');
    await expect(steps.getByText('Nothing entered').first()).toBeVisible();
    await page.getByLabel('Amount').fill('46');
    await page.getByLabel('Where this came from').fill('Shop notebook');
    await page.getByRole('button', { name: 'Add figure' }).click();
    await expect.poll(() => stub.calls.find((c) => c.startsWith('{'))).toContain('"note":"Shop notebook"');
    await expect(page.getByRole('region', { name: 'Typed-in figures' })).toContainText('Shop notebook');
  });

  test('experiments creates an A/B record from two drafts', async ({ page }) => {
    const stub: Stub = { calls: [] };
    await open(page, '/results/experiments', stub);
    await expect(page.locator('[data-state="empty"]')).toContainText('No experiments yet');
    await page.getByLabel('Hypothesis').fill('A short video beats a carousel');
    await page.getByLabel('Variant A').selectOption('d1');
    await page.getByLabel('Variant B').selectOption('d2');
    await page.getByRole('button', { name: 'Create experiment' }).click();
    const card = page.getByRole('article', { name: /EXP-001/ });
    await expect(card).toContainText('A short video beats a carousel');
    await expect(card).toContainText('Not started');
    expect(stub.calls.find((c) => c.startsWith('{'))).toContain('"variantA":"d1"');
  });

  test('competitors shows share of the changes the watch saw', async ({ page }) => {
    await open(page, '/results/competitors', { calls: [] });
    const row = page.getByRole('row', { name: /Himalayan Leaf/ });
    await expect(row).toContainText('67%');
    await expect(page.getByText('you published 2 posts')).toBeVisible();
  });

  test('cost shows spend per post and a dash where no cost was recorded', async ({ page }) => {
    await open(page, '/results/cost', { calls: [] });
    await expect(page.getByRole('row', { name: /Shawl care tips/ })).toContainText('NPR 9.00');
    await expect(page.getByRole('row', { name: /Eid offer/ })).toContainText('–');
    await expect(page.getByLabel('Cost this period')).toContainText('NPR 4.50');
  });
});
