import { expect, test, type Page } from './signed';

// The Models and Integrations screens against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-11-14T06:00:00.000Z';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const money = (npr: string) => ({ npr, usd: (Number(npr) / 155.08).toFixed(4) });

const models = (choice: string | null = null, capNpr = '5000.00') => ({
  tasks: [
    { task: 'research', label: 'Research', description: 'Reading competitor pages.', choice: null, effective: 'anthropic:claude-opus-5-5', usingDefault: true, fallback: null },
    { task: 'copy', label: 'Copy', description: 'Captions and plans.', choice, effective: choice ?? 'anthropic:claude-opus-5-5', usingDefault: choice === null, fallback: null },
    { task: 'images', label: 'Images', description: 'Pictures for slides.', choice: 'openai:gpt-image-2.6-flare', effective: null, usingDefault: true, fallback: 'openai:gpt-image-2.6-flare cannot run: its provider key is not set on the server, so no model runs instead' },
  ],
  models: [
    { id: 'anthropic:claude-opus-5-5', kind: 'text', provider: 'anthropic', label: 'claude-opus-5-5', price: { unit: '1M tokens', input: { usd: '4.0000', npr: '620.32' }, output: { usd: '20.0000', npr: '3101.60' } }, licence: "Output rights follow Anthropic's terms; not yet reviewed for the pilot", commercialUse: null, configured: true, serverDefault: true },
    { id: 'deepseek:deepseek-chat', kind: 'text', provider: 'deepseek', label: 'deepseek-chat', price: { unit: '1M tokens', input: { usd: '0.1400', npr: '21.71' }, output: { usd: '0.2800', npr: '43.42' } }, licence: "Output rights follow DeepSeek's terms; not yet reviewed for the pilot", commercialUse: null, configured: true, serverDefault: false },
    { id: 'openai:gpt-image-2.6-flare', kind: 'image', provider: 'openai', label: 'gpt-image-2.6-flare', price: { unit: 'picture', input: { usd: '0.0470', npr: '7.29' }, output: null }, licence: "AI-generated with OpenAI gpt-image-2.6-flare; the rights in it follow OpenAI's terms", commercialUse: null, configured: false, serverDefault: false },
  ],
  cap: { month: '2026-11', cap: money(capNpr), spent: money('1000.00'), remaining: money('4000.00'), source: capNpr === '5000.00' ? 'server' : 'owner', serverDefault: '5000' },
});

const integ = (o: object) => ({ group: 'publish', detail: '', lastCheckedAt: null, lastCheckMessage: null, expiresAt: null, scopes: null, canTest: false, needsOauth: false, channelId: null, ...o });
const integrations = (tested = false) => ({
  integrations: [
    integ({ key: 'channel:c1', name: 'Instagram · @shop', detail: 'Connected through Meta login', status: 'needs_attention', canTest: true, needsOauth: true, channelId: 'c1', lastCheckedAt: NOW, lastCheckMessage: 'The login is missing or no longer works: reconnect it on the Channels screen' }),
    integ({ key: 'meta-insights', group: 'insights', name: 'Meta insights', detail: 'Post results from Meta: the Results module is not built yet', status: 'not_built' }),
    integ({ key: 'storage', group: 'storage', name: 'File storage (S3)', detail: 'Where uploads are kept', status: tested ? 'connected' : 'untested', canTest: true, lastCheckedAt: tested ? NOW : null, lastCheckMessage: tested ? 'The storage bucket answered' : null }),
    integ({ key: 'provider:openai', group: 'models', name: 'openai', detail: 'Picture models. Key missing (OPENAI_API_KEY)', status: 'not_configured' }),
    integ({ key: 'planned:whatsapp', group: 'planned', name: 'WhatsApp Business', detail: 'Connecting takes an OAuth login. Not built', status: 'not_built', needsOauth: true }),
  ],
});

