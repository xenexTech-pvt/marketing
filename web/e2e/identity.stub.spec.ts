import { test, expect } from './signed';
test('sign-in hides Google unless configured', async ({ page }) => {
  await page.route('**/api/sign-in-options', (r) => r.fulfill({ json: { google: false } }));
  await page.goto('/sign-in');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByText('Continue with Google')).toHaveCount(0);
  await page.getByText('Forgot password?').click();
  await expect(page.getByRole('button', { name: 'Reset password' })).toBeVisible();
});
test('an owner can reach people and account from the shell', async ({ page }) => {
  await page.route('**/api/brands', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/people', (r) => r.fulfill({ json: { people: [], invitations: [] } }));
  await page.route('**/api/auth/list-sessions', (r) => r.fulfill({ json: [] }));
  await page.goto('/app/people');
  await expect(page.getByLabel('Invite by email')).toBeVisible();
  await page.getByRole('link', { name: /Test Owner/ }).click();
  await expect(page.getByLabel('Current password')).toBeVisible();
});
test('a sign-in options error still offers email and password', async ({ page }) => {
  await page.route('**/api/sign-in-options', (r) => r.fulfill({ status: 503, json: {} }));
  await page.goto('/sign-in');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Could not load other sign-in options');
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
});
