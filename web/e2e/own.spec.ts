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
  await expect(page.getByLabel(/Facebook · Garden/)).toBeChecked();
  await page.getByLabel('Caption').fill('Morning in the garden');
  await page.getByText('More options').click();
  await page.getByLabel(/^Alt text for/).fill('Morning in the garden');
  await page.getByLabel('Call to action (optional)').fill('Visit us');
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

  // The same from one screen: a photo, a caption, press once, and it is queued for the account.
  await page.goto('/app/b' + b + '/publish');
  await page.getByRole('link', { name: 'Create a post' }).click();
  await page.getByText('Choose from your library').click();
  await page.getByRole('button', { name: 'Add Garden' }).click();
  await page.getByLabel('Caption').fill('The gate is open');
  await page.getByRole('button', { name: 'Post now' }).click();
  await expect(page.getByRole('heading', { name: 'Posting now' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Accounts' })).toContainText('Facebook · Garden');
});

test('an Owner hands the accounts to a marketing person, who posts to all of them without anyone else', async ({ page, request, browser }) => {
  const ok = async (r: import('@playwright/test').APIResponse) => { expect(r.ok(), `${r.url()} ${await r.text()}`).toBe(true); return r.json(); };
  const name = 'Handed ' + Date.now();
  const { id } = await ok(await request.post('/api/brands', { data: { name, defaultLanguage: 'en', languages: ['en'], timezone: 'Asia/Kathmandu' } }));
  const b = `/api/brands/${id}`;
  for (const platform of ['facebook', 'instagram']) await ok(await request.post(`${b}/publish/channels`, { data: { platform, accountName: 'Handed' } }));
  await ok(await request.put(`${b}/publish/settings`, { data: { windowStart: 0, windowEnd: 24, maxAttempts: 3, minSpacingMinutes: 0, quietDays: [] } }));

  // The Owner: let Approvers post, then invite one.
  await page.goto(`/app/b/${id}/approve/settings`);
  await page.getByLabel('Approvers can post and reply on their own').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.goto('/app/people');
  await page.getByLabel('Email').fill(`marketer-${id}@example.test`);
  await page.getByLabel(name).selectOption('approver');
  const invited = page.waitForResponse((r) => r.url().endsWith('/api/people/invitations') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  const invitation = (await (await invited).json()).id;

  // The marketing person, in their own browser: accept, see the accounts, post.
  const theirs = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await theirs.goto(`/accept-invitation/${invitation}`);
  await theirs.getByLabel('Your name').fill('Marketer');
  await theirs.getByLabel(/password/i).first().fill(crypto.randomUUID());
  await theirs.getByRole('button', { name: /Accept|Create|Join/ }).click();
  await theirs.waitForURL(/\/app/);
  await theirs.goto('/app/brands');
  await expect(theirs.getByRole('list', { name: 'Brands' }).getByRole('list')).toHaveCount(1); // only the brand they were given
  await expect(theirs.getByRole('list', { name: `Accounts of ${name}` }).getByRole('listitem')).toHaveCount(2);
  await theirs.getByRole('link', { name: `Create a post for ${name}` }).click();
  await theirs.getByLabel('Add a photo or video').setInputFiles('../server/test/fixtures/studio/render/photo.jpg');
  await expect(theirs.getByRole('region', { name: 'Chosen files' }).getByRole('listitem')).toHaveCount(1);
  await theirs.getByLabel('Caption').fill('Dashain offer: Rs 500 off until 5 January. Call 9800000000.');
  await theirs.getByRole('button', { name: 'Post now' }).click();
  await expect(theirs.getByRole('heading', { name: 'Posting now' })).toBeVisible();
  await expect(theirs.getByRole('list', { name: 'Accounts' }).getByRole('listitem')).toHaveCount(2);
  const { jobs } = await ok(await theirs.request.get(`${b}/publish/jobs`, { params: { from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 3_600_000).toISOString() } }));
  expect(jobs).toHaveLength(2);
  await theirs.context().close();
});
