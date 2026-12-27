import { expect, OWNER_ME, signInAs, test, type Page } from './signed';

// The Home screen against a stubbed API. Bodies follow server/openapi.json; the server is not needed.
const B = 'brand-1';
const NOW = '2026-11-28T04:00:00.000Z'; // 09:45 in Kathmandu
const money = (npr: string) => ({ npr, usd: (Number(npr) / 150).toFixed(4) });
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en', 'ne'], status: 'active', createdAt: NOW };
const at = (path: string) => `/app/b/${B}${path}`;
const item = (o: object) => ({ count: null, due: null, ...o });

const modules = (status: Record<string, string | null> = {}) =>
  ['publish', 'approve', 'studio', 'plan', 'research', 'brand'].map((m) => ({
    module: m, href: at(`/${m}`), status: m in status ? status[m] : `${m} is fine`,
  }));
const costs = { month: '2026-11', total: money('244.20'), byModule: [{ module: 'brand', cost: money('66') }, { module: 'research', cost: money('0') }, { module: 'plan', cost: money('46.20') }, { module: 'studio', cost: money('132') }] };
const kpis = { approvals: { waiting: 7, expiringSoon: 2 }, leads: { newLeads: 4, open: 39, breached: 0 }, spend: { month: '2026-11', spent: money('18420'), cap: money('40000'), percent: 46, day: 15, daysInMonth: 30 }, unresolved: 1 };
const readiness = { score: 82, band: 'limited_pilot', gates: [], missing: ['Consent source on 2 forms', 'A logo'], missingCount: 2, href: at('/brand') };
const unresolved = [{ id: 'j-7', title: 'Brewing in 3 minutes', since: '2026-11-28T03:00:00.000Z', href: at('/publish/jobs/j-7') }];
const activity = [
  { id: 'a-1', at: '2026-11-28T03:30:00.000Z', actor: 'operator', summary: 'Fact reverify', result: 'ok', href: at('/audit') },
  { id: 'a-2', at: '2026-11-28T03:10:00.000Z', actor: 'operator', summary: 'Publish send (failed)', result: 'failed', href: at('/audit') },
];
const base = { kpis, readiness, unresolved, activity, brand: { id: B, name: brand.name, timezone: brand.timezone }, now: NOW, upcoming: [], partial: [], paused: null, modules: modules(), costs };

const busy = {
  ...base,
  items: [
    item({ kind: 'publish_manual', module: 'publish', urgency: 'now', title: '3 posts are ready to publish by hand', detail: 'Post it on the platform, then confirm it with its link.', count: 3, due: '2026-11-28T03:00:00.000Z', href: at('/publish') }),
    item({ kind: 'publish_stuck', module: 'publish', urgency: 'now', title: 'A post is blocked or failed', detail: 'It was not published; retry it, post it by hand or cancel it.', due: '2026-11-29T04:15:00.000Z', href: at('/publish/jobs/j-1') }),
    item({ kind: 'approvals_due', module: 'approve', urgency: 'today', title: '2 drafts are waiting for your approval', detail: 'They are planned for today or tomorrow and nothing goes out without your approval.', count: 2, due: '2026-11-27T18:15:00.000Z', href: at('/approve') }),
    item({ kind: 'run_confirm', module: 'plan', urgency: 'today', title: 'A run is waiting for your cost confirmation', detail: 'Nothing is spent until you accept the estimate.', href: at('/plan') }),
    item({ kind: 'plan_week_missing', module: 'plan', urgency: 'soon', title: 'Next week has no approved plan', detail: 'Studio writes posts only for approved plan items.', due: '2026-11-28T18:15:00.000Z', href: at('/plan/calendar?week=2026-11-29') }),
    item({ kind: 'facts_review', module: 'brand', urgency: 'soon', title: '4 facts are waiting for review', detail: 'Only approved facts reach a draft.', count: 4, href: at('/brand/review') }),
    item({ kind: 'opportunities_new', module: 'research', urgency: 'later', title: '2 opportunities are waiting for a decision', detail: 'Accept the ones worth a campaign and dismiss the rest.', count: 2, href: at('/research/opportunities') }),
    item({ kind: 'readiness_missing', module: 'brand', urgency: 'later', title: '9 readiness criteria are missing', detail: 'Readiness is 52 of 100; next: a logo.', count: 9, href: at('/brand/sources') }),
  ],
};

async function stub(page: Page, home: object) {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === `/api/brands/${B}`) return send(brand);
    if (path === `/api/brands/${B}/home`) return send(home);
    return send({ error: { code: 'not_found', message: 'Not stubbed' } }, 404);
  });
}

