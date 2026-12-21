import { expect, test } from './signed';

// CRM and leads against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };

const contact = (o: object = {}) => ({
  id: 'c1', name: 'Anita T.', email: null, phone: null, masked: false, stage: 'new', source: 'inbox', sourceDetail: 'facebook comment', campaign: null, intent: 'Asking about gift boxes',
  assignee: null, nextAction: 'Ask for opt-in', disqualifiedReason: null, score: 40, scoreReasons: [{ label: 'Wrote to us on facebook comment', points: 15 }, { label: 'Said what they want', points: 10 }],
  consent: [], sla: { state: 'due_soon', dueAt: '2026-12-15T07:00:00.000Z' }, createdAt: '2026-12-15T05:10:00.000Z', updatedAt: NOW, ...o,
});
const detail = (c: object, consents: unknown[] = []) => ({ contact: c, consents, notes: [], activity: [{ id: 'a1', kind: 'converted', detail: 'Converted from an inbox comment on facebook', actor: 'Test Owner', createdAt: NOW }] });
const list = (contacts: unknown[], candidates: unknown[] = []) => ({
  contacts, candidates, masked: false, timezone: 'Asia/Kathmandu', counts: { stages: { new: contacts.length }, total: contacts.length, breached: 0, unassigned: contacts.length },
});

test('convert an inbox lead, then record its consent with proof; the contact shows what may be sent', async ({ page }) => {
  const posts: string[] = [];
  let state = { list: list([], [{ inboxItemId: 'i1', authorName: 'Anita T.', platform: 'facebook', kind: 'comment', body: 'Do you sell gift boxes?', receivedAt: NOW }]), detail: detail(contact()) };
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown, st = 200) => route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === `/api/brands/${B}`) return send(brand);
    if (path === `/api/brands/${B}/crm`) return send(state.list);
    if (path === `/api/brands/${B}/crm/contacts/from-inbox`) {
      posts.push(`from-inbox ${req.postData()}`);
      state = { list: list([contact()]), detail: detail(contact()) };
      return send(state.detail, 201);
    }
    if (path === `/api/brands/${B}/crm/contacts/c1/consents`) {
      posts.push(`consent ${req.postData()}`);
      const granted = contact({ consent: [{ channel: 'whatsapp', status: 'granted', purpose: 'Offers', method: 'whatsapp_click', at: NOW }], score: 55 });
      state = { list: list([granted]), detail: detail(granted, [{ id: 'k1', channel: 'whatsapp', purpose: 'Offers', status: 'granted', method: 'whatsapp_click', proof: 'msg log 41', at: NOW, recordedBy: 'Test Owner', recordedAt: NOW }]) };
      return send(state.detail);
    }
    if (path === `/api/brands/${B}/crm/contacts/c1`) return send(state.detail);
    return send({ error: { code: 'not_stubbed', message: path } }, 404);
  });
  await page.goto(`/app/b/${B}/crm`);

  await expect(page.getByRole('heading', { name: 'Inbox leads to convert (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Convert to contact' }).click();
  expect(posts[0]).toBe('from-inbox {"inboxItemId":"i1"}');
  await expect(page.getByRole('heading', { name: 'Anita T.' })).toBeVisible();
  await expect(page.getByText('Wrote to us on facebook comment')).toBeVisible();
  await expect(page.getByText('No consent recorded: nothing may be sent.')).toBeVisible();

  await page.getByRole('button', { name: 'Record consent' }).click();
  await page.getByLabel('What they agreed to').fill('Offers');
  await page.locator('select[name=method]').selectOption('whatsapp_click');
  await page.getByLabel('Proof').fill('msg log 41');
  await page.getByRole('button', { name: 'Save consent record' }).click();
  await expect(page.getByText('WhatsApp opted in')).toBeVisible();
  expect(posts[1]).toContain('"proof":"msg log 41"');
  expect(posts[1]).toContain('"channel":"whatsapp"');
});