async function open(page: Page, path: string, state: { copy?: string | null; tested?: boolean; cap?: string; rotated?: boolean; sent: unknown[] }) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === `/api/brands/${B}`) return send(brand);
    if (path === `/api/brands/${B}/settings/models`) {
      if (req.method() === 'PUT') {
        const body = req.postDataJSON();
        state.sent.push(body);
        if (body.model === 'openai:gpt-image-2.6-flare') return send({ error: { code: 'conflict', message: 'The server has no key for openai: add it before choosing this model' } }, 409);
        state.copy = body.model;
      }
      return send(models(state.copy ?? null, state.cap));
    }
    if (path === `/api/brands/${B}/settings/cap`) {
      state.cap = (req.postDataJSON() as { capNpr: string | null }).capNpr ?? '5000.00';
      state.sent.push(req.postDataJSON());
      return send(models(state.copy ?? null, state.cap));
    }
    if (path === `/api/brands/${B}/settings/secrets` || path === `/api/brands/${B}/settings/secrets/rotated`) {
      if (req.method() === 'POST') { state.sent.push(req.postDataJSON()); state.rotated = true; }
      return send({ secrets: [
        { name: 'SERPER_API_KEY', group: 'Search', usedBy: 'Web and Maps search', set: true, lastRotatedAt: state.rotated ? NOW : null, lastRotatedBy: state.rotated ? 'owner@example.test' : null },
        { name: 'OPENAI_API_KEY', group: 'Models', usedBy: 'OpenAI picture models', set: false, lastRotatedAt: null, lastRotatedBy: null },
      ] });
    }
    if (path === `/api/brands/${B}/settings/integrations`) return send(integrations(state.tested));
    if (path === `/api/brands/${B}/settings/integrations/test`) {
      state.sent.push(req.postDataJSON());
      state.tested = true;
      return send({ key: 'storage', ok: true, message: 'The storage bucket answered', checkedAt: NOW, expiresAt: null, scopes: null });
    }
    return send({ error: { code: 'not_stubbed', message: path } }, 404);
  });
  await page.goto(`/app/b/${B}/settings${path}`);
}

test.describe('settings', () => {
  test('models: lists price, licence and key presence, and the cap', async ({ page }) => {
    await open(page, '', { sent: [] });
    await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeVisible();
    const text = page.locator('section', { has: page.getByRole('heading', { name: 'Text models' }) });
    await expect(text.getByRole('row', { name: /deepseek:deepseek-chat/ })).toContainText('USD 0.1400 / 0.2800');
    await expect(text.getByRole('row', { name: /deepseek:deepseek-chat/ })).toContainText('not yet reviewed');
    await expect(text.getByRole('row', { name: /claude-opus-5-5/ })).toContainText('server default');
    const pics = page.locator('section', { has: page.getByRole('heading', { name: 'Picture models' }) });
    await expect(pics.getByRole('row', { name: /gpt-image-2\.6-flare/ })).toContainText('Missing');
    await expect(page.getByText('No model can run this')).toBeVisible();
    const cap = page.locator('section', { has: page.getByRole('heading', { name: 'Monthly cap' }) });
    await expect(cap).toContainText('NPR 5,000.00');
    await expect(page.getByRole('progressbar', { name: 'Share of the monthly cap used' })).toHaveAttribute('aria-valuenow', '20');
    await expect(page.locator('[data-fallback="images"]')).toContainText('its provider key is not set');
  });

  test('models: an Owner edits the monthly cap and returns to the server default', async ({ page }) => {
    const sent: unknown[] = [];
    await open(page, '', { sent });
    await page.getByLabel('Monthly cap in NPR').fill('8000');
    await page.getByRole('button', { name: 'Save cap' }).click();
    await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Monthly cap' }) })).toContainText('NPR 8,000');
    await page.getByRole('button', { name: 'Use the server default' }).click();
    await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Monthly cap' }) })).toContainText('NPR 5,000.00');
    expect(sent).toEqual([{ capNpr: '8000' }, { capNpr: null }]);
  });

  test('integrations: shows status, a reconnect notice, the unbuilt ones, and runs a test', async ({ page }) => {
    const sent: unknown[] = [];
    await open(page, '/integrations', { sent });
    await expect(page.getByRole('heading', { level: 1, name: 'Integrations' })).toBeVisible();
    await expect(page.getByText('Instagram · @shop needs attention')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Reconnect' }).first()).toHaveAttribute('href', `/app/b/${B}/publish/channels`);
    const wa = page.locator('li', { has: page.getByRole('heading', { name: 'WhatsApp Business' }) });
    await expect(wa).toContainText('Not built');
    await expect(wa.getByRole('button', { name: 'Connect' })).toBeDisabled();
    const storage = page.locator('li', { has: page.getByRole('heading', { name: 'File storage (S3)' }) });
    await expect(storage).toContainText('Not tested');
    await storage.getByRole('button', { name: 'Test connection' }).click();
    await expect.poll(() => sent.length).toBe(1);
    await expect(storage).toContainText('Connected');
    await expect(storage).toContainText('The storage bucket answered');
    const vault = page.getByRole('region', { name: 'Secrets vault' });
    await expect(vault.locator('[data-secret="SERPER_API_KEY"]')).toContainText('Not recorded');
    await expect(vault.locator('[data-secret="OPENAI_API_KEY"]')).toContainText('Missing');
    await vault.locator('[data-secret="SERPER_API_KEY"]').getByRole('button', { name: 'Mark rotated' }).click();
    await expect(vault.locator('[data-secret="SERPER_API_KEY"]')).toContainText('by owner@example.test');
    await expect.poll(() => sent).toEqual([{ key: 'storage' }, { name: 'SERPER_API_KEY' }]);
  });
});
