import { expect, test, type Locator, type Page } from '@playwright/test';

// Studio screens against a stubbed API. Bodies follow server/openapi.json; the server branch is not needed.
const B = 'brand-1';
const NOW = '2026-11-27T06:00:00.000Z';
const WEEK = '2026-11-29';
const money = (npr: string) => ({ npr: Number(npr).toFixed(2), usd: (Number(npr) / 150).toFixed(4) });
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en', 'ne'], status: 'active', createdAt: NOW };

// A 1x1 PNG; the previews are drawn at the sizes the contract names, not at the file's own.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const IMG = 'https://img.test/render.png';
const VID = 'https://img.test/render.mp4';

const planItem = (id: string, o: object = {}) => ({ id, day: WEEK, channel: 'instagram', format: 'carousel', idea: `Idea ${id}`, cta: 'Visit the shop', kind: 'carousel', ...o });
const card = (id: string, o: object = {}) => ({ id, kind: 'carousel', status: 'draft', currentVersion: 1, blockingCount: 0, thumbnailUrl: null, ...o });
const run = (o: object = {}) => ({ id: 'run-1', kind: 'generate', targets: ['pi-3'], state: 'running', error: null, startedAt: NOW, finishedAt: null, estimate: money('12'), actual: null, counts: {}, createdAt: NOW, ...o });
const sentence = (text: string, claim = false, factIds: string[] = []) => ({ text, claim, factIds });
const fact = { id: 'f-1', section: 'products', subjectName: 'Pashmina shawl', field: 'price', value: 4500, unit: 'NPR' };
const NEPALI = 'हिमालयको चिसोमा न्यानो पश्मिना, हातले बुनेको र नेपालमै बनाइएको';

const overview = (o: object = {}) => ({
  weekStart: WEEK, planApproved: true, ready: { facts: true }, latestRun: null, monthCost: money('38.5'), own: [],
  items: [
    { item: planItem('pi-1', { idea: 'Winter shawl carousel' }), draft: card('d-1', { blockingCount: 2, thumbnailUrl: IMG }) },
    { item: planItem('pi-2', { channel: 'facebook', format: 'text', kind: 'post', idea: 'Dashain greeting' }), draft: card('d-2', { kind: 'post', status: 'ready', currentVersion: 2 }) },
    { item: planItem('pi-3', { day: '2026-11-30', idea: 'Behind the loom video', format: 'short_video', kind: 'video' }), draft: null },
  ],
  ...o,
});

const render = (ratio: string, width: number, height: number, index = 0, extra: object = {}) => ({ ratio, width, height, overflow: false, index, type: 'image', url: IMG, ...extra });
const view = (o: Record<string, any> = {}) => ({
  draft: { id: 'd-1', planItemId: 'pi-1', kind: 'post', status: 'draft', currentVersion: 1, readyVersion: null, readyAt: null, createdAt: NOW },
  version: { version: 1, origin: 'model', createdAt: NOW },
  versions: [{ version: 1, origin: 'model', createdAt: NOW }],
  planItem: planItem('pi-1', { kind: 'post', format: 'text', idea: 'Winter shawl post' }),
  planApproved: true, weekStart: WEEK, channel: 'instagram', languages: ['en', 'ne'], missingLanguages: [],
  content: {
    copies: [
      { language: 'en', sentences: [sentence('Hand-woven in Patan.'), sentence('Priced at NPR 4,500.', true, ['f-1'])], hashtags: ['pashmina'], cta: 'Visit the shop' },
      { language: 'ne', sentences: [sentence(NEPALI)], hashtags: [], cta: 'पसल भ्रमण गर्नुहोस्' },
    ],
    slides: [], scenes: [], template: 'headline', ratios: ['1:1'],
  },
  leftOut: [{ language: 'en', text: 'The lowest price in Kathmandu', reason: 'no approved fact' }],
  facts: [fact], claims: [], captionLimit: 2200,
  findings: [
    { check: 'many_hashtags', blocking: false, where: 'hashtags en', message: 'There are 12 hashtags; 10 or fewer read better.' },
    { check: 'unverified_number', blocking: true, where: 'caption en', message: '15 is not in any cited fact.' },
  ],
  blockingCount: 1, renders: [], canMarkReady: false, cannotMarkReadyReason: '1 blocking finding: fix the unverified number first.', latestRun: null,
  ...o,
});
const visualView = (o: Record<string, any> = {}) => {
  const slides = [{ headline: 'Winter warmth' }, { headline: 'हिमाल पश्मिना — १५% छुट', subline: 'Hand-woven' }, { headline: 'Visit us' }];
  return view({
    draft: { id: 'd-1', planItemId: 'pi-1', kind: 'carousel', status: 'draft', currentVersion: 1, readyVersion: null, readyAt: null, createdAt: NOW },
    content: { ...view().content, slides, ratios: ['1:1', '9:16'] },
    findings: [{ check: 'not_rendered', blocking: true, where: 'carousel', message: 'This version has no render.' }],
    blockingCount: 1, cannotMarkReadyReason: 'Render the slides first.',
    ...o,
  });
};
const sized = () => [0, 1, 2].flatMap((i) => [render('1:1', 1080, 1080, i), render('9:16', 1080, 1920, i)]);

type World = { calls: string[]; bodies: any[]; overview: any; draft: any; runs: any[]; assets: any[]; pictures: any[]; offer: any; short?: boolean; voice?: any; altFail?: boolean };

