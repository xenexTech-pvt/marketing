import { expect, test, type Page } from './signed';

// The audit screen against a stubbed API. Bodies follow server/openapi.json; the server branch is not needed.
const B = 'brand-1';
const NOW = '2026-11-14T06:00:00.000Z';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };

const ev = (n: number, o: Record<string, unknown> = {}) => ({
  id: `0192f000-0000-7000-8000-00000000000${n}`, actor: 'operator', action: 'draft.approve', objectType: 'draft', objectId: `draft-00${n}`,
  objectVersion: 3, result: 'ok', reason: null, createdAt: `2026-11-14T0${n}:00:00.000Z`, ...o,
});
const EVENTS = [
  ev(4, { action: '=HYPERLINK("x")', actor: 'R. Adhikari, Admin', result: 'ok' }),
  ev(3, { action: 'draft.approve', actor: 'anil', result: 'denied', reason: 'No grant to approve' }),
  ev(2, { action: 'publish.send', actor: 'operator', result: 'failed', reason: 'The send timed out', objectType: 'job', objectVersion: null }),
  ev(1),
];

type World = { queries: URLSearchParams[]; chain: object; list: unknown; listStatus: number; verifyCalls: number };
async function open(page: Page, init: Partial<World> = {}) {
  const w: World = { queries: [], chain: { ok: true, checked: 4, brokenAt: null }, list: EVENTS, listStatus: 200, verifyCalls: 0, ...init };
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    const send = (data: unknown, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.pathname === '/api/brands') return send([brand]);
    if (url.pathname === `/api/brands/${B}`) return send(brand);
    if (url.pathname === `/api/brands/${B}/audit/verify`) {
      w.verifyCalls += 1;
      return send(w.chain);
    }
    if (url.pathname === `/api/brands/${B}/audit`) {
      w.queries.push(url.searchParams);
      const result = url.searchParams.get('result');
      return w.listStatus === 200 ? send(result ? (w.list as typeof EVENTS).filter((e) => e.result === result) : w.list) : send({ error: { code: 'internal', message: 'The log did not answer.' } }, w.listStatus);
    }
    return send({ error: { code: 'not_stubbed', message: url.pathname } }, 404);
  });
  await page.goto(`/app/b/${B}/audit`);
  return w;
}

test.describe('audit', () => {
  test('lists the newest events with who, what and the decision, and says the chain is intact', async ({ page }) => {
    const w = await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Audit' })).toBeVisible();
    await expect(page.locator('[data-chain="intact"]')).toContainText('All 4 events of this brand');
    const rows = page.getByRole('region', { name: 'Audit log' }).getByRole('row');
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(2)).toContainText('anil');
    await expect(rows.nth(2)).toContainText('Denied');
    await expect(rows.nth(2)).toContainText('No grant to approve');
    await expect(rows.nth(3)).toContainText('Failed');
    await expect(rows.nth(3)).toContainText('Job');
    await expect(rows.nth(4)).toContainText('version 3');
    expect(w.queries[0]!.get('limit')).toBe('200');
  });
});
