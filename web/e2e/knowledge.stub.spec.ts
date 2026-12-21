import { expect, test, type Page } from '@playwright/test';

// Brand knowledge (S05) against a stubbed API. Bodies follow server/openapi.json; the stub keeps its own fact state.
const B = '11111111-1111-4111-8111-111111111111';
const API = `/api/brands/${B}`;
const NOW = Date.now();
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: day(-30) };
const page1 = { id: 's1', kind: 'page', uri: 'https://himal.example/faq', meta: { title: 'Website FAQ' }, downloadUrl: 'https://himal.example/faq' };

type F = Record<string, unknown>;
const fact = (p: F): F => ({
  id: 'x', section: 'products', subjectType: 'product', subjectId: 'sub-1', subjectName: 'Shawl', field: 'price', fieldLabel: 'Price', value: 680, unit: 'NPR', language: 'en',
  status: 'approved', origin: 'stated', confidence: 0.9, source: page1, quote: 'Free delivery over NPR 1,500', page: null, warning: null, version: 1, supersedesId: null, isCurrent: true,
  verifiedBy: 'R. Adhikari', verifiedAt: day(-90), expiresAt: day(200), importRunId: null, createdAt: day(-90), ...p,
});

function seed(): F[] {
  return [
    fact({ id: 'aaaaaaaa-0001', fieldLabel: 'Price', value: 680 }),
    fact({ id: 'bbbbbbbb-0002', field: 'delivery', fieldLabel: 'Free delivery in the Valley', value: 'Over NPR 1,500', unit: null, expiresAt: day(3), subjectName: null, section: 'identity' }),
    fact({ id: 'cccccccc-0003', fieldLabel: 'Price', value: 650, status: 'conflicting', verifiedBy: null, verifiedAt: null, expiresAt: null }),
    fact({ id: 'dddddddd-0004', field: 'organic', fieldLabel: 'Certified organic', value: 'Certificate [number]', unit: null, status: 'unverified', verifiedBy: null, verifiedAt: null, expiresAt: null, source: null }),
    fact({ id: 'eeeeeeee-0005', field: 'old', fieldLabel: 'Winter offer', value: '10% off', unit: null, expiresAt: day(-2), status: 'expired' }),
  ];
}

async function stub(page: Page, o: { facts?: F[]; usage?: F[]; changes?: F[] } = {}) {
  const facts = o.facts ?? seed();
  const calls: { path: string; body: unknown }[] = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
    if (req.method() === 'POST') calls.push({ path, body });
    if (path === '/api/brands') return send([brand]);
    if (path === API) return send(brand);
    if (path === `${API}/knowledge/facts`) return send({ items: facts, next: null });
    if (path === `${API}/knowledge/facts/counts`) {
      const n = (s: string) => facts.filter((f) => f.status === s).length;
      return send({ all: facts.length, approved: n('approved'), unverified: n('unverified'), inferred: n('inferred'), conflicting: n('conflicting'), rejected: n('rejected'), expired: n('expired'), expiringSoon: 1 });
    }
    if (path === `${API}/knowledge/facts/changes`) return send(o.changes ?? []);
    const m = path.match(/\/knowledge\/facts\/([^/]+)\/(history|expire|reverify)$/);
    if (m) {
      const f = facts.find((x) => x.id === m[1])!;
      if (m[2] === 'history') return send([f]);
      if (m[2] === 'expire') { Object.assign(f, { status: 'expired', expiresAt: day(0) }); return send(f); }
      Object.assign(f, { status: 'approved', verifiedBy: body.verifier, expiresAt: body.expiresAt }); return send(f);
    }
    if (path.includes('/approve/facts/')) return send({ factId: 'x', drafts: o.usage ?? [] });
    return send({ error: { code: 'not_found', message: 'Not stubbed' } }, 404);
  });
  return calls;
}

const open = `/app/b/${B}/brand/knowledge`;