async function stub(page: Page, init: Partial<World> & { failOverview?: boolean; failDraft?: boolean } = {}) {
  const w: World = { calls: [], bodies: [], overview: overview(), draft: view(), runs: [], assets: [], pictures: [], offer: { available: true, perPicture: money('4.65') }, ...init };
  await page.route('https://img.test/**', (r) =>
    r.request().url().endsWith('.mp4') ? r.fulfill({ status: 200, contentType: 'video/mp4', body: Buffer.alloc(0) }) : r.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
  );
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(`/api/brands/${B}`, '') || '/';
    const m = req.method();
    const body = req.postDataJSON?.() ?? null;
    w.calls.push(`${m} ${path}`);
    w.bodies.push({ m, path, body });
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const fail = (status: number, code: string, message: string) => send({ error: { code, message } }, status);
    let x: RegExpMatchArray | null;
    if (path === '/api/brands') return send([brand]);
    if (path === '/') return send(brand);
    if (path === '/knowledge/assets') return send(w.assets);
    if (path === '/studio/overview') return init.failOverview ? fail(500, 'internal', 'The overview broke.') : send(w.overview);
    if (path === '/studio/templates') {
      return send({
        templates: [{ name: 'headline', label: 'Headline', description: 'A big line of text' }, { name: 'offer', label: 'Offer', description: 'A badge and a price' }, { name: 'quote', label: 'Quote', description: 'A customer quote' }],
        ratios: [{ ratio: '1:1', width: 1080, height: 1080, label: 'Square' }, { ratio: '4:5', width: 1080, height: 1350, label: 'Portrait' }, { ratio: '9:16', width: 1080, height: 1920, label: 'Story' }, { ratio: '16:9', width: 1920, height: 1080, label: 'Wide' }],
        pictures: w.offer,
      });
    }
    if (path === '/studio/drafts/estimate') return send({ estimate: money('18'), remaining: money('960'), count: body.planItemIds.length });
    if (path === '/studio/drafts' && m === 'POST') {
      w.runs = [run({ targets: body.planItemIds })];
      return send(w.runs[0], 201);
    }
    if ((x = path.match(/^\/studio\/drafts\/([\w-]+)$/))) {
      if (init.failDraft) return fail(500, 'internal', 'The draft broke.');
      if (m === 'PATCH') {
        const c = w.draft.content;
        w.draft = { ...w.draft, draft: { ...w.draft.draft, status: 'draft', currentVersion: w.draft.version.version + 1 }, version: { version: w.draft.version.version + 1, origin: 'owner', createdAt: NOW }, content: { ...c, ...body, copies: c.copies.map((k: any) => body.copies?.find((n: any) => n.language === k.language) ?? k) }, renders: [], canMarkReady: true, cannotMarkReadyReason: null, findings: [], blockingCount: 0 };
      }
      return send(w.draft);
    }
    if (path === '/studio/drafts/d-1/render') {
      w.runs = [run({ id: 'run-r', kind: 'render', targets: ['d-1'] })];
      return send(w.runs[0], 201);
    }
    if (path === '/studio/drafts/d-1/ready') {
      w.draft = { ...w.draft, draft: { ...w.draft.draft, status: 'ready', readyVersion: w.draft.version.version, readyAt: NOW } };
      return send(w.draft);
    }
    if (path === '/studio/drafts/d-1/alt/suggest') return w.altFail ? fail(402, 'budget', 'This call may cost NPR 1.00; NPR 0.50 of this month’s AI budget is left') : send({ alt: 'A woven shawl on a loom in soft light.', cost: money('0.4') });
    if (path === '/studio/drafts/d-1/voice-check') return send(w.voice ?? { notes: [], skipped: null, cost: money('0.6') });
    if (path === '/studio/drafts/d-1/pictures/estimate') return send({ estimate: money('13.95'), remaining: money('960'), count: body.count ?? 3 });
    if (path === '/studio/drafts/d-1/pictures' && m === 'POST') {
      w.runs = [run({ id: 'run-p', kind: 'picture', targets: ['d-1'], estimate: money('13.95'), counts: { slide: body.slide, asked: body.count ?? 3, pictures: 0 } })];
      return send(w.runs[0], 201);
    }
    if (path === '/studio/drafts/d-1/pictures') return send({ pictures: w.pictures });
    if ((x = path.match(/^\/studio\/drafts\/d-1\/pictures\/([\w-]+)\/asset$/))) {
      const n = w.pictures.findIndex((p) => p.id === x![1]) + 1;
      const a = asset(`a-${x[1]}`, `AI picture ${n}.png`, { variant: 'generated', rights: { licence: 'AI-generated with Qwen Image 3' }, source: { id: `s-${x[1]}`, kind: 'upload', uri: `generated:${x[1]}`, meta: { filename: `AI picture ${n}.png`, generated: { model: 'mock' } }, downloadUrl: IMG } });
      w.assets = [...w.assets, a];
      w.pictures = w.pictures.map((p) => (p.id === x![1] ? { ...p, assetId: a.id } : p));
      return send(a);
    }
    if ((x = path.match(/^\/studio\/runs\/([\w-]+)\/retry$/))) {
      const r = w.runs.find((r) => r.id === x![1])!;
      Object.assign(r, { state: 'running', polled: false, retried: true });
      return send(r);
    }
    if ((x = path.match(/^\/studio\/runs\/([\w-]+)$/))) {
      const r = w.runs.find((r) => r.id === x![1]) ?? run({ id: x![1], state: 'completed' });
      // The first poll is still running; the next one finishes and the results appear.
      if (r.polled) {
        r.state = 'completed';
        const got = r.kind === 'picture' && w.short && !r.retried ? r.counts.asked - 1 : r.counts.asked;
        r.counts = r.kind === 'generate' ? { drafted: r.targets.length, failed: 0 } : r.kind === 'picture' ? { ...r.counts, pictures: got } : { rendered: 6 };
        if (r.kind === 'picture') w.pictures = Array.from({ length: got }, (_, i) => ({ id: `p-${i + 1}`, slide: r.counts.slide, width: 1080, height: 1350, url: IMG, assetId: null, inUse: false, createdAt: NOW }));
        else if (r.kind === 'generate') w.overview = { ...w.overview, items: w.overview.items.map((i: any) => (r.targets.includes(i.item.id) ? { ...i, draft: card('d-9', { kind: i.item.kind }) } : i)) };
        else w.draft = { ...w.draft, renders: sized(), findings: [], blockingCount: 0, canMarkReady: true, cannotMarkReadyReason: null };
      }
      r.polled = true;
      return send(r);
    }
    return fail(404, 'not_stubbed', `${m} ${path}`);
  });
  return w;
}

