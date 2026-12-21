import { expect, OWNER_ME, signInAs, test } from './signed';

// Account against a stubbed API (Better Auth's routes under /api/auth).
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const SESSIONS = [
  { token: 'mine', userAgent: 'Safari on Mac', updatedAt: '2026-12-01T06:00:00.000Z' },
  { token: 'other', userAgent: 'Chrome on Windows', updatedAt: '2026-11-30T06:00:00.000Z' },
];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/brands', (r) => r.fulfill(json([])));
  await page.route('**/api/sign-in-options', (r) => r.fulfill(json({ google: false })));
  await page.route('**/api/auth/list-sessions', (r) => r.fulfill(json(SESSIONS)));
  await page.route('**/api/auth/get-session', (r) => r.fulfill(json({ session: { token: 'mine' }, user: { id: 'u-owner' } })));
});

test('a person changes their name and their password', async ({ page }) => {
  const sent: Record<string, unknown> = {};
  await page.route('**/api/auth/update-user', (r) => { sent.name = r.request().postDataJSON(); return r.fulfill(json({ status: true })); });
  await page.route('**/api/auth/change-password', (r) => { sent.password = r.request().postDataJSON(); return r.fulfill(json({ token: null })); });
  await page.goto('/app/account');
  await page.getByLabel('Name', { exact: true }).fill('Test Owner Two');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Name saved' })).toBeVisible();
  await page.getByLabel('Current password').fill('the-old-password-1');
  await page.getByLabel('New password', { exact: true }).fill('a-brand-new-password');
  await page.getByLabel('New password again').fill('a-brand-new-password');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Password changed' })).toBeVisible();
  expect(sent).toEqual({ name: { name: 'Test Owner Two' }, password: { currentPassword: 'the-old-password-1', newPassword: 'a-brand-new-password', revokeOtherSessions: true } });
});

test('a wrong current password shows the server\'s message', async ({ page }) => {
  await page.route('**/api/auth/change-password', (r) => r.fulfill(json({ code: 'INVALID_PASSWORD', message: 'Invalid password' }, 400)));
  await page.goto('/app/account');
  await page.getByLabel('Current password').fill('not-my-password-1');
  await page.getByLabel('New password', { exact: true }).fill('a-brand-new-password');
  await page.getByLabel('New password again').fill('a-brand-new-password');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Invalid password');
});

test('turning two-factor on shows the QR code and backup codes, and needs a code from the app', async ({ page }) => {
  let enabled = false;
  await signInAs(page, OWNER_ME);
  await page.route('**/api/auth/two-factor/enable', (r) => r.fulfill(json({ totpURI: 'otpauth://totp/Prachaar:owner@example.test?secret=ABCDEFGH&issuer=Prachaar', backupCodes: ['aaaa-1111', 'bbbb-2222', 'cccc-3333'] })));
  await page.route('**/api/auth/two-factor/verify-totp', (r) => { enabled = true; return r.fulfill(json({ token: 'x' })); });
  await page.goto('/app/account');
  await expect(page.getByText('Off. Turn it on')).toBeVisible();
  await page.getByLabel('Your password').fill('the-current-password-1');
  await page.getByRole('button', { name: 'Turn on two-factor' }).click();
  await expect(page.getByLabel('Authenticator QR code').locator('svg')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem')).toHaveText(['aaaa-1111', 'bbbb-2222', 'cccc-3333']);
  // Once the code is verified the page reads the new state from /api/me.
  await page.evaluate((me) => { (window as unknown as { __ME__: object }).__ME__ = me; }, { ...OWNER_ME, user: { ...OWNER_ME.user, twoFactorEnabled: true } });
  await page.getByLabel('3. Enter the 6-digit code it shows').fill('123456');
  await page.getByRole('button', { name: 'Verify and turn on' }).click();
  await expect(page.getByText('Two-factor is on.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Backup codes' })).toBeVisible();
  expect(enabled).toBe(true);
});

test('turning two-factor off asks for the password', async ({ page }) => {
  let sent: unknown;
  await signInAs(page, { ...OWNER_ME, user: { ...OWNER_ME.user, twoFactorEnabled: true } });
  await page.route('**/api/auth/two-factor/disable', (r) => { sent = r.request().postDataJSON(); return r.fulfill(json({ status: true })); });
  await page.goto('/app/account');
  await expect(page.getByText('On. Signing in asks for a code')).toBeVisible();
  await page.getByLabel('Your password').fill('the-current-password-1');
  await page.getByRole('button', { name: 'Turn off two-factor' }).click();
  await expect(page.getByText('Two-factor is off.')).toBeVisible();
  expect(sent).toEqual({ password: 'the-current-password-1' });
});

test('a person signs out their other sessions, and signs out from the shell', async ({ page }) => {
  let revoked = false;
  let out = false;
  await page.route('**/api/auth/revoke-other-sessions', (r) => { revoked = true; return r.fulfill(json({ status: true })); });
  await page.route('**/api/auth/sign-out', (r) => { out = true; return r.fulfill(json({ success: true })); });
  await page.goto('/app/account');
  await expect(page.getByText('This device')).toBeVisible();
  await expect(page.getByText('Chrome on Windows')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out other sessions' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Signed out everywhere else' })).toBeVisible();
  expect(revoked).toBe(true);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(out).toBe(true);
});