test('the fact table shows each fact with its source, verifier, dates and state, and the chips count them', async ({ page }) => {
  await stub(page);
  await page.goto(open);
  await expect(page.getByRole('heading', { level: 1, name: 'Brand knowledge' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(5);
  const row = page.locator('tr[data-fact="bbbbbbbb-0002"]');
  await expect(row).toContainText('F-bbbbbbbb');
  await expect(row).toContainText('Free delivery in the Valley');
  await expect(row).toContainText('Website FAQ');
  await expect(row).toContainText('R. Adhikari');
  await expect(row).toContainText('Expires in 3 days');
  await expect(page.locator('tr[data-fact="dddddddd-0004"]')).toContainText('(none)');
  const chips = page.getByRole('group', { name: 'Filter by state' });
  await expect(chips.getByRole('button', { name: /^All 5/ })).toBeVisible();
  await expect(chips.getByRole('button', { name: /^Conflicting 1/ })).toBeVisible();
  await expect(chips.getByRole('button', { name: /^Expiring soon 1/ })).toBeVisible();
  await expect(chips.getByRole('button', { name: /^Expired 1/ })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'two answers' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'lost their approval' })).toBeVisible();
});

test('filter chips narrow the table: Expiring soon and Conflicting', async ({ page }) => {
  await stub(page);
  await page.goto(open);
  const chips = page.getByRole('group', { name: 'Filter by state' });
  await chips.getByRole('button', { name: /^Expiring soon/ }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText('Free delivery');
  await chips.getByRole('button', { name: /^Conflicting/ }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText('F-cccccccc');
  await chips.getByRole('button', { name: /^Inferred/ }).click();
  await expect(page.getByText('No fact is inferred.')).toBeVisible();
});

test('the side panel lists the drafts that use the fact, and says an approval is void when the fact has expired', async ({ page }) => {
  await stub(page, { usage: [
    { draftId: 'd-1', kind: 'static', channel: 'facebook', day: '2026-12-18', status: 'ready', excerpt: 'Free delivery in the Valley', state: 'invalid', stateReason: 'A cited fact is no longer approved' },
    { draftId: 'd-2', kind: 'carousel', channel: 'instagram', day: '2026-12-19', status: 'draft', excerpt: '', state: null, stateReason: null },
  ] });
  await page.goto(open);
  await page.getByRole('button', { name: /Open F-bbbbbbbb/ }).click();
  const panel = page.locator('aside:has(h3:text("Used in"))');
  await expect(panel).toContainText('Free delivery in the Valley');
  await expect(panel).toContainText('2 drafts use it');
  const used = panel.getByRole('region', { name: 'Used in' });
  await expect(used.getByRole('link', { name: /Single image · Facebook · 2026-12-18/ })).toHaveAttribute('href', `/app/b/${B}/studio/drafts/d-1`);
  await expect(used).toContainText('Approval void');
  await expect(used).toContainText('A cited fact is no longer approved');
  await expect(used.getByRole('link', { name: /Approval void/ })).toHaveAttribute('href', `/app/b/${B}/approve/d-1`);
});

test('Re-verify and extend needs the verifier, a future date and the confirmation, then sends them', async ({ page }) => {
  const calls = await stub(page);
  await page.goto(open);
  await page.getByRole('button', { name: /Open F-bbbbbbbb/ }).click();
  await page.getByRole('button', { name: 'Re-verify and extend' }).click();
  const go = page.getByRole('button', { name: 'Confirm and extend' });
  await expect(go).toBeDisabled();
  await page.getByLabel('Verified by').fill('R. Adhikari');
  await page.getByLabel('New end date').fill('2099-06-30');
  await expect(go).toBeDisabled();
  await page.getByRole('checkbox').check();
  await expect(go).toBeEnabled();
  await go.click();
  await expect(page.getByRole('button', { name: 'Re-verify and extend' })).toBeVisible();
  expect(calls.find((c) => c.path.endsWith('/reverify'))!.body).toEqual({ verifier: 'R. Adhikari', confirmed: true, expiresAt: '2099-06-30T23:59:59Z' });
});

test('Mark expired says how many drafts lose their approval and sends the call', async ({ page }) => {
  const calls = await stub(page, { usage: [{ draftId: 'd-1', kind: 'static', channel: 'facebook', day: '2026-12-18', status: 'ready', excerpt: 'x', state: 'approved', stateReason: null }] });
  await page.goto(open);
  await page.getByRole('button', { name: /Open F-bbbbbbbb/ }).click();
  await page.getByRole('button', { name: 'Mark expired' }).click();
  await expect(page.getByText('1 draft that uses it loses their approval.')).toBeVisible();
  await page.getByLabel('Why (optional)').fill('The offer ended');
  await page.getByRole('button', { name: 'Mark expired' }).last().click();
  await expect.poll(() => calls.some((c) => c.path.endsWith('/bbbbbbbb-0002/expire'))).toBe(true);
  expect(calls.find((c) => c.path.endsWith('/expire'))!.body).toEqual({ reason: 'The offer ended' });
});

test('a conflicting fact offers to choose the answer instead of re-verifying', async ({ page }) => {
  await stub(page);
  await page.goto(open);
  await page.getByRole('button', { name: /Open F-cccccccc/ }).click();
  await expect(page.locator('aside:has(h3:text("Used in"))').getByRole('link', { name: 'Choose the correct answer' })).toHaveAttribute('href', `/app/b/${B}/brand/review?section=products`);
  await expect(page.getByRole('button', { name: 'Re-verify and extend' })).toHaveCount(0);
});

test('the Change history tab lists changes with who, what and why', async ({ page }) => {
  await stub(page, { changes: [
    { id: 'e1', at: day(-1), actor: 'operator', action: 'fact.reverify', reason: 'confirmed by R. Adhikari', factId: 'bbbbbbbb-0002', version: 1, label: 'Free delivery in the Valley', value: 'Over NPR 1,500' },
    { id: 'e2', at: day(-2), actor: 'operator', action: 'fact.expire', reason: null, factId: 'eeeeeeee-0005', version: 1, label: 'Winter offer', value: '10% off' },
  ] });
  await page.goto(open);
  await page.getByRole('tab', { name: 'Change history' }).click();
  const rows = page.getByRole('region', { name: 'Change history' }).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Re-verified and extended');
  await expect(rows.first()).toContainText('confirmed by R. Adhikari');
  await expect(rows.nth(1)).toContainText('Marked expired');
});

test('no facts shows the empty state with a way to start; a failing server shows an error', async ({ page }) => {
  await stub(page, { facts: [] });
  await page.goto(open);
  await expect(page.getByText('No facts yet').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add sources and import' })).toHaveAttribute('href', `/app/b/${B}/brand/sources`);
  await page.unrouteAll();
  await page.route('**/api/**', (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p.endsWith('/knowledge/facts')) return r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'The store is down' } }) });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(p.endsWith('/brands') ? [brand] : brand) });
  });
  await page.goto(open);
  await expect(page.getByRole('alert').filter({ hasText: 'The store is down' })).toBeVisible();
});
