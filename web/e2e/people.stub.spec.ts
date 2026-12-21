import { expect, roleOn, signInAs, test } from './signed';

// People & roles against a stubbed API: an Owner invites, changes roles and removes; anyone else is refused.
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const NOW = '2026-12-01T06:00:00.000Z';
const brand = (id: string, name: string) => ({ id, name, slug: id, website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW });
const BRANDS = [brand('b-1', 'Himal Pashmina'), brand('b-2', 'Everest Tea')];
const owner = { userId: 'u-owner', name: 'Test Owner', email: 'owner@example.test', role: 'owner', brands: [], twoFactorEnabled: true, lastActive: NOW, you: true };
const sita = { userId: 'u-2', name: 'Sita Rai', email: 'sita@example.test', role: 'member', brands: [{ brandId: 'b-1', brandName: 'Himal Pashmina', role: 'viewer' }], twoFactorEnabled: false, lastActive: null, you: false };

type World = { people: object[]; invitations: object[]; bodies: Record<string, unknown> };
async function stub(page: import('@playwright/test').Page, w: World) {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const key = `${req.method()} ${path}`;
    w.bodies[key] = req.postDataJSON?.() ?? null;
    if (path === '/api/brands') return route.fulfill(json(BRANDS));
    if (key === 'GET /api/people') return route.fulfill(json({ people: w.people, invitations: w.invitations }));
    if (key === 'POST /api/people/invitations') {
      const b = w.bodies[key] as { email: string; role: string; grants: { brandId: string; role: string }[] };
      w.invitations = [{ id: 'inv-1', email: b.email, role: b.role, grants: b.grants.map((g) => ({ ...g, brandName: BRANDS.find((x) => x.id === g.brandId)!.name })), expiresAt: '2026-12-08T06:00:00.000Z', expired: false }];
      return route.fulfill(json({ id: 'inv-1' }, 201));
    }
    if (key === 'PUT /api/people/u-2/role') return route.fulfill(json({ ok: true }));
    if (key === 'DELETE /api/people/u-2') { w.people = w.people.filter((p) => (p as { userId: string }).userId !== 'u-2'); return route.fulfill(json({ ok: true })); }
    if (key === 'POST /api/people/invitations/inv-1/resend') return route.fulfill(json({ ok: true }));
    if (key === 'DELETE /api/people/invitations/inv-1') { w.invitations = []; return route.fulfill(json({ ok: true })); }
    return route.fulfill(json({ error: { code: 'not_found', message: key } }, 404));
  });
}

test('an Owner invites someone with a role on one brand, then resends and cancels', async ({ page }) => {
  const w: World = { people: [owner], invitations: [], bodies: {} };
  await stub(page, w);
  await page.goto('/app/people');
  await page.getByLabel('Email').fill('Sita@Example.test');
  await page.getByLabel('Himal Pashmina').selectOption('editor');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Invitation sent to' })).toBeVisible();
  expect(w.bodies['POST /api/people/invitations']).toEqual({ email: 'Sita@Example.test', role: 'member', grants: [{ brandId: 'b-1', role: 'editor' }] });
  await expect(page.getByText('Himal Pashmina: Editor')).toBeVisible();
  await page.getByRole('button', { name: /Resend/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Invitation sent again' })).toBeVisible();
  await page.getByRole('button', { name: /Cancel invitation/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Invitation cancelled' })).toBeVisible();
  await expect(page.getByText('Waiting for an answer')).toHaveCount(0);
});

test('an invitation needs a role on a brand, or Owner', async ({ page }) => {
  const w: World = { people: [owner], invitations: [], bodies: {} };
  await stub(page, w);
  await page.goto('/app/people');
  await page.getByLabel('Email').fill('x@example.test');
  await page.getByLabel('Owner of every brand').check();
  await expect(page.getByLabel('Himal Pashmina')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Invitation sent' })).toBeVisible();
  expect(w.bodies['POST /api/people/invitations']).toMatchObject({ role: 'owner', grants: [] });
});

test('it shows each person\'s roles, two-factor state and last activity, and an Owner changes a role', async ({ page }) => {
  const w: World = { people: [owner, sita], invitations: [], bodies: {} };
  await stub(page, w);
  await page.goto('/app/people');
  await expect(page.getByText('Two-factor on ·')).toBeVisible();
  await expect(page.getByText('Two-factor off · Never signed in')).toBeVisible();
  await expect(page.getByText('Himal Pashmina: Viewer')).toBeVisible();
  // Nobody changes or removes their own access here.
  await expect(page.getByRole('button', { name: /Change role/ })).toHaveCount(1);
  await page.getByRole('button', { name: /Change role for Sita Rai/ }).click();
  const form = page.getByRole('form', { name: 'Role for Sita Rai' });
  await form.getByLabel('Himal Pashmina').selectOption('approver');
  await form.getByLabel('Everest Tea').selectOption('viewer');
  await form.getByRole('button', { name: 'Save role' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Role saved' })).toBeVisible();
  expect(w.bodies['PUT /api/people/u-2/role']).toEqual({ role: 'member', grants: [{ brandId: 'b-1', role: 'approver' }, { brandId: 'b-2', role: 'viewer' }] });
});

test('removing access asks first, then removes the person', async ({ page }) => {
  const w: World = { people: [owner, sita], invitations: [], bodies: {} };
  await stub(page, w);
  await page.goto('/app/people');
  await page.getByRole('button', { name: /Remove access for Sita Rai/ }).click();
  await page.getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByText('sita@example.test')).toBeVisible();
  await page.getByRole('button', { name: /Remove access for Sita Rai/ }).click();
  await page.getByRole('button', { name: 'Remove Sita Rai' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Access removed' })).toBeVisible();
  await expect(page.getByText('sita@example.test')).toHaveCount(0);
});

test('someone who is not an Owner is refused, sees no People link, and is told which role is needed', async ({ page }) => {
  await signInAs(page, roleOn('b-1', 'approver'));
  await page.route('**/api/brands', (r) => r.fulfill(json(BRANDS)));
  await page.route('**/api/people', (r) => r.fulfill(json({ error: { code: 'forbidden', message: 'Your role (none) cannot do this. It needs owner.', need: 'owner', role: null } }, 403)));
  await page.goto('/app/people');
  await expect(page.getByText('This needs the Owner role')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send invitation' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'People & roles' })).toHaveCount(0);
});
