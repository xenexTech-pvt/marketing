import { expect, test, type Page } from '@playwright/test';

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

  test('a broken chain is an alert that names the first changed event', async ({ page }) => {
    await open(page, { chain: { ok: false, checked: 4, brokenAt: '0192f000-0000-7000-8000-000000000002' } });
    const alert = page.locator('[data-chain="broken"]');
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).toContainText('The log has been changed');
    await expect(alert).toContainText('0192f000-0000-7000-8000-000000000002');
  });

  test('check again asks the server again', async ({ page }) => {
    const w = await open(page);
    await expect(page.locator('[data-chain="intact"]')).toBeVisible();
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect.poll(() => w.verifyCalls).toBe(2);
  });

  test('filters go to the server, clear resets them, and a bad range is refused', async ({ page }) => {
    const w = await open(page);
    await page.getByLabel(/^Who/).fill('anil');
    await page.getByLabel(/^What/).fill('approve');
    await page.getByLabel(/^Decision/).selectOption('denied');
    await page.getByLabel(/^From/).fill('2026-11-01');
    await page.getByLabel(/^To/).fill('2026-11-30');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('region', { name: 'Audit log' }).getByRole('row')).toHaveCount(2);
    const q = w.queries.at(-1)!;
    expect([q.get('actor'), q.get('action'), q.get('result'), q.get('from'), q.get('to')]).toEqual(['anil', 'approve', 'denied', '2026-11-01', '2026-11-30']);
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Audit log' }).getByRole('row')).toHaveCount(5);
    await expect(page.getByLabel(/^Who/)).toHaveValue('');

    await page.getByLabel(/^From/).fill('2026-12-01');
    await page.getByLabel(/^To/).fill('2026-11-01');
    await expect(page.getByRole('alert').filter({ hasText: 'first day' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  test('empty with filters offers to clear them; empty without says the log should not be empty', async ({ page }) => {
    await open(page, { list: [] });
    await expect(page.getByText('No audit events', { exact: true })).toBeVisible();
    await page.getByLabel(/^Who/).fill('nobody');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('No events match')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear the filters' })).toBeVisible();
  });

  test('error: a failed read says so and offers a retry; the seal check still shows', async ({ page }) => {
    await open(page, { listStatus: 500 });
    await expect(page.locator('[data-state="error"]')).toContainText('The audit log could not be loaded');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.locator('[data-chain="intact"]')).toBeVisible();
  });

  test('exports the shown events as CSV, and a name that looks like a formula is quoted', async ({ page }) => {
    await open(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export events' }).click()]);
    expect(download.suggestedFilename()).toBe('audit-brand-1.csv');
    const text = await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8');
    const lines = text.trimEnd().split('\r\n');
    expect(lines[0]).toBe('time_utc,actor,action,object_type,object_id,object_version,decision,reason,event_id');
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain(`"R. Adhikari, Admin","'=HYPERLINK(""x"")"`);
    expect(lines[2]).toContain('anil,draft.approve,draft,draft-003,3,denied,No grant to approve');
  });

  test('is in the navigation', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('link', { name: 'Audit', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  });
});
