import { expect, test, type Page } from '@playwright/test';

// The asset library against a stubbed API. Bodies follow server/openapi.json; the server branch is not needed.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const IMG = 'https://img.test/photo.png';
const PUT = 'https://storage.test/put';

type A = Record<string, any>;
const view = (state: string, reason: string | null = null, expiresAt: string | null = null, daysLeft: number | null = null) => ({ state, blocked: ['missing', 'no_consent', 'expired'].includes(state), reason, expiresAt, daysLeft });
const asset = (id: string, name: string, o: A = {}): A => ({
  id, sourceId: `s-${id}`, kind: 'photo', variant: null, name, folder: 'product', tags: [], proof: null, archivedAt: null, createdAt: NOW,
  rights: { owner: 'Pahad Tea', licence: 'Own work', channels: ['instagram'], paidUse: true }, rightsView: view('ok'), licensed: true,
  source: { id: `s-${id}`, kind: 'upload', uri: `upload:${id}`, meta: { filename: `${id}.png` }, downloadUrl: IMG }, ...o,
});
const seed = (): A[] => [
  asset('a-tin', 'Tin front, studio'),
  asset('a-farm', 'Farm walk photo', {
    folder: 'campaigns', rights: { owner: 'Sita Rai', licence: 'Photographer, one season', expiresAt: '2027-01-02' },
    rightsView: view('expiring', 'The licence ends on 2027-01-02', '2027-01-02T00:00:00.000Z', 18),
  }),
  asset('a-anita', 'Customer photo, Anita', {
    folder: 'customer_content', tags: ['customer'], rights: { owner: 'Anita T.', licence: 'Said yes by message', modelRelease: false },
    rightsView: view('no_consent', 'The people shown have not given consent'),
  }),
  asset('a-font', 'Festival banner', { folder: 'licensed', rights: { licence: 'Agency', expiresAt: '2026-11-30' }, rightsView: view('expired', 'The licence ended on 2026-11-30', '2026-11-30T00:00:00.000Z') }),
  asset('a-none', 'Untitled', { folder: null, rights: {}, licensed: false, rightsView: view('missing', 'No licence is on file') }),
];

type World = { assets: A[]; calls: { m: string; path: string; body: any }[]; fail: boolean; uploads: number };

function counts(items: A[]) {
  const live = items.filter((a) => !a.archivedAt);
  const tally = (f: (a: A) => string | null) => live.reduce<Record<string, number>>((o, a) => { const k = f(a); if (k) o[k] = (o[k] ?? 0) + 1; return o; }, {});
  return { total: live.length, archived: items.length - live.length, byState: tally((a) => a.rightsView.state), byFolder: tally((a) => a.folder) };
}

