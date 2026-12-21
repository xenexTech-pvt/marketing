import { expect, test } from './signed';

// The accept-invitation page against a stubbed API.
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const inv = (o: object = {}) => ({ email: 'new@example.test', organization: 'Xenex', role: 'member', brands: ['Himal Pashmina'], status: 'pending', hasAccount: false, google: false, ...o });

test('a person accepts with a name and a password and lands in the app', async ({ page }) => {
  let sent: unknown;
  await page.route('**/api/invitations/inv-1', (r) => r.fulfill(json(inv())));
  await page.route('**/api/invitations/inv-1/accept', (r) => { sent = r.request().postDataJSON(); return r.fulfill(json({ ok: true })); });
  await page.route('**/api/brands', (r) => r.fulfill(json([])));
  await page.goto('/accept-invitation/inv-1');
  await expect(page.getByText('Himal Pashmina')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  await page.getByLabel('Your name').fill('Sita Rai');
  await page.getByLabel('Choose a password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app\/brands$/);
  expect(sent).toEqual({ name: 'Sita Rai', password: 'a-long-enough-password' });
});

test('Google is offered on the invitation when it is configured', async ({ page }) => {
  await page.route('**/api/invitations/inv-1', (r) => r.fulfill(json(inv({ google: true }))));
  await page.goto('/accept-invitation/inv-1');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('a password under twelve characters is refused by the form', async ({ page }) => {
  await page.route('**/api/invitations/inv-1', (r) => r.fulfill(json(inv())));
  let called = false;
  await page.route('**/api/invitations/inv-1/accept', (r) => { called = true; return r.fulfill(json({ ok: true })); });
  await page.goto('/accept-invitation/inv-1');
  await page.getByLabel('Your name').fill('Sita Rai');
  await page.getByLabel('Choose a password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  expect(called).toBe(false);
});

test('an expired invitation says so and asks for a new one', async ({ page }) => {
  await page.route('**/api/invitations/inv-1', (r) => r.fulfill(json(inv({ status: 'expired' }))));
  await page.goto('/accept-invitation/inv-1');
  await expect(page.getByRole('heading', { name: 'This invitation has expired' })).toBeVisible();
  await expect(page.getByLabel('Choose a password')).toHaveCount(0);
});

test('a cancelled invitation says so', async ({ page }) => {
  await page.route('**/api/invitations/inv-1', (r) => r.fulfill(json(inv({ status: 'canceled' }))));
  await page.goto('/accept-invitation/inv-1');
  await expect(page.getByRole('heading', { name: 'This invitation was cancelled' })).toBeVisible();
});

test('an unknown link is not valid, and a person who already has an account is sent to sign in', async ({ page }) => {
  await page.route('**/api/invitations/nope', (r) => r.fulfill(json({ error: { code: 'not_found', message: 'Not found' } }, 404)));
  await page.goto('/accept-invitation/nope');
  await expect(page.getByRole('heading', { name: 'This invitation is not valid' })).toBeVisible();
  await page.route('**/api/invitations/inv-2', (r) => r.fulfill(json(inv({ hasAccount: true }))));
  await page.goto('/accept-invitation/inv-2');
  await expect(page.getByRole('heading', { name: 'You already have an account' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
});
