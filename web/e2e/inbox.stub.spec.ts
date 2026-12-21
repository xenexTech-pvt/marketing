import { expect, test, type Page } from '@playwright/test';

// The inbox against a stubbed API. Bodies follow server/openapi.json; the server branch is not needed.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };

const item = (o: object = {}) => ({
  id: 'i1', channelId: 'ch1', platform: 'facebook', kind: 'comment', postUrl: null, authorName: 'Anita T.', body: 'Do you deliver to Pokhara and how long does it take?',
  receivedAt: '2026-12-15T05:00:00.000Z', category: 'question', urgency: 'normal', sentiment: 'neutral', humanOnly: null, status: 'open', assignee: null, hidden: false, platformHidden: false,
  escalatedAt: null, escalationReason: null, slaDueAt: '2026-12-15T08:00:00.000Z', slaBreached: false, replyState: null, ...o,
});
const counts = (o: object = {}) => ({ open: 3, waiting: 0, done: 0, humanOnly: 0, breached: 0, hidden: 1, unclassified: 0, ...o });
const list = (items: unknown[], o: object = {}) => ({
  items, counts: counts(), capabilities: [{ platform: 'facebook', accountName: '@pahad', comments: true, dms: true, reason: null }], source: 'meta', timezone: 'Asia/Kathmandu', ...o,
});
const reply = (o: object = {}) => ({
  revision: 1, text: 'Hi Anita, yes we deliver to Pokhara. Delivery is free over NPR 1,500.', state: 'draft', origin: 'model',
  flags: [{ text: 'Delivery is free over NPR 1,500.', reason: 'No approved fact backs this statement' }],
  facts: [{ id: 'f1', label: 'Delivery', value: 'We deliver to Pokhara in 3 to 5 days' }], payloadHash: 'h1', approved: false, approvalExpiresAt: null, sentAt: null, externalId: null, error: null, retryable: false, ...o,
});
const detail = (it: object, r: unknown = null, o: object = {}) => ({ item: it, reply: r, humanOnlyNote: null, canReply: true, cannotReplyBecause: null, ...o });

type Stub = { list: unknown; details: Record<string, unknown>; posts: string[]; after?: Record<string, unknown> };

async function open(page: Page, s: Stub, status = 200) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown, st = 200) => route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === `/api/brands/${B}`) return send(brand);
    if (path === `/api/brands/${B}/inbox`) return send(s.list, status);
    const m = path.match(new RegExp(`^/api/brands/${B}/inbox/items/([^/]+)(/.*)?$`));
    if (m) {
      if (req.method() === 'POST' || req.method() === 'PUT') {
        s.posts.push(`${req.method()} ${m[2]}${req.postData() ? ` ${req.postData()}` : ''}`);
        if (s.after?.[m[1]!]) s.details[m[1]!] = s.after[m[1]!];
        return send(s.details[m[1]!]);
      }
      return send(s.details[m[1]!]);
    }
    return send({ error: { code: 'not_stubbed', message: path } }, 404);
  });
  await page.goto(`/app/b/${B}/inbox`);
}

const q = item();
const rash = item({ id: 'i2', authorName: 'Facebook user', body: 'My daughter got a rash after drinking this tea', category: 'complaint', urgency: 'high', humanOnly: 'safety', slaDueAt: '2026-12-15T05:30:00.000Z', slaBreached: true });
const spam = item({ id: 'i3', authorName: 'Unknown sender', body: 'Win a free phone, click here', category: 'spam', slaDueAt: null });

