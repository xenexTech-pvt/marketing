import { expect, test } from './signed';

// The sign-in page against a stubbed API (Better Auth's routes under /api/auth, and /api/sign-in-options).
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const options = (google: boolean) => ({ google });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/sign-in-options', (r) => r.fulfill(json(options(false))));
});

test('a correct email and password signs in and goes to the brands', async ({ page }) => {
  let sent: unknown;
  await page.route('**/api/auth/sign-in/email', (r) => { sent = r.request().postDataJSON(); return r.fulfill(json({ user: { id: 'u-1' } })); });
  await page.route('**/api/brands', (r) => r.fulfill(json([])));
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app\/brands$/);
  expect(sent).toEqual({ email: 'owner@example.test', password: 'a-long-enough-password' });
});

test('it returns to the page the person came from', async ({ page }) => {
  await page.route('**/api/auth/sign-in/email', (r) => r.fulfill(json({ user: { id: 'u-1' } })));
  await page.route('**/api/brands', (r) => r.fulfill(json([])));
  await page.route('**/api/brands/b-1/**', (r) => r.fulfill(json({})));
  await page.goto('/sign-in?next=%2Fapp%2Fbrands%3Fx%3D1');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app\/brands\?x=1$/);
});

test('it never sends the person to another site', async ({ page }) => {
  await page.route('**/api/auth/sign-in/email', (r) => r.fulfill(json({ user: { id: 'u-1' } })));
  await page.route('**/api/brands', (r) => r.fulfill(json([])));
  await page.goto('/sign-in?next=https%3A%2F%2Fevil.test%2F');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app\/brands$/);
});

test('a wrong password shows the error and stays on the page', async ({ page }) => {
  await page.route('**/api/auth/sign-in/email', (r) => r.fulfill(json({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }, 401)));
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Invalid email or password');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('a person with two-factor on is asked for a code, and can use a backup code instead', async ({ page }) => {
  const sent: Record<string, unknown> = {};
  await page.route('**/api/auth/sign-in/email', (r) => r.fulfill(json({ twoFactorRedirect: true })));
  await page.route('**/api/auth/two-factor/verify-totp', (r) => { sent.totp = r.request().postDataJSON(); return r.fulfill(json({ code: 'INVALID_CODE', message: 'Invalid code' }, 401)); });
  await page.route('**/api/auth/two-factor/verify-backup-code', (r) => { sent.backup = r.request().postDataJSON(); return r.fulfill(json({ user: { id: 'u-1' } })); });
  await page.route('**/api/brands', (r) => r.fulfill(json([])));
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.getByLabel('Code from your authenticator app').fill('123456');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Invalid code');
  await page.getByRole('button', { name: 'Use a backup code instead' }).click();
  await page.getByLabel('Backup code').fill('abcd-efgh');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page).toHaveURL(/\/app\/brands$/);
  expect(sent).toEqual({ totp: { code: '123456' }, backup: { code: 'abcd-efgh' } });
});

test('too many attempts says to wait', async ({ page }) => {
  await page.route('**/api/auth/sign-in/email', (r) => r.fulfill(json({ message: 'Too many requests. Please try again later.' }, 429)));
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Too many attempts. Wait a few minutes, then try again.');
});

test('Google is hidden unless it is configured, and shown when it is', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  await page.unroute('**/api/sign-in-options');
  await page.route('**/api/sign-in-options', (r) => r.fulfill(json(options(true))));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('a refused Google sign-in explains that sign-in is by invitation', async ({ page }) => {
  await page.goto('/sign-in?error=unable_to_create_user');
  await expect(page.locator('main').getByRole('alert')).toContainText('ask an Owner to invite you');
});

test('forgot password asks for the email, sends the reset request and says nothing about whether the address exists', async ({ page }) => {
  let sent: unknown;
  await page.route('**/api/auth/request-password-reset', (r) => { sent = r.request().postDataJSON(); return r.fulfill(json({ status: true })); });
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('If that address has an account');
  expect(sent).toEqual({ email: 'owner@example.test', redirectTo: '/reset-password' });
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('the reset page sets a new password with the emailed token, and an old link is refused', async ({ page }) => {
  let sent: unknown;
  await page.route('**/api/auth/reset-password', (r) => { sent = r.request().postDataJSON(); return r.fulfill(json({ status: true })); });
  await page.goto('/reset-password?token=tok-1');
  await page.getByLabel('New password', { exact: true }).fill('a-brand-new-password');
  await page.getByLabel('New password again').fill('a-different-password');
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('The two passwords are not the same.');
  await page.getByLabel('New password again').fill('a-brand-new-password');
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page).toHaveURL(/\/sign-in\?reset=1$/);
  await expect(page.getByRole('status')).toContainText('Your password was changed');
  expect(sent).toEqual({ token: 'tok-1', newPassword: 'a-brand-new-password' });
  await page.goto('/reset-password?error=INVALID_TOKEN');
  await expect(page.getByRole('heading', { name: 'This reset link has expired' })).toBeVisible();
});

test('a sign-in options error still offers email and password', async ({ page }) => {
  await page.route('**/api/sign-in-options', (r) => r.fulfill({ status: 503, json: {} }));
  await page.goto('/sign-in');
  await expect(page.getByRole('alert')).toContainText('Could not load other sign-in options');
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
});
