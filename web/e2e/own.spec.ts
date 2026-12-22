import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

test('post an existing photo without a plan and require explicit owner self-approval', async ({ page, request }) => {
  const post = async (path: string, data?: object) => {
    const r = await request.post('/api/brands' + path, { data });
    expect(r.ok(), path).toBe(true);
    return r.json();
  };
  const { id } = await post('', { name: 'Photo ' + Date.now(), defaultLanguage: 'en', languages: ['en'], timezone: 'Asia/Kathmandu' });
  const b = '/' + id;
  const bytes = readFileSync('../server/test/fixtures/studio/render/photo.jpg');
  const { source, uploadUrl } = await post(b + '/sources/uploads', {
    filename: 'garden.jpg',
    mime: 'image/jpeg',
    bytes: bytes.length,
  });
  expect((await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: bytes })).ok).toBeTruthy();
  await post(b + '/sources/' + source.id + '/complete');
  await post(b + '/knowledge/assets', { sourceId: source.id, kind: 'photo', name: 'Garden', rights: { licence: 'Own photo' } });
  await post(b + '/publish/channels', { platform: 'facebook', accountName: 'Garden' });
  await page.goto('/app/b' + b + '/assets');
  await page.getByLabel('Select Garden').check();
  await page.getByRole('link', { name: /Make a post/ }).click();
  await page.getByLabel(/^Alt text for/).fill('Morning in the garden');
  await expect(page.getByLabel(/Facebook · Garden/)).toBeChecked();
  await page.getByLabel('Caption').fill('Morning in the garden');
  await page.getByLabel('Call to action').fill('Visit us');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/studio\/drafts\//);
  const draftId = page.url().split('/').pop();
  await page.getByRole('button', { name: 'Mark ready', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Marked ready' })).toBeVisible();
  await page.goto('/app/b' + b + '/approve/' + draftId);
  await expect(page.getByText(/Another person must approve/).first()).toBeVisible();
  expect(
    (
      await request.put('/api/brands' + b + '/approve/settings', { data: { maxAgeDays: 14, approvers: [], ownerSelfApprove: true } })
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  await request.put('/api/brands' + b + '/publish/settings', {
    data: { windowStart: 0, windowEnd: 24, maxAttempts: 3, minSpacingMinutes: 0, quietDays: [] },
  });
  const now = page.getByRole('button', { name: 'Approve and post now' });
  await expect(now).toBeEnabled();
  const job = page.waitForResponse((r) => r.url().endsWith('/publish/post') && r.request().method() === 'POST');
  await now.click();
  expect((await job).status()).toBe(201);

  // The same from one screen: write, press once, and it is queued for the account.
  await page.goto('/app/b' + b + '/publish');
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByRole('button', { name: 'Add Garden' }).click();
  await page.getByLabel(/^Alt text for/).fill('The garden gate');
  await page.getByLabel('Caption').fill('The gate is open');
  await page.getByLabel('Call to action').fill('Visit us');
  await page.getByRole('button', { name: 'Post now to 1 account' }).click();
  await expect(page.getByRole('heading', { name: 'Posting now' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Accounts' })).toContainText('Facebook · Garden');
});
