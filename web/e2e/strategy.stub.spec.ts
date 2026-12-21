import { expect, test, type Page } from '@playwright/test';

// S08 Strategy and S09 Campaign workspace against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const money = (npr: string) => ({ npr, usd: (Number(npr) / 150).toFixed(4) });
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const ready = { facts: true, channels: true };

const kpis = [
  { id: 'g', parentId: null, name: 'Winter revenue target', target: 'NPR 600,000', baseline: null, note: 'Owner R. Adhikari', role: 'goal' },
  { id: 'l', parentId: 'g', name: 'Qualified leads', target: '120', baseline: '31 in Nov', note: '', role: 'primary' },
];
const strategy = (o: object = {}) => ({
  id: 's-1', status: 'draft', version: 1, approvedAt: null, goal: 'Winter tea sales', goalOwner: 'R. Adhikari', startsOn: '2026-12-15', endsOn: '2026-12-31', kpis,
  category: 'Premium Nepali tea', promise: 'Ilam leaf, delivered warm.', differentiators: ['Single-origin'], prohibitedClaims: ['Organic'],
  offer: 'Gift box of 3 tins', offerTerms: 'Order by 31 Dec', marginFloorPct: '35.00', totalBudgetNpr: '40000.00', paidMediaNpr: '0.00', aiCapNpr: '11000.00', budgetChange: null, updatedAt: NOW, ...o,
});
const campaign = (o: object = {}) => ({ id: 'c-1', name: 'Winter chai launch', objective: 'conversion', status: 'active', startsOn: '2026-12-15', endsOn: '2026-12-31', segmentId: null, opportunityId: null, budgetNpr: '6000', primaryKpi: null, kpiTarget: null, kpiBaseline: null, pausedAt: null, pausedBy: null, createdAt: NOW, ...o });
const stage = (key: string, label: string, state: string, detail: string | null = null) => ({ key, label, state, detail });
const workspace = (o: object = {}) => ({
  campaign: campaign(), strategy: { status: 'approved', version: 3 }, kpi: { name: 'Qualified leads', target: '120', baseline: '31 in Nov', fromStrategy: true },
  stages: [stage('research', 'Research', 'done'), stage('brief', 'Brief', 'done', 'Approved version 2'), stage('matrix', 'Content plan', 'done', '5 planned posts'), stage('variants', 'Drafts', 'waiting', '3 of 5 ready'), stage('qa', 'Checks', 'done'), stage('approval', 'Approval', 'waiting', '3 waiting'), stage('publish', 'Publish', 'not_started'), stage('measure', 'Measure', 'not_started', 'Results are not built yet')],
  cost: { estimate: money('6'), actual: '1236.00', failed: '96.00', failedCalls: 2, calls: 9, cap: '6000', usedPercent: 21, overBudget: false, blockedAt: null, blockedEstimate: null },
  pause: { paused: false, pausedAt: null, pausedBy: null },
  risks: [{ severity: 'danger', text: 'Never claim: Organic', source: 'Strategy, prohibited claims' }],
  timeline: [{ itemId: 'i-1', day: '2026-12-16', channel: 'facebook', format: 'image', idea: 'Gift box reveal', draftId: 'd-1', draft: 'ready', approval: 'waiting', publishedAt: null, publishedUrl: null }],
  audience: { segment: { id: 'sg', name: 'Urban gift buyers' }, facts: [] }, assets: [], approvals: [{ draftId: 'd-1', channel: 'facebook', day: '2026-12-16', state: 'waiting' }], ...o,
});

type World = { stale?: boolean; strategy: any; ws: any; calls: string[]; bodies: Record<string, any> };

