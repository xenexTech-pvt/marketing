import { expect, test, type Page } from './signed';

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