test('Home leads with Create a post, then the three most urgent things, and folds the rest and most of the menu away', async ({ page }) => {
  await stub(page, busy);
  await page.goto('/app/brands');
  await page.getByRole('list', { name: 'Brands' }).getByRole('link').click(); // a brand opens on Home
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to do?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create a post' })).toHaveAttribute('href', at('/publish/new'));
  const rows = page.locator('article[data-urgency]');
  const order = () => rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-urgency')));
  await expect(rows).toHaveCount(3);
  expect(await order()).toEqual(['now', 'now', 'today']);
  await expect(rows.first()).toContainText('3 posts are ready to publish by hand');
  await expect(rows.first()).toContainText('Overdue: was due Sat 28 Nov, 08:45');
  await expect(rows.first().getByRole('link', { name: /Post and confirm/ })).toHaveAttribute('href', at('/publish'));
  await page.getByRole('button', { name: 'Show all 8' }).click();
  await expect(rows).toHaveCount(8);
  expect(await order()).toEqual(['now', 'now', 'today', 'today', 'soon', 'soon', 'later', 'later']);
  await expect(page.locator('article[data-urgency="soon"]').first()).toContainText('Due Sun 29 Nov'); // a day with no time of its own shows the date only
  // the numbers are one press away
  await expect(page.getByRole('heading', { name: 'AI cost this month' })).toBeHidden();
  await page.getByText('Numbers and details').click();
  await expect(page.locator('section[aria-labelledby="cost-h"]')).toContainText('NPR 244.20');
  await expect(page.locator('section[aria-labelledby="mods-h"] a')).toHaveCount(6);

  // the menu: four items and More, which holds the rest and stays open on a page inside it
  const nav = page.getByRole('navigation', { name: 'Product' });
  await expect(nav.getByRole('link')).toHaveText(['Home', 'Posts', 'Messages', 'Results']);
  const more = nav.getByRole('button', { name: 'More' });
  await more.click();
  await nav.getByRole('link', { name: 'Audit' }).click();
  await expect(page).toHaveURL(new RegExp('/audit$'));
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Audit' })).toHaveAttribute('aria-current', 'page');
});

test('the brand list shows every brand\'s accounts, and creates a post for one', async ({ page }) => {
  const other = { ...brand, id: 'brand-2', name: 'Everest Tea', slug: 'everest' };
  const none = { ...brand, id: 'brand-3', name: 'Patan Crafts', slug: 'patan' };
  const channel = (id: string, platform: string, accountName: string, o: object = {}) => ({ id, platform, mode: 'api', connector: 'meta', accountName, accountUrl: null, status: 'connected', lastVerifiedAt: NOW, createdAt: NOW, ...o });
  const channels: Record<string, object[]> = {
    [B]: [channel('c1', 'facebook', 'Himal Page'), channel('c2', 'instagram', '@himal'), channel('c3', 'tiktok', '@himaltok', { mode: 'manual', connector: 'manual' })],
    'brand-2': [channel('c4', 'facebook', 'Everest Page', { status: 'needs_reconnect' })],
    'brand-3': [],
  };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const m = path.match(/^\/api\/brands\/([^/]+)\/publish\/channels$/);
    return path === '/api/brands' ? send([brand, other, none]) : m ? send(channels[m[1]!]) : send({ error: { code: 'not_found', message: 'Not stubbed' } }, 404);
  });
  await page.goto('/app/brands');
  await expect(page.getByRole('list', { name: 'Accounts of Himal Pashmina' }).getByRole('listitem')).toHaveText(['Facebook Himal Page', 'Instagram @himal', 'TikTok @himaltok (by hand)']);
  await expect(page.getByRole('link', { name: 'Create a post for Himal Pashmina' })).toHaveAttribute('href', at('/publish/new'));
  await expect(page.getByRole('list', { name: 'Accounts of Everest Tea' })).toContainText('needs reconnecting');
  await expect(page.getByRole('link', { name: 'Reconnect for Everest Tea' })).toHaveAttribute('href', '/app/b/brand-2/publish/channels');
  await expect(page.getByRole('link', { name: 'Connect accounts for Patan Crafts' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create a post for Patan Crafts' })).toHaveCount(0);

  // The person who runs the accounts connects them and posts from here; an Editor only writes posts.
  await signInAs(page, { ...OWNER_ME, isOwner: false, brands: [B, 'brand-2', 'brand-3'].map((id) => ({ id, role: 'approver' })) });
  await page.goto('/app/brands');
  await expect(page.getByRole('link', { name: 'Connect accounts for Patan Crafts' })).toBeVisible();
  await signInAs(page, { ...OWNER_ME, isOwner: false, brands: [B, 'brand-2', 'brand-3'].map((id) => ({ id, role: 'editor' })) });
  await page.goto('/app/brands');
  await expect(page.getByRole('link', { name: 'Create a post for Himal Pashmina' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Connect accounts|Reconnect/ })).toHaveCount(0);
});