async function stub(page: Page, init: Partial<World> = {}) {
  const w: World = { strategy: null, ws: workspace(), calls: [], bodies: {}, ...init };
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(`/api/brands/${B}`, '') || '/';
    const m = req.method();
    const body = req.postDataJSON?.() ?? null;
    w.calls.push(`${m} ${path}`);
    w.bodies[`${m} ${path}`] = body;
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === '/') return send(brand);
    if (path === '/plan/strategy' && m === 'GET') return send({ strategy: w.strategy });
    if (path === '/plan/strategy' && m === 'PUT') {
      const cur = w.strategy;
      const moved = cur?.status === 'approved' && ['totalBudgetNpr', 'paidMediaNpr', 'aiCapNpr'].some((k) => Number(body[k] ?? 0) !== Number(cur[k] ?? 0));
      w.strategy = strategy({ ...body, id: 's-1', version: (cur?.version ?? 0) + 1, status: moved ? 'draft' : (cur?.status ?? 'draft'),
        budgetChange: moved ? { from: Number(cur.totalBudgetNpr).toFixed(2), to: Number(body.totalBudgetNpr).toFixed(2) } : null });
      return send(w.strategy);
    }
    if (path === '/plan/strategy/approve') {
      if (w.stale || body.version !== w.strategy.version) return send({ error: { code: 'conflict', message: 'The strategy changed since you opened it' } }, 409);
      w.strategy = { ...w.strategy, status: 'approved', approvedAt: NOW, budgetChange: null };
      return send(w.strategy);
    }
    if (path === '/plan/campaigns/c-1/workspace') return send(w.ws);
    if (path === '/plan/campaigns/c-1/brief') return send({ campaign: w.ws.campaign, approved: null, draft: null, facts: [], latestRun: null, ready });
    if (path === '/plan/campaigns/c-1/pause') { w.ws = workspace({ campaign: campaign({ status: 'paused', pausedAt: NOW, pausedBy: 'operator' }), pause: { paused: true, pausedAt: NOW, pausedBy: 'operator' } }); return send(w.ws.campaign); }
    if (path === '/plan/campaigns/c-1/resume') { w.ws = workspace(); return send(w.ws.campaign); }
    if (path === '/plan/campaigns/c-1' && m === 'PATCH') {
      w.ws = workspace({ campaign: campaign(body), cost: { ...workspace().cost, cap: body.budgetNpr ?? null } });
      return send(w.ws.campaign);
    }
    return send({ error: { code: 'not_stubbed', message: `${m} ${path}` } }, 404);
  });
  return w;
}

