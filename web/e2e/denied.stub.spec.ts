import { expect, roleOn, signInAs, test, type Page } from './signed';

// What a person below the needed role sees: the denied state when the API answers 403, no write buttons, and 401 back to sign-in.
const B = 'brand-1';
const NOW = '2026-11-27T06:00:00.000Z';
const WEEK = '2026-11-29';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const money = (npr: string) => ({ npr, usd: '0.1000' });
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const item = (id: string, o: object = {}) => ({ id, day: WEEK, channel: 'instagram', format: 'text', idea: `Idea ${id}`, cta: null, kind: 'post', ...o });

const studio = {
  weekStart: WEEK, planApproved: true, ready: { facts: true }, latestRun: null, monthCost: money('0.00'), own: [],
  items: [
    { item: item('pi-1'), draft: { id: 'd-1', kind: 'post', status: 'draft', currentVersion: 1, blockingCount: 0, thumbnailUrl: null } },
    { item: item('pi-2', { idea: 'Not drafted yet' }), draft: null },
  ],
};
const queued = {
  draftId: 'd-1', state: 'waiting', stateReason: null, latest: null,
  draft: { version: 2, kind: 'post', status: 'ready', channel: 'facebook', day: WEEK, weekStart: WEEK, excerpt: 'Hand-woven in Patan', thumbnailUrl: null, risk: 'low', riskReasons: [], payloadHash: 'h-1', blockingCount: 0, viewed: true, expiresIfApproved: null, canApprove: true, cannotApproveReason: null, noteRequired: false, bulkReason: null },
};
const publishSummary = { timezone: 'Asia/Kathmandu', now: NOW, hasChannels: true, counts: { scheduled: 0, awaiting_manual: 0, unknown: 0, blocked: 0, failed: 0, published: 0 }, manualNow: [], attention: [], upcoming: [], published: [] };

async function stub(page: Page) {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(`/api/brands/${B}`, '') || '/';
    if (path === '/api/brands') return route.fulfill(json([brand]));
    if (path === '/') return route.fulfill(json(brand));
    if (path === '/studio/overview') return route.fulfill(json(studio));
    if (path === '/approve/queue') return route.fulfill(json({ summary: { counts: { waiting: 1, approved: 0, paused: 0, expired: 0, invalid: 0, rejected: 0, changes_requested: 0, withdrawn: 0 }, paused: false, pausedReason: null, pausedAt: null, monthDecisions: 0 }, items: [queued] }));
    if (path === '/publish/summary') return route.fulfill(json(publishSummary));
    if (path === '/publish/settings') return route.fulfill(json({ windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false }));
    if (path === '/publish/channels') return route.fulfill(json([]));
    return route.fulfill(json({ error: { code: 'not_found', message: path } }, 404));
  });
}