async function stub(page: Page, init: Partial<World> = {}) {
  const w: World = { assets: seed(), calls: [], fail: false, uploads: 0, ...init };
  await page.route('https://img.test/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route(`${PUT}**`, (r) => r.fulfill({ status: 200, body: '' }));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(`/api/brands/${B}`, '') || '/';
    const m = req.method();
    const body = req.postDataJSON?.() ?? null;
    w.calls.push({ m, path: path + url.search, body });
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    let x: RegExpMatchArray | null;
    if (path === '/api/brands') return send([brand]);
    if (path === '/') return send(brand);
    if (path === '/knowledge/library') {
      if (w.fail) return send({ error: { code: 'internal', message: 'The library broke.' } }, 500);
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const only = url.searchParams.get('archived') === 'only';
      const items = w.assets.filter((a) => !!a.archivedAt === only)
        .filter((a) => !url.searchParams.get('folder') || a.folder === url.searchParams.get('folder'))
        .filter((a) => !url.searchParams.get('state') || a.rightsView.state === url.searchParams.get('state'))
        .filter((a) => !q || a.name.toLowerCase().includes(q) || a.tags.some((t: string) => t.includes(q)));
      return send({ items, counts: counts(w.assets) });
    }
    if (path === '/sources/uploads') {
      w.uploads += 1;
      return send({ source: { id: `up-${w.uploads}`, brandId: B, kind: 'upload', meta: { filename: body.filename } }, uploadUrl: PUT }, 201);
    }
    if ((x = path.match(/^\/sources\/(up-\d+)\/complete$/))) {
      return send({ id: x[1], brandId: B, kind: 'upload', uri: `upload:${x[1]}`, mime: 'image/png', checksum: 'c', capturedAt: NOW, trust: 'owner', meta: { filename: 'x', status: 'ready' }, hasText: false, downloadUrl: IMG });
    }
    if (path === '/knowledge/assets' && m === 'POST') {
      const rights = body.rights ?? {};
      const state = !rights.licence ? 'missing' : rights.modelRelease === false ? 'no_consent' : 'ok';
      const a = asset(`a-new-${w.assets.length}`, body.name ?? 'New asset', { folder: body.folder ?? null, tags: body.tags ?? [], rights, rightsView: view(state, state === 'ok' ? null : 'Not usable'), source: { id: body.sourceId, kind: 'upload', uri: 'u', meta: { filename: 'new.png' }, downloadUrl: IMG } });
      w.assets.push(a);
      return send(a, 201);
    }
    if ((x = path.match(/^\/knowledge\/assets\/([\w-]+)\/(proof|archive|restore)$/))) {
      const a = w.assets.find((s) => s.id === x![1])!;
      if (x[2] === 'proof') {
        a.proof = { id: body.sourceId, filename: 'consent.pdf', downloadUrl: IMG };
        if (a.rights.modelRelease === false) { a.rights = { ...a.rights, modelRelease: true }; a.rightsView = view('ok'); }
      }
      if (x[2] === 'archive') a.archivedAt = NOW;
      if (x[2] === 'restore') a.archivedAt = null;
      return send(a);
    }
    if (path === '/knowledge/assets') return send(w.assets.filter((a) => !a.archivedAt));
    if ((x = path.match(/^\/knowledge\/assets\/([\w-]+)$/)) && m === 'PATCH') {
      const a = w.assets.find((s) => s.id === x![1])!;
      Object.assign(a, { name: body.name ?? a.name, rights: body.rights ?? a.rights });
      a.rightsView = a.rights.licence ? view('ok') : view('missing', 'No licence is on file');
      return send(a);
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: `Stub has no ${m} ${path}` } }) });
  });
  return w;
}

const open = (page: Page) => page.goto(`/app/b/${B}/assets`);

test('the library lists assets with their rights state, counts them, and warns about licences that end', async ({ page }) => {
  await stub(page);
  await open(page);
  await expect(page.getByRole('heading', { name: 'Assets', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Assets' })).toHaveAttribute('href', `/app/b/${B}/assets`);
  await expect(page.getByRole('heading', { name: 'Assets (5)' })).toBeVisible();
  const card = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) });
  await expect(card('Tin front, studio')).toContainText('Rights OK');
  await expect(card('Farm walk photo')).toContainText('Expires');
  await expect(card('Customer photo, Anita')).toContainText('Missing consent');
  await expect(card('Festival banner')).toContainText('Licence expired');
  await expect(card('Untitled')).toContainText('No licence');
  const banner = page.getByRole('status').filter({ hasText: 'licence' }).first();
  await expect(banner).toContainText('1 licence has ended');
  await expect(banner).toContainText('1 licence ends within 30 days');
  const filters = page.getByRole('complementary', { name: 'Folders and filters' });
  await expect(filters.getByRole('button', { name: /Licence expired/ })).toContainText('1');
  await expect(filters.getByRole('button', { name: /Rights OK/ })).toContainText('1');
});

test('filters by rights state and folder, searches, and clears the filters', async ({ page }) => {
  const w = await stub(page);
  await open(page);
  const filters = page.getByRole('complementary', { name: 'Folders and filters' });
  await filters.getByRole('button', { name: /Licence expired/ }).click();
  await expect(page.getByRole('heading', { name: 'Assets (1)' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Festival banner/ })).toBeVisible();
  expect(w.calls.some((c) => c.path.includes('state=expired'))).toBe(true);
  await filters.getByRole('button', { name: /^Any/ }).click();
  await filters.getByRole('button', { name: /Customer content/ }).click();
  await expect(page.getByRole('button', { name: /^Customer photo, Anita/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Tin front/ })).toHaveCount(0);
  await page.getByLabel('Search assets').fill('nothing like it');
  await expect(page.getByText('No asset fits this search and filter.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear the filters' }).click();
  await expect(page.getByRole('heading', { name: 'Assets (5)' })).toBeVisible();
});

