import { expect, test, type Page } from './signed';

// Brand setup against a stubbed API: the new-brand step, the product and price table, audience segments, and the
// readiness stages in the wizard's last step. Bodies follow server/openapi.json; the stub keeps its own state.
const B = 'brand-1';
const API = `/api/brands/${B}`;
const NOW = '2026-12-21T06:00:00.000Z';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: 'https://himal.example', country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

type J = Record<string, any>;
const offer = (o: J = {}): J => ({ factId: 'f-1', value: 650, unit: 'NPR', status: 'conflicting', origin: 'stated', verifiedBy: null, verifiedAt: null, expiresAt: null, source: { id: 's-1', kind: 'page', uri: 'https://himal.example/shop', title: 'Website shop page' }, quote: 'Ilam first flush 100 g: NPR 650', citable: false, ...o });
const stages = [
  { key: 'drafting', label: 'Drafting posts', blocked: false, reasons: [] },
  { key: 'approving', label: 'Approving posts', blocked: true, reasons: [{ label: 'Resolve the conflicting price of First flush', fixPath: `/app/b/${B}/brand/review?section=products&status=conflicting` }] },
  { key: 'publishing', label: 'Publishing posts', blocked: true, reasons: [{ label: 'Approved refund terms', fixPath: `/app/b/${B}/brand/review?section=legal` }] },
];
const readiness = { score: 42, band: 'blocked', gates: [], stages, dimensions: [{ key: 'product_truth', label: 'Product truth', weight: 15, earned: 5, criteria: [{ label: 'At least one product', pass: true, fixPath: '/x', ask: null }] }] };

function world() {
  return {
    products: [
      { id: 'p-1', name: 'First flush', sku: 'PT-101', description: null, state: 'conflict', price: null, rivals: [offer(), offer({ factId: 'f-2', value: 680, source: { id: 's-2', kind: 'upload', uri: 'prices.pdf', title: 'Price list' } })], claims: 3 },
      { id: 'p-2', name: 'Gift box', sku: null, description: 'Three tins', state: 'unknown', price: null, rivals: [], claims: 0 },
    ] as J[],
    segments: [] as J[],
    calls: [] as { method: string; path: string; body: any }[],
  };
}

async function stub(page: Page, w: ReturnType<typeof world>) {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const method = req.method();
    const path = new URL(req.url()).pathname;
    const body = req.postData() ? req.postDataJSON() : undefined;
    const rel = path.replace(API, '') || '/';
    if (method !== 'GET') w.calls.push({ method, path: rel === '/api/brands' ? path : rel, body });
    if (path === '/api/brands' && method === 'POST') return route.fulfill(json({ ...brand, id: 'brand-new', name: body.name }, 201));
    if (path === '/api/brands') return route.fulfill(json([brand]));
    if (rel === '/') return route.fulfill(json(brand));
    if (rel === '/knowledge/products' && method === 'GET') return route.fulfill(json(w.products));
    if (rel === '/knowledge/products' && method === 'POST') {
      const p = { id: `p-${w.products.length + 1}`, name: body.name, sku: body.sku ?? null, description: body.description ?? null, state: 'unknown', price: null, rivals: [], claims: 0 };
      w.products.push(p);
      return route.fulfill(json(p, 201));
    }
    const price = rel.match(/^\/knowledge\/products\/([^/]+)\/price$/);
    if (price) {
      const p = w.products.find((x) => x.id === price[1])!;
      Object.assign(p, { state: 'verified', price: offer({ status: 'approved', value: body.value, unit: body.unit, origin: 'owner', verifiedBy: 'Test Owner', source: null, quote: null, citable: true, expiresAt: body.expiresAt }) });
      return route.fulfill(json(p));
    }
    if (rel === '/knowledge/segments') return route.fulfill(json({ items: w.segments, waiting: 0 }));
    if (rel === '/knowledge/subjects' && method === 'POST') return route.fulfill(json({ id: 'seg-1', type: 'segment', name: body.name, createdAt: NOW }, 201));
    if (rel === '/knowledge/facts' && method === 'POST') {
      const s = (w.segments[0] ??= { id: 'seg-1', name: 'Gift buyers', description: null, pains: [], channels: [], problem: null, desiredOutcome: null, language: 'en', factIds: [] });
      if (body.field === 'description') s.description = body.value;
      if (body.field === 'pains') s.pains.push(body.value);
      if (body.field === 'channels') s.channels = body.value;
      return route.fulfill(json({ id: `f-${Math.random()}` }, 201));
    }
    if (rel === '/knowledge/book') return route.fulfill(json({ sections: [], palette: { colours: [], contrasts: [] }, assets: [], competitors: [], readiness }));
    if (rel === '/knowledge/imports') return route.fulfill(json([]));
    if (rel === '/knowledge/catalogue') return route.fulfill(json([]));
    return route.fulfill(json(method === 'GET' ? [] : {}));
  });
}

