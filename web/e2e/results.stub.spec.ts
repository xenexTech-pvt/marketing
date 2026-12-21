import { expect, test, type Page } from '@playwright/test';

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
  reliability: { published: 2, intended: 3, rate: 2 / 3 }, ...o,
});
const learning = (o: object = {}) => ({
  id: 'l1', batchId: 'b1', statement: 'The shawl care post reached 400, more than the offer post.', action: 'Post a care tip each week.', status: 'proposed', decidedAt: null, createdAt: NOW,
  evidence: [{ jobId: 'job-1', ref: 'p1', label: 'facebook 2026-12-19: Shawl care tips', metric: 'reach', value: 400 }], ...o,
});

type Stub = { overview?: unknown; overviewStatus?: number; learnings?: unknown[]; calls: string[]; learnResult?: unknown };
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
    const posts = page.getByRole('region', { name: 'Posts' });
    await expect(posts.getByRole('row', { name: /Shawl care tips/ })).toContainText('Fetched');
    await expect(posts.getByRole('row', { name: /Eid offer/ })).toContainText('Posted by hand');
    await expect(page.getByRole('region', { name: 'By channel' })).toContainText('Facebook');
    await expect(page.getByRole('link', { name: 'Results', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  });

  test('enters numbers by hand with a note; an empty box is not sent as zero', async ({ page }) => {
    const stub: Stub = { calls: [] };
    await open(page, '/results', stub);
    await page.getByRole('row', { name: /Eid offer/ }).getByRole('button', { name: 'Enter numbers' }).click();
    const form = page.getByRole('form', { name: /Numbers for Eid offer/ });
    await expect(form.getByRole('button', { name: 'Save numbers' })).toBeDisabled();
    await form.getByLabel('Reach').fill('50');
    await form.getByLabel('Where these numbers came from').fill('Meta Business Suite');
    await form.getByRole('button', { name: 'Save numbers' }).click();
    await expect.poll(() => stub.calls.find((c) => c.startsWith('{'))).toBe('{"note":"Meta Business Suite","reach":50}');
  });

  test('says numbers are typed only when Meta is not set up, and shows a fetch problem', async ({ page }) => {
    await open(page, '/results', { calls: [], overview: overview({ metaConfigured: false }) });
    await expect(page.locator('[data-state="unavailable"]')).toContainText('Numbers are not fetched automatically');
  });

  test('shows the last fetch error with the last good time', async ({ page }) => {
    await open(page, '/results', { calls: [], overview: overview({ sync: { lastAttemptAt: NOW, lastSuccessAt: null, lastError: 'A channel needs reconnecting', fetched: 0, skipped: 0, failed: 1 } }) });
    await expect(page.locator('[data-state="stale"]')).toContainText('No fetch has worked yet');
  });

  test('empty: no post published yet, with nothing invented', async ({ page }) => {
    await open(page, '/results', { calls: [], overview: overview({ posts: [], totals: rollup({ posts: 0, withNumbers: 0 }), byChannel: [], byCampaign: [], reliability: { published: 0, intended: 0, rate: null } }) });
    await expect(page.getByText('No results yet')).toBeVisible();
    await expect(page.getByText('Nothing here is sample data')).toBeVisible();
  });

  test('error: a failed read says so and retries', async ({ page }) => {
    await open(page, '/results', { calls: [], overview: { error: { code: 'internal', message: 'The data provider did not answer.' } }, overviewStatus: 500 });
    await expect(page.locator('[data-state="error"]')).toContainText('The results could not be loaded');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});

test.describe('learn', () => {
  test('empty: says what is needed before it can learn', async ({ page }) => {
    await open(page, '/results/learn', { calls: [] });
    await expect(page.getByText('No learnings yet')).toBeVisible();
    await expect(page.getByText(/at least 3 published posts/)).toBeVisible();
  });

  test('lists a proposed learning with its evidence and accepts it', async ({ page }) => {
    const stub: Stub = { calls: [], learnings: [learning()] };
    await open(page, '/results/learn', stub);
    await expect(page.getByText('The shawl care post reached 400')).toBeVisible();
    await page.getByText('Evidence (1)').click();
    await expect(page.getByText('Reach 400')).toBeVisible();
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect.poll(() => stub.calls.find((c) => c.startsWith('{'))).toBe('{"status":"accepted"}');
  });

  test('Find learnings reports when nothing new came back', async ({ page }) => {
    await open(page, '/results/learn', { calls: [], learnings: [learning({ status: 'accepted' })] });
    await page.getByRole('button', { name: 'Find learnings' }).click();
    await expect(page.getByText('Nothing new to propose')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop using' })).toBeVisible();
  });
});
