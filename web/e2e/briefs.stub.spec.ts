import { expect, test, type Page } from '@playwright/test';

// The research workspace against a stubbed API. Bodies follow server/openapi.json; the server branch is not needed.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const money = (npr: string) => ({ npr, usd: (Number(npr) / 150).toFixed(4) });
const brand = { id: B, name: 'Pahad Tea', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en', 'ne'], status: 'active', createdAt: NOW };
const brief = (o: object = {}) => ({
  id: 'br-1', question: 'What do gift buyers in the Valley worry about when buying tea online?', scope: 'The Kathmandu Valley', budgetCapNpr: '300.00', freshnessMonths: 6,
  state: 'awaiting_approval', error: null, startedAt: null, finishedAt: null, estimate: money('18.40'), actual: null, findings: [], sources: [], assumptions: [], limits: [],
  counts: { evidence: 14 }, campaignId: null, createdAt: NOW, ...o,
});
const DONE = {
  state: 'completed', startedAt: NOW, finishedAt: NOW, actual: money('12.10'),
  findings: [
    { id: 'F1', title: 'Delivery speed is the top worry', detail: 'Mentioned in 31 of 120 reviews.', confidence: 'medium', hypothesis: false, stale: true, sourceIds: ['SRC-01', 'SRC-02'] },
    { id: 'F2', title: 'Gift boxes sell most before Tihar', detail: 'One source only.', confidence: 'low', hypothesis: true, stale: false, sourceIds: ['SRC-01'] },
  ],
  sources: [
    { id: 'SRC-01', name: 'Chiya Ghar, page changes', type: 'Competitor page', capturedAt: '2026-12-14T00:00:00.000Z', trust: 'high', stale: false, url: 'https://chiya.example/' },
    { id: 'SRC-02', name: 'Approved brand facts: positioning', type: 'First party', capturedAt: '2026-04-01T00:00:00.000Z', trust: 'high', stale: true, url: null },
  ],
  assumptions: ['Review sample skews to online buyers.'], limits: ['No data for buyers outside the Valley.'], counts: { evidence: 14, findings: 2, dropped: 0 },
};

type World = { calls: string[]; bodies: any[]; briefs: any[]; confirmFails?: boolean };

async function stub(page: Page, init: Partial<World> = {}) {
  const w: World = { calls: [], bodies: [], briefs: [], ...init };
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(`/api/brands/${B}`, '') || '/';
    const m = req.method();
    const body = req.postDataJSON?.() ?? null;
    w.calls.push(`${m} ${path}`);
    w.bodies.push(body);
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    let x: RegExpMatchArray | null;
    if (path === '/api/brands') return send([brand]);
    if (path === '/') return send(brand);
    if (path === '/costs') return send({ month: '2026-12', total: money('0'), cap: money('1000'), remaining: money('1000'), runs: [] });
    if (path === '/research/briefs' && m === 'GET') return send(w.briefs);
    if (path === '/research/briefs' && m === 'POST') { const b = brief({ question: body.question, scope: body.scope, budgetCapNpr: body.budgetCapNpr.toFixed(2), freshnessMonths: body.freshnessMonths }); w.briefs.unshift(b); return send(b, 201); }
    if ((x = path.match(/^\/research\/briefs\/([\w-]+)\/(confirm|cancel|retry|campaign|export)$/))) {
      const b = w.briefs.find((r: any) => r.id === x![1]);
      if (x[2] === 'confirm') {
        if (w.confirmFails) { Object.assign(b, { state: 'failed_retryable', error: 'The AI provider did not answer.' }); return send(b); }
        return send(Object.assign(b, DONE));
      }
      if (x[2] === 'retry') return send(Object.assign(b, { state: 'awaiting_approval', error: null }));
      if (x[2] === 'cancel') return send(Object.assign(b, { state: 'cancelled' }));
      if (x[2] === 'export') return route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'content-disposition': 'attachment; filename="research-2026-12-15-br-1.csv"' }, body: '"Question","q"\r\n' });
      Object.assign(b, { campaignId: 'camp-1' });
      return send({ brief: b, campaignId: 'camp-1' }, 201);
    }
    return send({ error: { code: 'not_stubbed', message: `${m} ${path}` } }, 404);
  });
  return w;
}

