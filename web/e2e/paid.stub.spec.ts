import { expect, test, type Page } from './signed';

// Paid media against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const C = 'camp-1';
const NOW = '2026-12-21T06:00:00.000Z';
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };

const totals = (o: object = {}) => ({ spendNpr: 0, impressions: null, clicks: null, leads: null, conversions: null, costPerLeadNpr: null, costPerConversionNpr: null, days: 0, ...o });
const overview = {
  connection: { connected: false, platform: 'meta', note: 'No ad platform is connected yet.' },
  limits: { capNpr: 5000, dailyCapNpr: 1000, campaignCapNpr: 2000, ceilingNpr: 100000, updatedBy: null }, committedNpr: 0, remainingNpr: 5000,
  campaigns: [{ id: C, name: 'Gift box leads', objective: 'leads', status: 'draft', dailyBudgetNpr: 800, totalBudgetNpr: 1600, startsOn: '2026-12-22', endsOn: '2026-12-23', spendNpr: 0, capReached: false, approved: false, platformCampaignId: null }],
  totals: totals(), segments: [{ id: 's1', name: 'Gift buyers' }], creatives: [{ draftId: 'd1', version: 1, title: 'Gift box', channel: 'facebook' }],
};
const detail = (o: object = {}) => ({
  id: C, name: 'Gift box leads', objective: 'leads', status: 'draft', platform: 'meta',
  audience: { segmentId: 's1', segmentName: 'Gift buyers', locations: 'Kathmandu Valley', ageMin: 25, ageMax: 44, languages: ['en'] },
  creatives: [{ draftId: 'd1', version: 1, title: 'Gift box', renders: [] }], dailyBudgetNpr: 800, totalBudgetNpr: 1600, startsOn: '2026-12-22', endsOn: '2026-12-23', allowedCostNpr: 180, revision: 1,
  platformCampaignId: null, launchMode: null, launchedBy: null, launchedAt: null, pausedReason: null, editedBy: 'user:u-2|Sita', canEdit: true, payloadHash: 'h1',
  approved: false, approvalExpiresAt: null, approvedBy: null,
  checklist: [
    { label: 'Approved creatives', state: 'done', detail: null }, { label: 'Audience and places set', state: 'done', detail: null },
    { label: 'Budget and dates within the limits', state: 'done', detail: null }, { label: 'Approval of this exact plan', state: 'waiting', detail: null },
    { label: 'Launch and log the platform campaign id', state: 'waiting', detail: 'No platform is connected: create it there, then confirm with its id' },
  ],
  problems: [], committedNpr: 0, remainingNpr: 5000, results: [], totals: totals(), capReached: false, advice: null, ...o,
});

async function open(page: Page, path: string, calls: string[], state: { d: unknown }) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const send = (data: unknown, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(data) });
    if (p === '/api/brands') return send([brand]);
    if (p === `/api/brands/${B}`) return send(brand);
    if (p === `/api/brands/${B}/paid`) return send(overview);
    if (p === `/api/brands/${B}/paid/campaigns/${C}`) return send(state.d);
    if (p === `/api/brands/${B}/paid/campaigns/${C}/approve`) {
      calls.push(`approve ${req.postData()}`);
      state.d = detail({ approved: true, approvedBy: 'user:u-1|Test Owner', approvalExpiresAt: '2026-12-24T06:00:00.000Z' });
      return send(state.d);
    }
    if (p === `/api/brands/${B}/paid/campaigns/${C}/launch`) {
      calls.push(`launch ${req.postData()}`);
      state.d = detail({ status: 'launched', launchMode: 'manual', platformCampaignId: 'meta-123', launchedBy: 'user:u-1|Test Owner', approved: false });
      return send(state.d);
    }
    return send({ error: { code: 'not_stubbed', message: p } }, 404);
  });
  await page.goto(`/app/b/${B}${path}`);
}

test.describe('paid media', () => {
  test('lists the plans with the limits and says no ad account is connected', async ({ page }) => {
    await open(page, '/paid', [], { d: detail() });
    await expect(page.getByRole('heading', { level: 1, name: 'Paid media' })).toBeVisible();
    await expect(page.getByText('No ad account connected')).toBeVisible();
    const limits = page.getByRole('region', { name: 'Spend limits' });
    await expect(limits).toContainText('NPR 5,000');
    await expect(limits).toContainText('NPR 2,000');
    await expect(page.getByRole('region', { name: 'Campaigns' }).getByRole('link', { name: 'Gift box leads' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Paid media', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  });

  test('approves the exact plan, then records the launch with the platform campaign id', async ({ page }) => {
    const calls: string[] = [];
    await open(page, `/paid/${C}`, calls, { d: detail() });
    await expect(page.getByRole('heading', { level: 1, name: 'Gift box leads' })).toBeVisible();
    await page.getByRole('button', { name: 'Approve this exact plan' }).click();
    await expect(page.getByText('Approved by Test Owner')).toBeVisible();
    expect(calls).toEqual(['approve {"payloadHash":"h1"}']);
    const launch = page.getByRole('button', { name: 'Record the launch' });
    await expect(launch).toBeDisabled();
    await page.getByLabel('Campaign id from the ad platform').fill('meta-123');
    await launch.click();
    await expect(page.getByText('meta-123')).toBeVisible();
    expect(calls[1]).toBe('launch {"platformCampaignId":"meta-123"}');
  });
});