/** Tab until the locator has focus; a control that cannot be reached by keyboard fails here. */
async function tabTo(page: Page, target: Locator, key = 'Tab') {
  for (let i = 0; i < 150; i++) {
    await page.keyboard.press(key);
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error('not reachable by keyboard');
}

test('dashboard shows drafted, ready and undrafted items by day, with the month cost', async ({ page }) => {
  await stub(page);
  await page.goto(`/app/b/${B}/studio`);
  await expect(page.getByRole('heading', { name: 'Studio', exact: true })).toBeVisible();
  const drafted = page.getByRole('article', { name: 'Instagram carousel' });
  await expect(drafted.getByText('Winter shawl carousel', { exact: true })).toBeVisible();
  await expect(drafted.getByText('Draft', { exact: true })).toBeVisible();
  await expect(drafted.getByText('2 blocking')).toBeVisible();
  await expect(drafted.getByRole('img', { name: /First image/ })).toBeVisible();
  await expect(drafted.getByRole('link', { name: /Open draft/ })).toHaveAttribute('href', `/app/b/${B}/studio/drafts/d-1`);
  const ready = page.getByRole('article', { name: 'Facebook text post' });
  await expect(ready.getByText('Ready', { exact: true })).toBeVisible();
  const undrafted = page.getByRole('article', { name: 'Instagram video' });
  await expect(undrafted.getByText('Not drafted')).toBeVisible();
  await expect(undrafted.getByRole('button', { name: /Draft/ })).toBeEnabled();
  await expect(page.getByRole('heading', { name: /Sunday/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Monday/ })).toBeVisible();
  await expect(page.getByText('NPR 38.50')).toBeVisible();
});

test('the week switcher asks for the next week', async ({ page }) => {
  const w = await stub(page);
  await page.goto(`/app/b/${B}/studio`);
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page).toHaveURL(/week=2026-12-06/);
  await expect.poll(() => w.calls.includes('GET /studio/overview')).toBe(true);
  expect(w.bodies.filter((b) => b.path === '/studio/overview').length).toBeGreaterThan(1);
});

test('a week with no approved plan says so and links to the Plan calendar', async ({ page }) => {
  await stub(page, { overview: overview({ planApproved: false, items: [] }) });
  await page.goto(`/app/b/${B}/studio`);
  await expect(page.getByText('This week has no approved plan')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the Plan calendar' })).toHaveAttribute('href', new RegExp(`/app/b/${B}/plan`));
  await expect(page.getByRole('button', { name: /Draft all/ })).toHaveCount(0);
});

test('Draft all asks for the cost first, then follows the run until the items are drafted', async ({ page }) => {
  const w = await stub(page);
  await page.goto(`/app/b/${B}/studio`);
  await page.getByRole('button', { name: 'Draft all (1)' }).click();
  const confirm = page.getByRole('region', { name: 'Confirm the cost' });
  await expect(confirm).toContainText('NPR 18.00');
  await expect(confirm).toContainText('NPR 960.00');
  expect(w.calls).not.toContain('POST /studio/drafts');
  await confirm.getByRole('button', { name: 'Confirm and start' }).click();
  await expect(page.getByRole('region', { name: 'Writing drafts' })).toBeVisible();
  expect(w.bodies.find((b) => b.m === 'POST' && b.path === '/studio/drafts')!.body).toEqual({ planItemIds: ['pi-3'] });
  await expect(page.getByText('1 drafted.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('article', { name: 'Instagram video' }).getByRole('link', { name: /Open draft/ })).toBeVisible();
});

test('a single item can be drafted through the same confirmation, and can be declined', async ({ page }) => {
  const w = await stub(page);
  await page.goto(`/app/b/${B}/studio`);
  await page.getByRole('article', { name: 'Instagram video' }).getByRole('button', { name: /Draft/ }).click();
  await page.getByRole('region', { name: 'Confirm the cost' }).getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByRole('region', { name: 'Confirm the cost' })).toHaveCount(0);
  expect(w.calls).not.toContain('POST /studio/drafts');
});

test('drafting is blocked with its reason while the brand has no approved fact', async ({ page }) => {
  await stub(page, { overview: overview({ ready: { facts: false } }) });
  await page.goto(`/app/b/${B}/studio`);
  await expect(page.getByText('Drafting needs an approved fact')).toBeVisible();
  await expect(page.getByRole('button', { name: /Draft all/ })).toBeDisabled();
});

test('the editor shows copy with cited facts, the left-out claim and findings with blocking first, and Mark ready is disabled with its reason', async ({ page }) => {
  await stub(page);
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('heading', { name: 'Winter shawl post' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '1 thing blocks Ready' })).toBeVisible();
  const items = page.getByRole('region', { name: /thing blocks Ready/ }).getByRole('listitem');
  await expect(items.nth(0)).toContainText('Number not in a cited fact');
  await expect(items.nth(0)).toContainText('Blocks Ready');
  await expect(items.nth(1)).toContainText('Advice only');
  await expect(page.getByText('The lowest price in Kathmandu')).toBeVisible();
  await expect(page.getByText('Fact: Pashmina shawl · Price: 4500 NPR')).toBeVisible();
  await expect(page.getByLabel('Sentence 1 in नेपाली (Nepali)')).toHaveValue(NEPALI);
  const mark = page.getByRole('button', { name: 'Mark ready' });
  await expect(mark).toBeDisabled();
  await expect(page.getByText('1 blocking finding: fix the unverified number first.')).toBeVisible();
  // Devanagari is never clipped: the box grows to its text.
  const box = await page.getByLabel('Sentence 1 in नेपाली (Nepali)').evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  expect(box.scroll).toBeLessThanOrEqual(box.client + 1);
});

test('a text post says it has no picture', async ({ page }) => {
  await stub(page);
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('A text post has no picture')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Render/ })).toHaveCount(0);
});