test('an owner uploads a photo with its rights and it appears, selected, with its rights state', async ({ page }) => {
  const w = await stub(page);
  await open(page);
  await page.getByRole('button', { name: 'Upload asset' }).click();
  const form = page.getByRole('form', { name: 'Upload an asset' });
  await form.getByLabel('Image or video file').setInputFiles({ name: 'gift-box.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.getByLabel('Name')).toHaveValue('gift-box');
  await form.getByLabel('Name').fill('Gift box render');
  await form.getByLabel('Folder').selectOption('product');
  await form.getByLabel('Tags').fill('gift, box');
  await form.getByLabel('Owner or creator').fill('Studio Karki');
  await form.getByLabel('Licence', { exact: true }).fill('Commissioned, all uses');
  await form.getByLabel('Territory').fill('Nepal');
  await form.getByLabel('Term').fill('Perpetual');
  await form.getByLabel('Licence ends').fill('2028-06-30');
  await form.getByLabel('Instagram').check();
  await form.getByLabel('Paid ads allowed').check();
  await form.getByRole('button', { name: 'Upload asset' }).click();
  await expect(page.getByRole('complementary', { name: 'Gift box render details' })).toBeVisible();
  const post = w.calls.find((c) => c.m === 'POST' && c.path === '/knowledge/assets')!.body;
  expect(post).toMatchObject({
    kind: 'photo', name: 'Gift box render', folder: 'product', tags: ['gift', 'box'],
    rights: { owner: 'Studio Karki', licence: 'Commissioned, all uses', territory: 'Nepal', term: 'Perpetual', expiresAt: '2028-06-30', channels: ['instagram'], paidUse: true },
  });
  await expect(page.getByRole('button', { name: /^Gift box render/ })).toContainText('Rights OK');
  expect(w.calls.some((c) => c.path.endsWith('/proof'))).toBe(false);
});

test('a photo of people stays blocked until consent proof is attached, then can be archived and restored', async ({ page }) => {
  const w = await stub(page);
  await open(page);
  await page.getByRole('button', { name: /^Customer photo, Anita/ }).click();
  const detail = page.getByRole('complementary', { name: 'Customer photo, Anita details' });
  await expect(detail).toContainText('Approval is blocked for any post that uses it.');
  await expect(detail).toContainText('Not attached');
  await detail.getByLabel('Attach consent proof').setInputFiles({ name: 'consent.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await expect(detail.getByText('consent.pdf')).toBeVisible();
  await expect(detail).toContainText('Posts may use it.');
  expect(w.calls.find((c) => c.path.endsWith('/assets/a-anita/proof'))?.body).toMatchObject({ sourceId: 'up-1' });
  await detail.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('button', { name: /^Customer photo, Anita/ })).toHaveCount(0);
  await page.getByRole('complementary', { name: 'Folders and filters' }).getByRole('button', { name: /Archived/ }).click();
  await page.getByRole('button', { name: /^Customer photo, Anita/ }).click();
  await expect(page.getByRole('complementary', { name: 'Customer photo, Anita details' })).toContainText('Archived: no post can use it.');
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.getByRole('complementary', { name: 'Folders and filters' }).getByRole('button', { name: /Archived/ }).click();
  await expect(page.getByRole('button', { name: /^Customer photo, Anita/ })).toBeVisible();
});

test('the rights of an asset can be edited, and a licence fixes a missing-rights block', async ({ page }) => {
  const w = await stub(page);
  await open(page);
  await page.getByRole('button', { name: /^Untitled/ }).click();
  const detail = page.getByRole('complementary', { name: 'Untitled details' });
  await detail.getByRole('button', { name: 'Edit rights' }).click();
  await detail.getByLabel('Licence', { exact: true }).fill('Own work');
  await detail.getByRole('button', { name: 'Save' }).click();
  await expect(detail.getByRole('button', { name: 'Edit rights' })).toBeVisible();
  expect(w.calls.find((c) => c.m === 'PATCH')?.body).toMatchObject({ rights: { licence: 'Own work' } });
  await expect(page.getByRole('button', { name: /^Untitled/ })).toContainText('Rights OK');
});

test('an empty library invites the first upload, and a failed load can be retried', async ({ page }) => {
  const w = await stub(page, { assets: [], fail: true });
  await open(page);
  await expect(page.getByRole('alert').filter({ hasText: 'The asset library could not be loaded' })).toContainText('The library broke.');
  w.fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No assets yet')).toBeVisible();
  await expect(page.getByText('Upload a logo and product photos.')).toBeVisible();
  await page.getByRole('button', { name: 'Upload an asset' }).click();
  await expect(page.getByRole('form', { name: 'Upload an asset' })).toBeVisible();
});
