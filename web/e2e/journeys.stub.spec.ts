import { expect, test } from './signed';

// Journeys against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const metrics = { enrolled: 0, active: 0, completed: 0, sent: 0, refused: 0, unknown: 0, optOuts: 0 };

test.describe('journeys', () => {
  test('an email is approved, then the journey starts; it cannot start before', async ({ page }) => {
    const posts: string[] = [];
    let approved = false;
    let state = 'paused';
    const template = () => ({
      id: 't1', journeyId: 'j1', name: 'Welcome', subject: 'Thanks for getting in touch', body: 'Namaste {name}, would you like our price list?', version: 1, editedBy: 'user:u2|Sita',
      payloadHash: 'h1', approved, approvedBy: approved ? 'user:u-owner|Test Owner' : null, approvedAt: null, expiresAt: null, footer: 'You are receiving this because you agreed to hear from us. Unsubscribe: {link}',
    });
    const journey = () => ({
      id: 'j1', name: 'Welcome journey: new lead', state, trigger: { type: 'stage', stage: 'New' }, audience: {}, goal: { type: 'none' },
      steps: [{ id: 'w', kind: 'wait', minutes: 5 }, { id: 'm', kind: 'message', templateId: 't1' }, { id: 'b', kind: 'branch', condition: { kind: 'replied' }, ifTrue: 'exit', ifFalse: 'continue' }],
      quietStart: null, quietEnd: null, capMax: 2, capDays: 7, maxDays: 7, startedBy: null, startedAt: null, createdAt: NOW, metrics,
    });
    await page.route('**/api/**', (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const send = (data: unknown, st = 200) => route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(data) });
      if (path === '/api/brands') return send([brand]);
      if (path === `/api/brands/${B}`) return send(brand);
      const p = `/api/brands/${B}/journeys`;
      if (path === p) return send({ journeys: [journey()], suppressed: 1 });
      if (path === `${p}/suppressions`) return send({ suppressions: [{ id: 's1', email: 'gone@example.test', reason: 'unsubscribed', journeyId: 'j1', addedBy: 'system', createdAt: NOW }] });
      if (path === `${p}/j1`) return send({ ...journey(), templates: [template()], timezone: 'Asia/Kathmandu' });
      if (path === `${p}/j1/check`)
        return send({
          audience: 86, noConsent: 14, suppressed: 0, sendingTo: 72, quietHours: 'None', frequencyCap: 'Max 2 per week per contact',
          blockers: approved ? [] : ['The email "Welcome" is not approved at its current version'], refused: [{ contactId: 'c9', reason: 'no_consent' }],
        });
      if (path === `${p}/j1/templates/t1/approve`) { posts.push(`approve ${req.postData()}`); approved = true; return send(template()); }
      if (path === `${p}/j1/start`) { posts.push('start'); state = 'active'; return send({ ...journey(), templates: [template()], timezone: 'Asia/Kathmandu' }); }
      return send({ error: { code: 'not_stubbed', message: path } }, 404);
    });
    await page.goto(`/app/b/${B}/journeys`);
    await page.getByRole('button', { name: /Welcome journey: new lead/ }).click();

    await expect(page.getByRole('region', { name: 'Steps' })).toContainText('Wait 5 min');
    await expect(page.getByRole('status')).toContainText('14 contacts have no consent evidence');
    await expect(page.getByRole('list', { name: 'Blockers' })).toContainText('not approved');
    await expect(page.getByRole('button', { name: 'Start journey' })).toBeDisabled();
    await expect(page.getByLabel('Preview')).toContainText('Unsubscribe: {link}');

    await page.getByRole('button', { name: 'Approve version 1' }).click();
    await expect(page.getByRole('button', { name: 'Start journey' })).toBeEnabled();
    await page.getByRole('button', { name: 'Start journey' }).click();
    await expect(page.getByRole('button', { name: 'Pause journey' })).toBeVisible();
    expect(posts).toEqual(['approve {"version":1,"payloadHash":"h1"}', 'start']);
    await expect(page.getByText('gone@example.test')).toBeVisible();
  });
});