test('editing a ready draft sends it back to draft as a new version', async ({ page }) => {
  const w = await stub(page, { draft: view({ draft: { ...view().draft, status: 'ready', readyVersion: 1, readyAt: NOW }, findings: [], blockingCount: 0, canMarkReady: true, cannotMarkReadyReason: null }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('Ready as version 1')).toBeVisible();
  await page.getByLabel('Sentence 1 in English').fill('Hand-woven in Patan, Nepal.');
  await expect(page.getByText(/Saving makes version 2 and puts this draft back to draft/)).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Ready as version 1')).toHaveCount(0);
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  const patch = w.bodies.find((b) => b.m === 'PATCH')!.body;
  expect(patch.baseVersion).toBe(1);
  expect(patch.copies.find((c: any) => c.language === 'en').sentences[0].text).toBe('Hand-woven in Patan, Nepal.');
  await expect(page.getByRole('button', { name: 'Mark ready' })).toBeEnabled();
});

test('marking a draft ready sends the request and shows the ready version', async ({ page }) => {
  const w = await stub(page, { draft: view({ findings: [], blockingCount: 0, canMarkReady: true, cannotMarkReadyReason: null }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByText('Ready as version 1')).toBeVisible();
  expect(w.calls).toContain('POST /studio/drafts/d-1/ready');
});

test('Render costs NPR 0, follows its run, and then shows the slides in order at two sizes with their pixel size', async ({ page }) => {
  const w = await stub(page, { draft: visualView() });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('Not rendered yet')).toBeVisible();
  const btn = page.getByRole('button', { name: /^Render/ });
  await expect(btn).toContainText('NPR 0');
  await btn.click();
  await expect(page.getByRole('region', { name: 'Rendering' })).toBeVisible();
  expect(w.calls).toContain('POST /studio/drafts/d-1/render');
  const previews = page.getByRole('region', { name: 'Rendered previews' });
  await expect(previews.getByRole('img')).toHaveCount(3, { timeout: 15_000 });
  await expect(previews.getByRole('img').nth(0)).toHaveAccessibleName('Slide 1 of 3 at 1:1');
  await expect(previews.getByRole('img').nth(2)).toHaveAccessibleName('Slide 3 of 3 at 1:1');
  await expect(previews.getByText('1:1 · 1080 × 1080 px').first()).toBeVisible();
  const ratioOf = async (i: number) => previews.getByRole('img').nth(i).evaluate((el: HTMLImageElement) => el.getBoundingClientRect().width / el.getBoundingClientRect().height);
  expect(await ratioOf(0)).toBeCloseTo(1, 1);
  await previews.getByRole('button', { name: /9:16/ }).click();
  await expect(previews.getByRole('img').nth(0)).toHaveAccessibleName('Slide 1 of 3 at 9:16');
  await expect(previews.getByText('9:16 · 1080 × 1920 px').first()).toBeVisible();
  expect(await ratioOf(0)).toBeCloseTo(1080 / 1920, 1);
  await expect(page.getByRole('button', { name: 'Mark ready' })).toBeEnabled();
});

test('the Rendering strip announces the finish and then leaves by itself, and the previews are big enough to judge', async ({ page }) => {
  await stub(page, { draft: visualView() });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: /^Render/ }).click();
  const strip = page.getByRole('region', { name: 'Rendering' });
  // Its state is a polite live region while it is shown.
  await expect(strip.getByRole('status')).toContainText('Completed', { timeout: 15_000 });
  const previews = page.getByRole('region', { name: 'Rendered previews' });
  await expect(previews.getByRole('img')).toHaveCount(3);
  const box = await previews.getByRole('img').first().boundingBox();
  expect(box!.width).toBeGreaterThan(400);
  await expect(strip).toHaveCount(0, { timeout: 15_000 });
});

test('a slide that overflows is flagged on its preview', async ({ page }) => {
  await stub(page, { draft: visualView({ renders: [render('1:1', 1080, 1080, 0, { overflow: true }), render('1:1', 1080, 1080, 1)] }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('Text does not fit')).toHaveCount(1);
});

test('a video draft has a native player with controls and the script beside it, and a render note', async ({ page }) => {
  const scenes = [
    { onScreenText: 'Spun by hand', voiceover: 'Every thread is spun by hand in Patan.', shot: 'Close-up of the loom', seconds: 4 },
    { onScreenText: 'पश्मिनाको न्यानोपन', voiceover: 'नेपालमै बनाइएको', shot: 'Shawl on a shoulder', seconds: 5 },
  ];
  await stub(page, {
    draft: view({
      draft: { ...view().draft, kind: 'video' },
      content: { ...view().content, scenes, ratios: ['9:16'] },
      renders: [render('9:16', 1080, 1920, 0, { type: 'video', url: VID }), render('9:16', 1080, 1920, 0), render('9:16', 1080, 1920, 1)],
      findings: [], blockingCount: 0, canMarkReady: true, cannotMarkReadyReason: null,
      latestRun: run({ id: 'run-v', kind: 'render', state: 'completed', error: 'The video engine is not available, so the images were kept.' }),
    }),
  });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  const video = page.getByLabel('Video, 9:16');
  await expect(video).toHaveAttribute('controls', '');
  await expect(page.getByText('9:16 · 1080 × 1920 px').first()).toBeVisible();
  await expect(page.getByLabel('On screen, scene 1')).toHaveValue('Spun by hand');
  await expect(page.getByLabel('On screen, scene 2')).toHaveValue('पश्मिनाको न्यानोपन');
  await expect(page.getByLabel('Voiceover, scene 1')).toHaveValue('Every thread is spun by hand in Patan.');
  await expect(page.getByLabel('Seconds, scene 2')).toHaveValue('5');
  await expect(page.getByRole('img', { name: 'Scene 2 of 2 at 9:16' })).toBeVisible();
});

test('the editor is usable by keyboard alone: edit a sentence, save, mark ready', async ({ page }) => {
  const w = await stub(page, { draft: view({ findings: [], blockingCount: 0, canMarkReady: true, cannotMarkReadyReason: null }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  const save = page.getByRole('button', { name: 'Save changes' });
  await expect(save).toBeDisabled();
  await tabTo(page, page.getByLabel('Sentence 1 in English'));
  await page.keyboard.type(' Made to last.');
  await expect(save).toBeEnabled();
  await tabTo(page, save, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  expect(w.calls).toContain('PATCH /studio/drafts/d-1');
  await tabTo(page, page.getByRole('button', { name: 'Mark ready' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Ready as version 2')).toBeVisible();
});

test('a draft whose week is no longer approved stays readable and says it is stale', async ({ page }) => {
  await stub(page, { draft: view({ planApproved: false, planItem: null }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('This plan item is no longer approved')).toBeVisible();
  await expect(page.getByLabel('Sentence 1 in English')).toBeVisible();
});

test('a language the model left empty is offered for writing', async ({ page }) => {
  await stub(page, { draft: view({ missingLanguages: ['ne'], content: { ...view().content, copies: [view().content.copies[0]] } }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('The model wrote nothing in this language')).toBeVisible();
  await expect(page.getByLabel('Sentence 1 in नेपाली (Nepali)')).toHaveValue('');
});

test('errors show an error state with a way to retry', async ({ page }) => {
  await stub(page, { failOverview: true, failDraft: true });
  await page.goto(`/app/b/${B}/studio`);
  await expect(page.getByRole('alert').filter({ hasText: 'could not be loaded' })).toContainText('The overview broke.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('alert').filter({ hasText: 'The draft could not be loaded' })).toContainText('The draft broke.');
});

// What the server says of an asset's rights (server/src/domain/knowledge/rights.ts), for the few cases the specs use.
const rightsView = (r: { licence?: string; expiresAt?: string }) => {
  const end = r.expiresAt ? Date.parse(r.expiresAt) : null;
  if (!r.licence) return { state: 'missing', blocked: true, reason: 'No licence is on file', expiresAt: null, daysLeft: null };
  if (end !== null && end <= Date.now()) return { state: 'expired', blocked: true, reason: `The licence ended on ${r.expiresAt!.slice(0, 10)}`, expiresAt: new Date(end).toISOString(), daysLeft: null };
  return { state: 'ok', blocked: false, reason: null, expiresAt: end === null ? null : new Date(end).toISOString(), daysLeft: null };
};
const asset = (id: string, filename: string, o: Record<string, any> = {}) => {
  const rights = o.rights ?? { licence: 'Own photo, all uses' };
  return {
    id, sourceId: `s-${id}`, kind: 'photo', variant: null, name: filename, folder: null, tags: [], proof: null, archivedAt: null,
    rights, rightsView: rightsView(rights), licensed: !!rights.licence, createdAt: NOW,
    source: { id: `s-${id}`, kind: 'upload', uri: `upload:${id}`, meta: { filename }, downloadUrl: IMG }, ...o,
  };
};
const lastPatch = (w: World) => w.bodies.filter((b) => b.m === 'PATCH').at(-1)!.body;

test('the back link opens the draft\'s own week, and the plain dashboard when the item is gone', async ({ page }) => {
  await stub(page, { draft: view({ weekStart: '2026-11-22' }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('link', { name: 'Back to Studio' })).toHaveAttribute('href', `/app/b/${B}/studio?week=2026-11-22`);
  await page.getByRole('link', { name: 'Back to Studio' }).click();
  await expect(page).toHaveURL(/\/studio\?week=2026-11-22$/);
  await stub(page, { draft: view({ weekStart: null, planItem: null, planApproved: false }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('link', { name: 'Back to Studio' })).toHaveAttribute('href', `/app/b/${B}/studio`);
});

test('a carousel keeps 2 to 10 slides: slides can be added and removed, and the limits disable the buttons', async ({ page }) => {
  const w = await stub(page, { draft: visualView() });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Remove slide 3' }).click();
  await expect(page.getByLabel('Headline, slide 3')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove slide 1' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Remove slide 2' })).toBeDisabled();
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: /^Add slide/ }).click();
  await expect(page.getByLabel('Headline, slide 10')).toHaveValue('New slide');
  await expect(page.getByRole('button', { name: /^Add slide/ })).toBeDisabled();
  await page.getByLabel('Headline, slide 10').fill('The last one');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  const slides = lastPatch(w).slides;
  expect(slides).toHaveLength(10);
  expect(slides[0].headline).toBe('Winter warmth');
  expect(slides[9].headline).toBe('The last one');
});

test('a single image has no add or remove slide', async ({ page }) => {
  await stub(page, { draft: visualView({ draft: { ...visualView().draft, kind: 'static' }, content: { ...visualView().content, slides: [{ headline: 'One' }] } }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('textbox', { name: 'Headline', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /slide/i })).toHaveCount(0);
});

test('scenes and caption sentences can be added and removed', async ({ page }) => {
  const scenes = [
    { onScreenText: 'Spun by hand', voiceover: 'v1', shot: 's1', seconds: 4 },
    { onScreenText: 'Warm', voiceover: 'v2', shot: 's2', seconds: 5 },
  ];
  const w = await stub(page, { draft: view({ draft: { ...view().draft, kind: 'video' }, content: { ...view().content, scenes, ratios: ['9:16'] } }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('On screen, scene 3')).toHaveValue('New scene');
  await page.getByLabel('On screen, scene 3').fill('Shop now');
  await page.getByRole('button', { name: 'Remove scene 1' }).click();
  await expect(page.getByLabel('On screen, scene 2')).toHaveValue('Shop now');
  await expect(page.getByLabel('On screen, scene 3')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add a sentence in English' }).click();
  await page.getByLabel('Sentence 3 in English').fill('Made to last.');
  await page.getByRole('button', { name: 'Remove English sentence 1' }).click();
  // The Nepali caption has one sentence and keeps it.
  await expect(page.getByRole('button', { name: 'Remove नेपाली (Nepali) sentence 1' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  const patch = lastPatch(w);
  expect(patch.scenes.map((s: any) => s.onScreenText)).toEqual(['Warm', 'Shop now']);
  expect(patch.copies.find((c: any) => c.language === 'en').sentences.map((s: any) => s.text)).toEqual(['Priced at NPR 4,500.', 'Made to last.']);
});

test('a slide photo is picked from the brand assets: unlicensed and expired ones are shown as unavailable with the reason', async ({ page }) => {
  const assets = [
    asset('a-ok', 'shawl.jpg'),
    asset('a-none', 'untitled.jpg', { rights: {} }),
    asset('a-old', 'old-campaign.jpg', { rights: { licence: 'Agency, one season', expiresAt: '2025-01-31' } }),
    asset('a-logo', 'logo.png', { kind: 'logo' }),
  ];
  const w = await stub(page, { draft: visualView(), assets });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Choose a photo for slide 2' }).click();
  const list = page.getByRole('group', { name: 'Photos for slide 2' });
  await expect(list.getByText('logo.png')).toHaveCount(0);
  await expect(list.getByRole('listitem').filter({ hasText: 'untitled.jpg' })).toContainText('Unavailable: No licence is on file. Fix it in Assets.');
  await expect(list.getByRole('listitem').filter({ hasText: 'old-campaign.jpg' })).toContainText('Unavailable: The licence ended on 2025-01-31. Fix it in Assets.');
  await expect(list.getByRole('button', { name: /untitled.jpg/ })).toBeDisabled();
  await expect(list.getByRole('button', { name: /old-campaign.jpg/ })).toBeDisabled();
  await list.getByRole('button', { name: /shawl.jpg/ }).click();
  await expect(page.getByText('shawl.jpg')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  const slides = lastPatch(w).slides;
  expect(slides[1].photoAssetId).toBe('a-ok');
  expect(slides[0].photoAssetId).toBeUndefined();
});

test('a slide photo can be removed', async ({ page }) => {
  const draft = visualView();
  const w = await stub(page, { draft: { ...draft, content: { ...draft.content, slides: [{ headline: 'A', photoAssetId: 'a-ok' }, { headline: 'B' }, { headline: 'C' }] } }, assets: [asset('a-ok', 'shawl.jpg')] });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText('shawl.jpg')).toBeVisible();
  await page.getByRole('button', { name: 'Remove photo from slide 1' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  expect(lastPatch(w).slides[0].photoAssetId).toBeUndefined();
});

test('a brand without photos says where to add one', async ({ page }) => {
  await stub(page, { draft: visualView(), assets: [asset('a-logo', 'logo.png', { kind: 'logo' })] });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Choose a photo for slide 3' }).click();
  await expect(page.getByRole('group', { name: 'Photos for slide 3' })).toContainText('The brand has no photos yet');
  await expect(page.getByRole('group', { name: 'Photos for slide 3' }).getByRole('link', { name: 'Assets' })).toHaveAttribute('href', `/app/b/${B}/assets`);
});

test('on a phone the editor fits the screen: the header buttons wrap, every hashtag shows and the nav shows Studio', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tags = ['Unnati', 'EducationLoan', 'Nepal', 'StudentLoan', 'DigitalLoan', 'ApplyOnline', 'CollegeFees', 'Kathmandu', 'Butwal', 'NPR'];
  const [en, ne] = view().content.copies;
  await stub(page, { draft: visualView({ content: { ...visualView().content, copies: [{ ...en, hashtags: tags }, ne] } }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('button', { name: 'Mark ready' })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const box = page.getByLabel('Hashtags in English');
  await expect(box).toHaveValue(tags.join(' '));
  const size = await box.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  expect(size.scroll).toBeLessThanOrEqual(size.client + 1);
  await expect(page.getByRole('navigation', { name: 'Product' }).getByRole('link', { name: 'Studio' })).toBeInViewport({ ratio: 1 });
});

test('generates pictures for a slide: price first, then options, and the chosen one goes in the form', async ({ page }) => {
  const w = await stub(page, { draft: visualView() });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText(/NPR 4\.65.* a picture/).first()).toBeVisible();
  await page.getByLabel('Picture brief, slide 1').fill('Morning mist over terraced tea gardens, calm, room at the bottom');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  expect(lastPatch(w).slides[0].picture).toBe('Morning mist over terraced tea gardens, calm, room at the bottom');
  await page.getByRole('button', { name: 'Generate pictures for slide 1' }).click();
  const confirm = page.getByRole('region', { name: 'Confirm the cost' });
  await expect(confirm).toContainText('Making 3 pictures for slide 1');
  await expect(confirm).toContainText('13.95');
  await confirm.getByRole('button', { name: 'Confirm and start' }).click();
  expect(w.bodies.find((b) => b.m === 'POST' && b.path === '/studio/drafts/d-1/pictures')!.body).toEqual({ slide: 0, count: 3 });
  await expect(page.getByRole('img', { name: 'Option 3 for slide 1' })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Option \d for slide 1$/ })).toHaveCount(3);
  await page.getByRole('button', { name: 'Use this picture option 2 for slide 1' }).click();
  await expect(page.getByText('AI picture 2.png')).toBeVisible();
  await expect(page.getByText(/^Unsaved changes/)).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 3, written by you')).toBeVisible();
  expect(lastPatch(w).slides[0].photoAssetId).toBe('a-p-2');
});

test('Generate waits for a saved brief', async ({ page }) => {
  const draft = visualView();
  await stub(page, { draft: { ...draft, content: { ...draft.content, slides: [{ headline: 'A', picture: 'Tea gardens at dawn' }, { headline: 'B' }, { headline: 'C' }] } } });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  const generate = page.getByRole('button', { name: 'Generate pictures for slide 1' });
  await expect(generate).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Generate pictures for slide 2' })).toBeDisabled();
  await expect(page.getByText('Write a picture brief for slide 2 first.')).toBeVisible();
  await page.getByLabel('Picture brief, slide 1').fill('Tea gardens at dusk');
  await expect(generate).toBeDisabled();
  await expect(page.getByText('Save your changes first: pictures are made from the saved brief.').first()).toBeVisible();
});

test('a quote slide offers no Generate and says why', async ({ page }) => {
  const draft = visualView();
  await stub(page, { draft: { ...draft, content: { ...draft.content, template: 'quote' } } });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('button', { name: /^Generate pictures/ })).toHaveCount(0);
  await expect(page.getByText("A quote's photo is the person quoted, so it can't be generated.").first()).toBeVisible();
});

test('says when picture generation is not set up', async ({ page }) => {
  const draft = visualView();
  await stub(page, { draft: { ...draft, content: { ...draft.content, slides: [{ headline: 'A', picture: 'Tea gardens at dawn' }, { headline: 'B' }] } }, offer: { available: false, perPicture: null } });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('button', { name: 'Generate pictures for slide 1' })).toBeDisabled();
  await expect(page.getByText('Picture generation is not set up on this server.').first()).toBeVisible();
});

test('the photo picker tags an AI-generated asset', async ({ page }) => {
  const gen = asset('a-gen', 'AI picture 1.png', { variant: 'generated', source: { id: 's-gen', kind: 'upload', uri: 'generated:s-gen', meta: { filename: 'AI picture 1.png', generated: { model: 'mock' } }, downloadUrl: IMG } });
  await stub(page, { draft: visualView(), assets: [asset('a-ok', 'shawl.jpg'), gen] });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Choose a photo for slide 1' }).click();
  const list = page.getByRole('group', { name: 'Photos for slide 1' });
  await expect(list.getByRole('listitem').filter({ hasText: 'AI picture 1.png' })).toContainText('AI-generated');
  await expect(list.getByRole('listitem').filter({ hasText: 'shawl.jpg' })).not.toContainText('AI-generated');
});

test('after a slide is removed, the pictures of the slides after it follow them, and a picked one goes on the right slide', async ({ page }) => {
  const draft = visualView();
  const slides = [{ headline: 'One', picture: 'A loom' }, { headline: 'Two', picture: 'Tea gardens' }, { headline: 'Three', picture: 'A river' }];
  const pictures = [{ id: 'p-two', slide: 1, width: 1080, height: 1350, url: IMG, assetId: null, inUse: false, createdAt: NOW }];
  const w = await stub(page, { draft: { ...draft, content: { ...draft.content, slides } }, pictures });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('img', { name: 'Option 1 for slide 2' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove slide 1' }).click();
  await expect(page.getByRole('img', { name: 'Option 1 for slide 1' })).toBeVisible();
  await expect(page.getByRole('img', { name: /for slide 2$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Use this picture option 1 for slide 1' }).click();
  await expect(page.getByText('AI picture 1.png')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  const sent = lastPatch(w).slides;
  expect(sent.map((s: any) => [s.headline, s.from, s.photoAssetId])).toEqual([['Two', 1, 'a-p-two'], ['Three', 2, undefined]]);
});

test('a run that brought fewer pictures than asked offers to make the rest, at their price', async ({ page }) => {
  const draft = visualView();
  const w = await stub(page, { draft: { ...draft, content: { ...draft.content, slides: [{ headline: 'A', picture: 'Tea gardens at dawn' }, { headline: 'B' }] } }, short: true });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Generate pictures for slide 1' }).click();
  await page.getByRole('button', { name: 'Confirm and start' }).click();
  await expect(page.getByText('2 of 3 pictures arrived.')).toBeVisible();
  await expect(page.getByRole('img', { name: /^Option \d for slide 1$/ })).toHaveCount(2);
  const rest = page.getByRole('button', { name: /^Make the missing picture/ });
  await expect(rest).toContainText('NPR 4.65');
  await rest.click();
  expect(w.calls).toContain('POST /studio/runs/run-p/retry');
  await expect(page.getByRole('img', { name: /^Option \d for slide 1$/ })).toHaveCount(3);
});

const claim = (o: object = {}) => ({ where: 'caption en', kind: 'superlative', text: 'best', sentence: 'The best shawl in town.', backed: false, factId: null, ...o });

test('the checks panel lists each claim as backed or not, and the voice check shows advice only', async ({ page }) => {
  const w = await stub(page, {
    draft: view({
      claims: [claim(), claim({ kind: 'price', text: '4500', sentence: 'Priced at NPR 4,500.', backed: true, factId: 'f-1' })],
      findings: [{ check: 'unbacked_claim', blocking: true, where: 'caption en', message: '"best" is a superlative claim and no approved fact this draft cites says it.' }],
    }),
    voice: { notes: [{ where: 'caption en', note: 'Reads cold; add a greeting.' }], skipped: null, cost: money('0.6') },
  });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  const panel = page.getByRole('region', { name: 'Claims, alt text and voice' });
  await expect(panel.getByText('Blocked: unverified claim')).toBeVisible();
  const list = panel.getByRole('list', { name: 'Claims in the text' });
  await expect(list.getByRole('listitem').filter({ hasText: 'best' })).toContainText('not in any fact this draft cites');
  await expect(list.getByRole('listitem').filter({ hasText: '4500' })).toContainText('backed by an approved fact');
  await expect(page.getByText('Claim with no approved fact').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark ready' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Check the voice' }).click();
  await expect(panel.getByRole('list', { name: 'Voice notes' })).toContainText('Reads cold; add a greeting.');
  await expect(panel.getByText('Advice only').first()).toBeVisible();
  expect(w.calls).toContain('POST /studio/drafts/d-1/voice-check');
});

test('a voice check with no rules says why nothing was asked', async ({ page }) => {
  await stub(page, { voice: { notes: [], skipped: 'The brand has no approved voice rules to check against. Add them in the brand book.', cost: null } });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: 'Check the voice' }).click();
  await expect(page.getByText('The brand has no approved voice rules')).toBeVisible();
});

test('a photo slide needs alt text: the model suggests it, the owner keeps it and saves', async ({ page }) => {
  const draft = visualView();
  const w = await stub(page, {
    draft: { ...draft, content: { ...draft.content, slides: [{ headline: 'A', photoAssetId: 'a-ok' }, { headline: 'B' }, { headline: 'C' }] },
      findings: [{ check: 'missing_alt', blocking: true, where: 'slide 1', message: 'Slide 1 has a photograph and no alt text' }] },
    assets: [asset('a-ok', 'shawl.jpg')],
  });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByRole('region', { name: 'Claims, alt text and voice' }).getByText('Alt text missing on 1')).toBeVisible();
  await expect(page.getByLabel('Alt text, slide 1')).toHaveValue('');
  await expect(page.getByLabel('Alt text, slide 2')).toHaveCount(0); // a card with no photograph is read out as its own text
  await page.getByRole('button', { name: /Suggest alt text/ }).click();
  await expect(page.getByLabel('Alt text, slide 1')).toHaveValue('A woven shawl on a loom in soft light.');
  expect(w.bodies.find((b) => b.path.endsWith('/alt/suggest'))!.body).toEqual({ slide: 0 });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  expect(lastPatch(w).slides[0].alt).toBe('A woven shawl on a loom in soft light.');
});

test('the suggestion waits for a saved photo, and a budget refusal shows its message', async ({ page }) => {
  const draft = visualView();
  await stub(page, { draft: { ...draft, content: { ...draft.content, slides: [{ headline: 'A', photoAssetId: 'a-ok' }, { headline: 'B' }, { headline: 'C' }] } }, assets: [asset('a-ok', 'shawl.jpg')], altFail: true });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await page.getByRole('button', { name: /Suggest alt text/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'AI budget is left' })).toBeVisible();
  await page.getByLabel('Headline, slide 1').fill('Changed');
  await expect(page.getByRole('button', { name: /Suggest alt text/ })).toBeDisabled();
  await expect(page.getByText('Save the photo first')).toBeVisible();
});

test('a caption shows its length against the channel limit, and says when it is over', async ({ page }) => {
  await stub(page, { draft: view({ captionLimit: 40 }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText(/^\d+ of 40 characters on Instagram/).first()).toBeVisible();
  await expect(page.getByText(/too many, which blocks Ready/).first()).toBeVisible();
});

test('the version list shows every version, the current one and the ready one', async ({ page }) => {
  await stub(page, { draft: view({ draft: { ...view().draft, status: 'ready', readyVersion: 2, currentVersion: 3 }, version: { version: 3, origin: 'owner', createdAt: NOW }, versions: [{ version: 3, origin: 'owner', createdAt: NOW }, { version: 2, origin: 'model', createdAt: NOW }, { version: 1, origin: 'model', createdAt: NOW }] }) });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  const list = page.getByRole('region', { name: 'Versions' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list.getByRole('listitem').first()).toContainText('current');
  await expect(list.getByRole('listitem').nth(1)).toContainText('ready');
});
