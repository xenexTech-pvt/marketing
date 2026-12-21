import { expect, test, type Page } from '@playwright/test';

// The cost screen against a stubbed API. Bodies follow server/openapi.json; the server branch is not needed.
const B = 'brand-1';
const NOW = '2026-11-14T06:00:00.000Z';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const money = (npr: string) => ({ npr, usd: (Number(npr) / 155.08).toFixed(4) });

const costs = (o: object = {}) => ({
  month: '2026-11', total: money('1000.00'), cap: money('5000.00'), remaining: money('3500.00'), failed: money('100.00'),
  models: [{ provider: 'anthropic', model: 'claude-opus-5-5', calls: 4, failedCalls: 1, inputTokens: 40000, outputTokens: 5000, cost: money('900.00') }, { provider: 'serper', model: 'web', calls: 10, failedCalls: 0, inputTokens: 0, outputTokens: 0, cost: money('100.00') }],
  daily: [{ date: '2026-11-12', calls: 6, cost: money('400.00') }, { date: '2026-11-14', calls: 8, cost: money('600.00') }],
  runs: [
    { runType: 'plan_draft', runId: '0192aaaa-1111', calls: 3, failedCalls: 1, inputTokens: 30000, outputTokens: 4000, cost: money('700.00'), lastAt: '2026-11-14T04:00:00.000Z' },
    { runType: 'studio_run', runId: '0192bbbb-2222', calls: 1, failedCalls: 0, inputTokens: 10000, outputTokens: 1000, cost: money('200.00'), lastAt: '2026-11-12T04:00:00.000Z' },
    { runType: 'plan_draft', runId: '0192cccc-3333', calls: 10, failedCalls: 0, inputTokens: 0, outputTokens: 0, cost: money('100.00'), lastAt: '2026-11-12T03:00:00.000Z' },
  ],
  ...o,
});

async function open(page: Page, body: unknown, status = 200) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const send = (data: unknown, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === `/api/brands/${B}`) return send(brand);
    if (path === `/api/brands/${B}/costs`) return send(body, status);
    return send({ error: { code: 'not_stubbed', message: path } }, 404);
  });
  await page.goto(`/app/b/${B}/costs`);
}

test.describe('cost and usage', () => {
  test('shows the month, the projection, what is left of the cap and the failures', async ({ page }) => {
    await open(page, costs());
    await expect(page.getByRole('heading', { level: 1, name: 'Cost and usage' })).toBeVisible();
    const stats = page.locator('dl[aria-label="This month"]');
    await expect(stats).toContainText('NPR 1,000.00');
    await expect(stats).toContainText('NPR 3,500.00');
    await expect(stats).toContainText('of NPR 5,000.00');
    await expect(stats).toContainText('10.0% of what was spent');
    // 1000 over 14 days, projected over 30: 2142.86
    await expect(stats).toContainText('NPR 2,142.86');
    await expect(page.getByRole('progressbar', { name: 'Share of the monthly cap used' })).toHaveAttribute('aria-valuenow', '30');
    await expect(page.getByText('50% not reached')).toBeVisible();
        await expect(page.getByText('100% not reached, stops spend')).toBeVisible();
    await expect(page.getByText('The monthly AI cap is reached')).toHaveCount(0);
    await expect(page.getByRole('img', { name: 'Daily spend this month, NPR' })).toBeVisible();
  });

  test('adds runs up by task and lists models and runs', async ({ page }) => {
    await open(page, costs());
    const task = page.locator('section', { has: page.getByRole('heading', { name: 'By task' }) });
    await expect(task.getByRole('row', { name: /Plan draft/ })).toContainText('NPR 800.00');
    await expect(task.getByRole('row', { name: /Plan draft/ })).toContainText('13'); // calls
    await expect(task.getByRole('row', { name: /Studio run/ })).toContainText('NPR 200.00');
    const model = page.locator('section', { has: page.getByRole('heading', { name: 'By model' }) });
    await expect(model.getByRole('row', { name: /claude-opus-5-5/ })).toContainText('40,000 / 5,000');
    const runs = page.locator('section', { has: page.getByRole('heading', { name: 'By run' }) });
    await expect(runs.getByRole('row')).toHaveCount(4);
  });

  test('says so when the cap is reached', async ({ page }) => {
    await open(page, costs({ remaining: money('0.00') }));
    await expect(page.locator('[data-state="error"]')).toContainText('The monthly AI cap is reached');
    await expect(page.getByText('100% reached, stops spend')).toBeVisible();
  });

  test('empty: no cost yet, with nothing invented', async ({ page }) => {
    await open(page, costs({ runs: [], models: [], daily: [], total: money('0.00'), failed: money('0.00') }));
    await expect(page.getByText('No cost recorded yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export cost report' })).toBeDisabled();
  });

  test('error: a failed read says so and retries', async ({ page }) => {
    await open(page, { error: { code: 'internal', message: 'The data provider did not answer.' } }, 500);
    await expect(page.locator('[data-state="error"]')).toContainText('The cost and usage could not be loaded');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('exports the report as CSV', async ({ page }) => {
    await open(page, costs());
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export cost report' }).click()]);
    expect(download.suggestedFilename()).toBe('cost-2026-11.csv');
    const text = await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8');
    expect(text.split('\r\n')[0]).toBe('kind,type_or_provider,id_or_model_or_day,calls,failed_calls,input_tokens,output_tokens,cost_npr,cost_usd');
    expect(text).toContain('run,plan_draft,0192aaaa-1111,3,1,30000,4000,700.00,');
    expect(text).toContain('day,,2026-11-14,8,');
  });

  test('is in the navigation', async ({ page }) => {
    await open(page, costs());
    await expect(page.getByRole('link', { name: 'Cost', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  });
});