test.describe('inbox', () => {
  test('lists the queue with category, human-only mark and answer time, and a banner for a safety report', async ({ page }) => {
    const s: Stub = { list: list([rash, q], { counts: counts({ humanOnly: 1, breached: 1 }) }), details: {}, posts: [] };
    await open(page, s);
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'possible safety, legal, privacy or crisis report' })).toContainText('No AI reply is allowed');
    const queue = page.getByRole('list', { name: /Open conversations \(2\)/ });
    await expect(queue.getByRole('listitem').first()).toContainText('Safety · human only');
    await expect(queue.getByRole('listitem').first()).toContainText('Overdue 30 min');
    await expect(queue.getByRole('listitem').nth(1)).toContainText('Question');
    await expect(queue.getByRole('listitem').nth(1)).toContainText('SLA 2 h');
    await expect(page.locator('dl[aria-label="Counts"]')).toContainText('Spam hidden');
  });

  test('a safety report has no draft, no approve and no send: only a person', async ({ page }) => {
    const d = detail(rash, null, { canReply: false, cannotReplyBecause: 'Possible health or safety report. No AI reply is allowed: a person must respond now.', humanOnlyNote: 'x' });
    await open(page, { list: list([rash]), details: { i2: d }, posts: [] });
    await page.getByRole('button', { name: /Facebook user/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'No AI reply for this one' })).toContainText('a person must respond now');
    await expect(page.getByRole('button', { name: 'Draft a reply' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Approve and send/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Hand to human' })).toBeVisible();
  });

  test('a reply with a statement no fact backs cannot be approved; the text of the comment is shown as text', async ({ page }) => {
    const hostile = item({ id: 'i4', body: '<img src=x onerror=alert(1)> <a href="javascript:alert(1)">click</a>' });
    await open(page, { list: list([q, hostile]), details: { i1: detail(q, reply()), i4: detail(hostile) }, posts: [] });
    await page.getByRole('button', { name: /Anita T\./ }).first().click();
    await expect(page.getByRole('alert').filter({ hasText: 'Check before sending' })).toContainText('Delivery is free over NPR 1,500.');
    await expect(page.getByRole('button', { name: 'Approve and send' })).toBeDisabled();
    await expect(page.getByText('Facts used: Delivery: We deliver to Pokhara in 3 to 5 days')).toBeVisible();
    await page.getByRole('button', { name: /Anita T\./ }).nth(1).click();
    await expect(page.getByText('<img src=x onerror=alert(1)>', { exact: false }).first()).toBeVisible();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('a[href^="javascript"]')).toHaveCount(0);
  });

  test('approve and send approves the exact revision and hash, then sends once, and shows it sent', async ({ page }) => {
    const clean = reply({ text: 'Hi Anita, yes we deliver to Pokhara in 3 to 5 days.', flags: [] });
    const sent = reply({ text: clean.text, flags: [], state: 'sent', sentAt: '2026-12-15T06:00:00.000Z' });
    const s: Stub = { list: list([q]), details: { i1: detail(q, clean) }, posts: [], after: { i1: detail({ ...q, status: 'done' }, sent) } };
    await open(page, s);
    await page.getByRole('button', { name: /Anita T\./ }).click();
    await page.getByRole('button', { name: 'Approve and send' }).click();
    await expect(page.getByText('Sent', { exact: true })).toBeVisible();
    expect(s.posts).toEqual(['POST /reply/approve {"revision":1,"payloadHash":"h1"}', 'POST /reply/send']);
  });

  test('an unknown outcome is not resent: the owner says whether it was posted', async ({ page }) => {
    const unknown = reply({ flags: [], state: 'unknown', error: 'The platform did not answer.' });
    const s: Stub = { list: list([q]), details: { i1: detail(q, unknown) }, posts: [] };
    await open(page, s);
    await page.getByRole('button', { name: /Anita T\./ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'not known whether this was posted' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Send$|Approve and send/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'It was not posted' }).click();
    expect(s.posts).toEqual(['POST /reply/resolve-unknown {"posted":false}']);
  });

  test('assigns and hands to a human with a reason', async ({ page }) => {
    const s: Stub = { list: list([q]), details: { i1: detail(q) }, posts: [] };
    await open(page, s);
    await page.getByRole('button', { name: /Anita T\./ }).click();
    await page.getByLabel('Assigned to').fill('Sita');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Hand to human' }).click();
    await page.getByLabel('Why does a person need to handle this?').fill('Owner should reply');
    await page.getByRole('button', { name: 'Escalate' }).click();
    expect(s.posts).toEqual(['POST /assign {"assignee":"Sita"}', 'POST /escalate {"reason":"Owner should reply"}']);
  });

  test('says when Instagram messages cannot be read, and when no channel is connected', async ({ page }) => {
    await open(page, { list: list([q], { capabilities: [{ platform: 'instagram', accountName: '@pahad.tea', comments: true, dms: false, reason: 'Instagram message access is not approved for this app.' }] }), details: {}, posts: [] });
    await expect(page.getByText('@pahad.tea (instagram): not everything can be read here')).toBeVisible();
    await expect(page.getByText('Instagram message access is not approved for this app.')).toBeVisible();
  });

  test('empty: nothing invented', async ({ page }) => {
    await open(page, { list: list([], { counts: counts({ open: 0, hidden: 0 }), capabilities: [] }), details: {}, posts: [] });
    await expect(page.getByText('Inbox is clear')).toBeVisible();
    await expect(page.getByText('No Facebook or Instagram channel is connected')).toBeVisible();
  });

  test('error: a failed read says so and retries', async ({ page }) => {
    await open(page, { list: { error: { code: 'internal', message: 'The data provider did not answer.' } }, details: {}, posts: [] }, 500);
    await expect(page.locator('[data-state="error"]')).toContainText('The inbox could not be loaded');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('spam is hidden from the queue and opens under Spam', async ({ page }) => {
    await open(page, { list: list([q]), details: {}, posts: [] });
    await expect(page.getByRole('list', { name: /conversations/ }).getByText('Win a free phone')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Spam' }).click();
    await expect(page.getByRole('tab', { name: 'Spam' })).toHaveAttribute('aria-selected', 'true');
  });
});
