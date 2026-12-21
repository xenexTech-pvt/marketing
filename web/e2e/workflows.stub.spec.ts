import { expect, test, type Page } from '@playwright/test';

// Workflows (S21) and AI roles (S22) against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-12-21T06:00:00.000Z';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };

const run = (id: string, o: Record<string, unknown> = {}) => ({
  id, kind: 'plan', label: 'Week plan draft', state: 'completed', step: null, startedAt: NOW, finishedAt: NOW, createdAt: NOW, cost: null, retries: 0, error: null,
  canCancel: false, canRetry: false, note: null, ...o,
});
const RUNS = [
  run('00000000-0000-7000-8000-00000000aaa1', { state: 'failed_retryable', error: 'The model is busy right now. Retry in a minute.', canRetry: true, retries: 1, cost: { usd: '0.5000', npr: '77.50' } }),
  run('00000000-0000-7000-8000-00000000aaa2', { kind: 'import', label: 'Brand import', state: 'running', step: 'extract', canCancel: true }),
  run('00000000-0000-7000-8000-00000000aaa3', { kind: 'publish', label: 'Publish send', state: 'unknown', step: 'unknown', retries: 2, error: 'timed out after send', note: 'The post may be live. Check the page, then resolve it in the Calendar. A send with an unknown outcome is never retried.' }),
];
const detail = (r: ReturnType<typeof run>) => ({
  run: r, workflowId: r.id, stepsAvailable: true, calls: 2, failedCalls: 1,
  steps: [
    { index: 0, name: 'estimate', status: 'done', error: null, startedAt: NOW, finishedAt: NOW },
    { index: 1, name: 'model', status: 'failed', error: 'The model is busy right now.', startedAt: NOW, finishedAt: NOW },
  ],
});
const role = (key: string, name: string, o: Record<string, unknown> = {}) => ({
  key, name, purpose: `${name} purpose`, excludes: 'Publishing', allowedActions: ['Read approved facts'], model: 'claude-opus-5-5', inUse: true, enabled: true, calls: 3, spend: { usd: '0.1000', npr: '15.50' }, ...o,
});

async function open(page: Page, path: string, w: { changed: Record<string, object>; posts: string[]; puts: unknown[]; roles: ReturnType<typeof role>[]; runs: unknown; listStatus: number }) {
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    const m = route.request().method();
    const send = (data: unknown, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.pathname === '/api/brands') return send([brand]);
    if (url.pathname === `/api/brands/${B}`) return send(brand);
    if (url.pathname === `/api/brands/${B}/runs`) return w.listStatus === 200 ? send(w.runs) : send({ error: { code: 'internal', message: 'The engine did not answer.' } }, w.listStatus);
    const one = url.pathname.match(new RegExp(`/api/brands/${B}/runs/([^/]+)(?:/(cancel|retry))?$`));
    if (one) {
      let r = RUNS.find((x) => x.id === one[1])!;
      if (m === 'POST') {
        w.posts.push(`${one[2]} ${one[1]}`);
        w.changed[r.id] = { state: one[2] === 'retry' ? 'running' : 'cancelled', canRetry: false, canCancel: false };
      }
      r = { ...r, ...w.changed[r.id] };
      return send(detail(r));
    }
    if (url.pathname === `/api/brands/${B}/roles`) {
      if (m === 'PUT') {
        const body = route.request().postDataJSON() as { role: string; enabled: boolean };
        w.puts.push(body);
        w.roles = w.roles.map((r) => (r.key === body.role ? { ...r, enabled: body.enabled } : r));
      }
      return send({ month: '2026-12', roles: w.roles });
    }
    return send({ error: { code: 'not_stubbed', message: url.pathname } }, 404);
  });
  await page.goto(`/app/b/${B}/${path}`);
}
const world = () => ({ changed: {} as Record<string, object>, posts: [] as string[], puts: [] as unknown[], listStatus: 200, runs: RUNS as unknown, roles: [role('researcher', 'Researcher'), role('copywriter', 'Copywriter'), role('community_manager', 'Community manager', { inUse: false, calls: 0, spend: { usd: '0.0000', npr: '0.00' } })] });

test.describe('workflows', () => {
  test('lists runs with state, step, cost, retries and failure reason', async ({ page }) => {
    await open(page, 'workflows', world());
    await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible();
    const rows = page.getByRole('region', { name: 'Workflow runs' }).getByRole('row');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(1)).toContainText('Failed, can retry');
    await expect(rows.nth(1)).toContainText('The model is busy');
    await expect(rows.nth(1)).toContainText('NPR 77.50');
    await expect(rows.nth(2)).toContainText('extract');
    await expect(rows.nth(3)).toContainText('Outcome unknown');
  });

  test('detail shows the steps and retry resumes the run', async ({ page }) => {
    const w = world();
    await open(page, 'workflows', w);
    await page.locator('[data-run$="aaa1"]').getByRole('button', { name: 'Details' }).click();
    const d = page.getByRole('region', { name: 'Run detail' });
    await expect(d.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveCount(2);
    await expect(d.locator('[data-step-status="failed"]')).toContainText('The model is busy');
    await d.getByRole('button', { name: 'Retry from the failed step' }).click();
    await expect(d.getByRole('button', { name: 'Retry from the failed step' })).toHaveCount(0);
    expect(w.posts).toEqual(['retry 00000000-0000-7000-8000-00000000aaa1']);
  });

  test('an active run can be cancelled; a send with an unknown outcome offers neither retry nor cancel', async ({ page }) => {
    const w = world();
    await open(page, 'workflows', w);
    await page.locator('[data-run$="aaa2"]').getByRole('button', { name: 'Details' }).click();
    await page.getByRole('region', { name: 'Run detail' }).getByRole('button', { name: 'Cancel run' }).click();
    await expect.poll(() => w.posts).toEqual(['cancel 00000000-0000-7000-8000-00000000aaa2']);
    await page.locator('[data-run$="aaa3"]').getByRole('button', { name: 'Details' }).click();
    const d = page.getByRole('region', { name: 'Run detail' });
    await expect(d).toContainText('Do not retry');
    await expect(d.getByRole('button', { name: /Retry|Cancel/ })).toHaveCount(0);
  });

  test('empty and error states', async ({ page }) => {
    await open(page, 'workflows', { ...world(), runs: [] });
    await expect(page.getByText('No workflows have run')).toBeVisible();
    await page.unroute('**/api/**');
    await open(page, 'workflows', { ...world(), listStatus: 500 });
    await expect(page.locator('[data-state="error"]')).toContainText('The engine did not answer.');
  });
});

test.describe('AI roles', () => {
  test('shows each role with its model and spend, and the switch turns a role off for the brand', async ({ page }) => {
    const w = world();
    await open(page, 'roles', w);
    await expect(page.getByRole('heading', { level: 1, name: 'AI roles' })).toBeVisible();
    const copy = page.locator('[data-role="copywriter"]');
    await expect(copy).toContainText('claude-opus-5-5');
    await expect(copy).toContainText('NPR 15.50');
    await expect(page.locator('[data-role="community_manager"]')).toContainText('Not used yet');
    await copy.getByRole('switch').click();
    await expect(copy.getByRole('switch')).not.toBeChecked();
    expect(w.puts).toEqual([{ role: 'copywriter', enabled: false }]);
  });
});