test('empty: no research yet, then ask, price, confirm and read the findings', async ({ page }) => {
  const w = await stub(page);
  await page.goto(`/app/b/${B}/research/briefs`);
  await expect(page.getByText('No research yet')).toBeVisible();
  await page.getByRole('button', { name: 'New research brief' }).first().click();
  const form = page.getByRole('form', { name: 'New research brief' });
  await form.getByLabel('Question').fill('What do gift buyers in the Valley worry about when buying tea online?');
  await form.getByLabel('Scope (optional)').fill('The Kathmandu Valley');
  await form.getByLabel('Freshness').selectOption('6');
  await form.getByRole('button', { name: 'Price this research' }).click();
  expect(w.bodies[w.calls.lastIndexOf('POST /research/briefs')]).toEqual({
    question: 'What do gift buyers in the Valley worry about when buying tea online?', scope: 'The Kathmandu Valley', budgetCapNpr: 300, freshnessMonths: 6,
  });

  const confirm = page.getByRole('region', { name: 'Confirm the cost' });
  await expect(confirm).toContainText('NPR 18.40');
  await confirm.getByRole('button', { name: 'Confirm and start' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'older than your 6 month freshness rule' })).toContainText('1 of 2 sources are older');
  const delivery = page.getByRole('article', { name: 'Delivery speed is the top worry' });
  await expect(delivery).toContainText('Confidence medium');
  await expect(delivery).toContainText('Stale');
  const hypo = page.getByRole('article', { name: 'Gift boxes sell most before Tihar' });
  await expect(hypo).toContainText('Hypothesis');
  await expect(hypo).not.toContainText('Confidence');

  const table = page.getByRole('table', { name: 'Sources the findings cite' });
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.getByRole('link', { name: /Chiya Ghar, page changes/ })).toHaveAttribute('href', 'https://chiya.example/');
  await expect(page.getByText('No data for buyers outside the Valley.')).toBeVisible();
});

test('ready: export CSV, then turn into a campaign brief and open it', async ({ page }) => {
  const w = await stub(page, { briefs: [brief(DONE)] });
  await page.goto(`/app/b/${B}/research/briefs`);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export as CSV' }).click();
  expect((await download).suggestedFilename()).toBe('research-2026-12-15-br-1.csv');

  await page.getByLabel('Campaign objective').selectOption('consideration');
  await page.getByRole('button', { name: 'Turn into campaign brief' }).click();
  expect(w.bodies[w.calls.lastIndexOf('POST /research/briefs/br-1/campaign')]).toEqual({ objective: 'consideration' });
  await expect(page.getByRole('link', { name: 'Open the campaign' })).toHaveAttribute('href', `/app/b/${B}/plan/campaigns/camp-1`);
});

test('error: a failed run offers a retry that prices it again', async ({ page }) => {
  await stub(page, { briefs: [brief()], confirmFails: true });
  await page.goto(`/app/b/${B}/research/briefs`);
  await page.getByRole('region', { name: 'Confirm the cost' }).getByRole('button', { name: 'Confirm and start' }).click();
  await expect(page.getByText('The research did not finish')).toBeVisible();
  await expect(page.getByText('The AI provider did not answer.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Confirm the cost' })).toBeVisible();
});

test('the brief form refuses a short question and a cap of zero before anything is sent', async ({ page }) => {
  const w = await stub(page);
  await page.goto(`/app/b/${B}/research/briefs`);
  await page.getByRole('button', { name: 'New research brief' }).first().click();
  const form = page.getByRole('form', { name: 'New research brief' });
  await form.getByLabel('Question').fill('Why');
  await expect(form.getByRole('button', { name: 'Price this research' })).toBeDisabled();
  await form.getByLabel('Question').fill('Why do buyers leave?');
  await form.getByLabel('Budget cap (NPR)').fill('0');
  await expect(form.getByRole('alert')).toContainText('more than 0');
  expect(w.calls).not.toContain('POST /research/briefs');
});