test('the new brand step creates the brand and continues to the sources step', async ({ page }) => {
  const w = world();
  await stub(page, w);
  await page.goto('/app/brands/new');
  await expect(page.getByRole('navigation', { name: 'Setup steps' }).getByText('Basics')).toBeVisible();
  await page.getByLabel('Brand name').fill('Ilam Leaf');
  await page.getByRole('button', { name: 'Add brand and continue' }).click();
  await expect(page).toHaveURL(/\/app\/b\/brand-new\/brand\/setup\?step=sources/);
  expect(w.calls[0]).toMatchObject({ method: 'POST', body: { name: 'Ilam Leaf' } });
});

test('the product table shows the conflict and [ask owner], adds a product, and sets a price that then reads Verified', async ({ page }) => {
  const w = world();
  await stub(page, w);
  await page.goto(`/app/b/${B}/brand/products`);
  await expect(page.getByRole('alert').filter({ hasText: 'Two prices found' })).toContainText('First flush');
  const gift = page.getByRole('row', { name: /Gift box/ });
  await expect(gift).toContainText('[ask owner]');

  await page.getByLabel('Name', { exact: true }).fill('Winter chai');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByRole('row', { name: /Winter chai/ })).toBeVisible();
  expect(w.calls.find((c) => c.path === '/knowledge/products')?.body).toMatchObject({ name: 'Winter chai' });

  await gift.getByRole('button', { name: /Set price/ }).click();
  await page.getByLabel('Price', { exact: true }).fill('1800');
  await page.getByRole('button', { name: 'Save price' }).click();
  await expect(page.locator('[data-product="Gift box"]')).toContainText('Verified');
  await expect(page.locator('[data-product="Gift box"]')).toContainText('Entered by Test Owner');
  expect(w.calls.find((c) => c.path.endsWith('/price'))?.body).toMatchObject({ value: 1800, unit: 'NPR' });
});

test('an audience segment is added with its pains and channels and listed', async ({ page }) => {
  const w = world();
  await stub(page, w);
  await page.goto(`/app/b/${B}/brand/audience`);
  await expect(page.getByText('No audience segments yet')).toBeVisible();
  await page.getByLabel('Who are these customers?').fill('Gift buyers');
  await page.getByLabel('Description').fill('People buying tea as a gift');
  await page.getByLabel('Pains').fill('Cannot tell which tea is fresh');
  await page.getByLabel('Channels').fill('Facebook\nInstagram');
  await page.getByRole('button', { name: 'Save segment' }).click();
  const card = page.locator('[data-segment="Gift buyers"]');
  await expect(card).toContainText('People buying tea as a gift');
  await expect(card).toContainText('Cannot tell which tea is fresh');
  await expect(card).toContainText('Instagram');
});

test('the review step shows what blocks drafting, approving and publishing, each with a fix link', async ({ page }) => {
  const w = world();
  await stub(page, w);
  await page.goto(`/app/b/${B}/brand/setup?step=review`);
  await expect(page.getByRole('heading', { name: /Step 7 of 7/ })).toBeVisible();
  const stagesList = page.getByRole('list', { name: 'What the setup allows' });
  await expect(stagesList.locator('[data-stage="drafting"]')).toContainText('Ready');
  const approving = stagesList.locator('[data-stage="approving"]');
  await expect(approving).toContainText('Blocked');
  await expect(approving.getByRole('link', { name: /Fix/ })).toHaveAttribute('href', /status=conflicting/);
  await expect(stagesList.locator('[data-stage="publishing"]')).toContainText('Approved refund terms');
});