test.describe('a Viewer', () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, roleOn(B, 'viewer'));
    await stub(page);
  });

  test('can read Studio but sees no Draft buttons', async ({ page }) => {
    await page.goto(`/app/b/${B}/studio`);
    await expect(page.getByText('Not drafted yet')).toBeVisible();
    await expect(page.getByTestId('needs-role')).toContainText('Changing it needs Editor');
    await expect(page.getByRole('button', { name: /Draft/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Open draft/ })).toBeVisible();
  });

  test('can read Approve but cannot select, approve or pause', async ({ page }) => {
    await page.goto(`/app/b/${B}/approve`);
    await expect(page.getByText('Hand-woven in Patan')).toBeVisible();
    await expect(page.getByTestId('needs-role')).toContainText('needs Approver');
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Pause approvals/ })).toHaveCount(0);
  });

  test('can read Publish but sees no Pause or Schedule', async ({ page }) => {
    await page.goto(`/app/b/${B}/publish`);
    await expect(page.getByRole('heading', { name: 'Publish', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause all' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Schedule a draft' })).toHaveCount(0);
  });

  test('cannot edit the Owner-only settings', async ({ page }) => {
    await page.goto(`/app/b/${B}/publish/settings`);
    await expect(page.getByTestId('needs-role')).toContainText('needs Owner');
    await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();
    await expect(page.getByRole('link', { name: 'People & roles' })).toHaveCount(0);
  });

  test('sees no write buttons on Plan, Brand, Research and Inbox', async ({ page }) => {
    await page.unroute('**/api/**');
    const inboxItem = { id: 'i1', channelId: 'ch1', platform: 'facebook', kind: 'comment', postUrl: null, authorName: 'Anita T.', body: 'Do you deliver to Pokhara?', receivedAt: NOW, category: 'question', urgency: 'normal', sentiment: 'neutral', humanOnly: null, status: 'open', assignee: null, hidden: false, platformHidden: false, escalatedAt: null, escalationReason: null, slaDueAt: NOW, slaBreached: false, replyState: null };
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace(`/api/brands/${B}`, '') || '/';
      if (path === '/api/brands') return route.fulfill(json([brand]));
      if (path === '/') return route.fulfill(json(brand));
      if (path === '/plan/campaigns' || path === '/research/briefs' || path === '/knowledge/products') return route.fulfill(json([]));
      if (path === '/costs') return route.fulfill(json({ month: '2026-11', total: money('0'), cap: money('1000'), remaining: money('1000'), runs: [] }));
      if (path === '/inbox') return route.fulfill(json({ items: [inboxItem], counts: { open: 1, waiting: 0, done: 0, humanOnly: 0, breached: 0, hidden: 0, unclassified: 0 }, capabilities: [], source: 'meta', timezone: 'Asia/Kathmandu' }));
      if (path === '/inbox/items/i1') return route.fulfill(json({ item: inboxItem, reply: null, humanOnlyNote: null, canReply: true, cannotReplyBecause: null }));
      return route.fulfill(json({ error: { code: 'not_found', message: path } }, 404));
    });
    const screens: [string, RegExp][] = [
      ['plan/campaigns', /Create campaign|Start a campaign|Add campaign/i],
      ['brand/products', /Add product|Set price/i],
      ['research/briefs', /New research brief/],
      ['inbox', /Sync and classify/],
    ];
    for (const [path, write] of screens) {
      await page.goto(`/app/b/${B}/${path}`);
      await expect(page.getByTestId('needs-role').first()).toContainText('Changing it needs');
      await expect(page.getByRole('button', { name: write })).toHaveCount(0);
    }
    await page.goto(`/app/b/${B}/inbox`);
    await page.getByRole('button', { name: /Anita T\./ }).first().click();
    await expect(page.getByRole('button', { name: /Draft a reply|Approve and send|Mark done|Hand to human/ })).toHaveCount(0);
  });

  test('is shown the denied state, with the role it needs, when the API answers 403', async ({ page }) => {
    await page.route(`**/api/brands/${B}/studio/overview`, (r) => r.fulfill(json({ error: { code: 'forbidden', message: 'Your role (viewer) cannot do this. It needs editor.', need: 'editor', role: 'viewer' } }, 403)));
    await page.goto(`/app/b/${B}/studio`);
    await expect(page.getByText('This needs the Editor role')).toBeVisible();
    await expect(page.getByText('You are a Viewer on this brand')).toBeVisible();
  });
});

test('an Approver can select, approve and pause', async ({ page }) => {
  await signInAs(page, roleOn(B, 'approver'));
  await stub(page);
  await page.goto(`/app/b/${B}/approve`);
  await expect(page.getByRole('button', { name: /Pause approvals/ })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  await expect(page.getByTestId('needs-role')).toHaveCount(0);
});

test('an Editor can draft in Studio', async ({ page }) => {
  await signInAs(page, roleOn(B, 'editor'));
  await stub(page);
  await page.goto(`/app/b/${B}/studio`);
  await expect(page.getByRole('button', { name: /Draft all/ })).toBeVisible();
  await expect(page.getByTestId('needs-role')).toHaveCount(0);
});

test('a refused write shows the denied state next to the action', async ({ page }) => {
  await signInAs(page, roleOn(B, 'approver'));
  await stub(page);
  await page.route(`**/api/brands/${B}/approve/pause`, (r) => r.fulfill(json({ error: { code: 'forbidden', message: 'Your role (approver) cannot do this. It needs owner.', need: 'owner', role: 'approver' } }, 403)));
  await page.goto(`/app/b/${B}/approve`);
  await page.getByRole('button', { name: /Pause approvals/ }).click();
  await page.getByLabel('Reason').fill('Checking the price');
  await page.getByRole('button', { name: 'Pause approvals' }).last().click();
  await expect(page.getByText('This needs the Owner role')).toBeVisible();
});

test('a 401 on any product screen goes to sign-in and comes back to the same page afterwards', async ({ page }) => {
  await page.route('**/api/brands', (r) => r.fulfill(json({ error: { code: 'unauthenticated', message: 'Sign in to continue' } }, 401)));
  await page.goto('/app/brands');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fapp%2Fbrands$/);
});