test.describe('Strategy', () => {
  test('empty: asks for the first objective and shows no sample data', async ({ page }) => {
    await stub(page);
    await page.goto(`/app/b/${B}/plan/strategy`);
    await expect(page.locator('[data-state="empty"]')).toContainText('No objectives set');
    await page.getByRole('button', { name: 'Set the first objective' }).click();
    await expect(page.getByLabel('Business goal')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Save strategy' })).toBeDisabled();
  });

  test('builds a KPI tree, saves it, then approves the revision on screen', async ({ page }) => {
    const w = await stub(page);
    await page.goto(`/app/b/${B}/plan/strategy`);
    await page.getByRole('button', { name: 'Set the first objective' }).click();
    await page.getByLabel('Business goal').fill('Winter tea sales');
    await page.getByRole('button', { name: 'Add a row' }).click();
    await page.getByLabel('Row 1 name').fill('Winter revenue');
    await page.getByLabel('Target of row 1').fill('NPR 600,000');
    await page.getByRole('button', { name: 'Add a row' }).click();
    await page.getByLabel('Row 2 name').fill('Qualified leads');
    await page.getByLabel('Kind of row 2').selectOption('primary');
    await page.getByLabel('Baseline of row 2').fill('31 in Nov');
    await page.getByLabel('Total marketing budget (NPR)').fill('40000');
    await page.getByLabel('Paid media (NPR)').fill('45000');
    await expect(page.getByText('are more than the total budget')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save strategy' })).toBeDisabled();
    await page.getByLabel('Paid media (NPR)').fill('0');
    await page.getByLabel('AI and API cap (NPR)').fill('11000');
    await page.getByLabel('Prohibited claims (one per line)').fill('Organic\nBest in Nepal');
    await page.getByRole('button', { name: 'Save strategy' }).click();
    await expect(page.getByText('Revision 1')).toBeVisible();
    const put = w.bodies['PUT /plan/strategy'];
    expect(put.kpis).toHaveLength(2);
    expect(put.kpis[1]).toMatchObject({ parentId: put.kpis[0].id, role: 'primary', baseline: '31 in Nov' });
    expect(put.prohibitedClaims).toEqual(['Organic', 'Best in Nepal']);
    expect(put.totalBudgetNpr).toBe('40000');

    await page.getByRole('button', { name: 'Approve strategy' }).click();
    await expect(page.locator('[data-status="approved"]')).toBeVisible();
    expect(w.bodies['POST /plan/strategy/approve']).toEqual({ version: 1 });
  });

  test('changing the budget of an approved strategy warns first and then shows it back in draft', async ({ page }) => {
    await stub(page, { strategy: strategy({ status: 'approved', version: 3, approvedAt: NOW }) });
    await page.goto(`/app/b/${B}/plan/strategy`);
    await expect(page.getByRole('complementary', { name: 'Approval' })).toContainText('Approved');
    await page.getByLabel('Total marketing budget (NPR)').fill('50000');
    await expect(page.getByRole('status').filter({ hasText: 'sends the approved plan back to draft' })).toBeVisible();
    await page.getByRole('button', { name: 'Save strategy' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Budget changed from NPR 40,000.00 to NPR 50,000.00 after approval' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve strategy' })).toBeVisible();
  });

  test('a stale approval is refused with the reason', async ({ page }) => {
    const w = await stub(page, { strategy: strategy() });
    await page.goto(`/app/b/${B}/plan/strategy`);
    w.stale = true;
    await page.getByRole('button', { name: 'Approve strategy' }).click();
    await expect(page.getByText('The strategy changed since you opened it').first()).toBeVisible();
  });
});

test.describe('Campaign workspace', () => {
  test('brief tab shows the KPI, the task graph, cost and risks', async ({ page }) => {
    await stub(page);
    await page.goto(`/app/b/${B}/plan/campaigns/c-1`);
    await expect(page.getByRole('region', { name: 'Primary KPI and baseline' })).toContainText('31 in Nov');
    await expect(page.getByRole('region', { name: 'Task graph' }).locator('[data-stage="variants"]')).toContainText('3 of 5 ready');
    await expect(page.getByRole('region', { name: 'Task graph' }).locator('[data-stage="measure"]')).toContainText('Results are not built yet');
    const cost = page.getByRole('region', { name: 'Cost' });
    await expect(cost).toContainText('NPR 1,236.00');
    await expect(cost).toContainText('NPR 96.00 (2 calls)');
    await expect(cost).toContainText('NPR 6,000');
    await expect(page.getByRole('region', { name: 'Risks and claims' })).toContainText('Never claim: Organic');
  });

  test('tabs: timeline lists planned posts, results are empty and invent nothing', async ({ page }) => {
    await stub(page);
    await page.goto(`/app/b/${B}/plan/campaigns/c-1`);
    await page.getByRole('tab', { name: 'Timeline' }).click();
    await expect(page.getByRole('table', { name: 'Planned posts of this campaign' })).toContainText('Gift box reveal');
    await page.getByRole('tab', { name: 'Assets' }).click();
    await expect(page.locator('[data-state="empty"]')).toContainText('No library asset is used yet');
    await page.getByRole('tab', { name: 'Audience' }).click();
    await expect(page.getByRole('region', { name: 'Audience' })).toContainText('Urban gift buyers');
    await page.getByRole('tab', { name: 'Approvals' }).click();
    await expect(page.getByRole('table', { name: 'Approvals of this campaign' })).toContainText('Waiting');
    await page.getByRole('tab', { name: 'Results' }).click();
    await expect(page.locator('[data-state="empty"]')).toContainText('No results yet');
  });

  test('pause shows the banner and resume clears it', async ({ page }) => {
    const w = await stub(page);
    await page.goto(`/app/b/${B}/plan/campaigns/c-1`);
    await page.getByRole('button', { name: 'Pause campaign' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Campaign paused by operator' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Campaign paused' })).toBeHidden();
    expect(w.calls).toEqual(expect.arrayContaining(['POST /plan/campaigns/c-1/pause', 'POST /plan/campaigns/c-1/resume']));
  });

  test('over budget: the banner says the task did not run, and raising the cap clears it', async ({ page }) => {
    const w = await stub(page, { ws: workspace({ cost: { ...workspace().cost, actual: '5990.00', usedPercent: 100, overBudget: true, blockedAt: NOW, blockedEstimate: '40.00' } }) });
    await page.goto(`/app/b/${B}/plan/campaigns/c-1`);
    await expect(page.getByRole('alert').filter({ hasText: 'over its NPR 6,000 cap. It did not run' })).toBeVisible();
    await page.getByRole('button', { name: 'Change the cap' }).click();
    await page.getByLabel('Cap (NPR, empty for none)').fill('9000');
    await page.getByRole('button', { name: 'Save cap' }).click();
    await expect.poll(() => w.bodies['PATCH /plan/campaigns/c-1']).toEqual({ budgetNpr: '9000' });
    await expect(page.getByRole('alert').filter({ hasText: 'did not run' })).toBeHidden();
  });
});
