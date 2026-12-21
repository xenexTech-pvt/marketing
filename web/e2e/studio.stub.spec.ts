import { expect, test, type Locator, type Page } from './signed';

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

const briefOf = () => ({
  item: { idea: 'Winter shawl post', cta: 'Visit the shop', day: WEEK, channel: 'instagram', format: 'text', pillar: 'product', funnel: 'unaware', intent: 'teach' },
  campaign: { id: 'c-1', name: 'Winter warmth', objective: 'consideration' },
  brief: { version: 2, status: 'approved', sections: [{ section: 'message', statements: [{ text: 'Hand-woven pashmina keeps Kathmandu warm.', factIds: ['f-1'] }] }] },
});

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
  planApproved: true, weekStart: WEEK, channel: 'instagram', channels: ['instagram'], limits: [{ channel: 'instagram', captionLimit: 2200, hashtagLimit: 30 }], brief: briefOf(), languages: ['en', 'ne'], missingLanguages: [],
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
    if (path === '/studio/drafts/d-1/rewrite') {
      return send({
        action: body.action, baseVersion: w.draft.version.version, channel: body.channel ?? null, language: body.language,
        proposal: { language: body.language, sentences: [sentence('Warm pashmina, NPR 4,500.', true, ['f-1'])], hashtags: ['pashmina'], cta: 'Visit the shop' },
        before: null, leftOut: [{ text: 'The softest in Nepal', reason: 'no approved fact' }],
        claims: [{ where: 'caption en', kind: 'price', text: '4500', sentence: 'Warm pashmina, NPR 4,500.', backed: true, factId: 'f-1' }],
        captionLimit: 2200, hashtagLimit: 30, cost: money('0.9'),
      });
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
    if (path === '/studio/drafts/d-1/pictures/estimate') return send({ estimate: money('4.65'), remaining: money('960'), count: 1 });
    if (path === '/studio/drafts/d-1/pictures' && m === 'POST') {
      w.runs = [run({ id: body.plan?'run-plan':'run-p', kind: body.plan?'picture_plan':'picture', targets: ['d-1'], estimate: money('4.65'), counts: { slide: body.slide, asked: 1, pictures: 0 } })];
      return send(w.runs[0], 201);
    }
    if (path === '/studio/drafts/d-1/pictures') return send({ pictures: w.pictures,plans:w.calls.includes('POST /studio/drafts/d-1/pictures')?[{slide:0,suggestions:[],shot:{subject:'Tea gardens',setting:'Nepal',composition:'Wide',mood:'Calm',camera:'50mm',palette:'Green',light:'Dawn',avoid:'Crowds'}}]:[] });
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

test('generates pictures for a slide: price first, then options, and the chosen one goes in the form', async ({ page }) => {
  const w = await stub(page, { draft: visualView() });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  await expect(page.getByText(/NPR 4\.65.* a picture/).first()).toBeVisible();
  await page.getByLabel('Picture brief, slide 1').fill('Morning mist over terraced tea gardens, calm, room at the bottom');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 2, written by you')).toBeVisible();
  expect(lastPatch(w).slides[0].picture).toBe('Morning mist over terraced tea gardens, calm, room at the bottom');
  await page.getByRole('button', { name: 'Plan shot for slide 1' }).click();
  const confirm = page.getByRole('region', { name: 'Confirm the cost' });
  await expect(confirm).toContainText('plan a shot');
  await confirm.getByRole('button',{name:'Confirm and start'}).click();
  await page.getByRole('button',{name:'Dismiss',exact:true}).first().click();
  await page.getByRole('textbox',{name:'Subject',exact:true}).fill('Tea in mist');
  await page.getByRole('button',{name:'Generate picture for slide 1'}).click();
  await expect(confirm).toContainText('Make one picture');
  await expect(confirm).toContainText('4.65');
  await confirm.getByRole('button',{name:'Confirm and start'}).click();
  await page.getByRole('button',{name:'Use this picture option 1 for slide 1'}).click();
  const body=w.bodies.filter(b=>b.m==='POST'&&b.path==='/studio/drafts/d-1/pictures').at(-1)!.body;
  expect(body.shot.subject).toBe('Tea in mist');
  expect(body).not.toHaveProperty('count');
  await expect(page.getByText('AI picture 1.png')).toBeVisible();
  await expect(page.getByText(/^Unsaved changes/)).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Version 3, written by you')).toBeVisible();
  expect(lastPatch(w).slides[0].photoAssetId).toBe('a-p-1');
});

const claim = (o: object = {}) => ({ where: 'caption en', kind: 'superlative', text: 'best', sentence: 'The best shawl in town.', backed: false, factId: null, ...o });


test('the editor shows the brief, marks claims inside the caption, keeps a channel variant, and a rewrite is a proposal the owner accepts', async ({ page }) => {
  const sentences = [sentence('Hand-woven in Patan.'), sentence('Priced at NPR 4,500.', true, ['f-1']), sentence('Certified organic.')];
  const base = view();
  const w = await stub(page, {
    draft: view({
      content: { ...base.content, copies: [{ ...base.content.copies[0], sentences }, base.content.copies[1]] },
      claims: [
        { where: 'caption en', kind: 'price', text: '4500', sentence: 'Priced at NPR 4,500.', backed: true, factId: 'f-1' },
        { where: 'caption en', kind: 'credential', text: 'organic', sentence: 'Certified organic.', backed: false, factId: null },
      ],
    }),
  });
  await page.goto(`/app/b/${B}/studio/drafts/d-1`);
  // The brief the draft came from.
  const brief = page.getByRole('region', { name: 'Brief for this piece' });
  await expect(brief).toContainText('Winter warmth');
  await expect(brief).toContainText('Hand-woven pashmina keeps Kathmandu warm.');
  // Claims are marked inside the caption: backed and unbacked.
  const marked = page.getByRole('group', { name: 'Claims marked in English caption' });
  await expect(marked.locator('mark').nth(0)).toContainText('4,500');
  await expect(marked.locator('mark').nth(1)).toContainText('organic');
  await expect(marked.locator('mark').nth(1)).toContainText('unverified claim, blocked');
  // A variant for Instagram, with its own box and limit.
  await page.getByRole('tab', { name: 'Instagram' }).click();
  await page.getByRole('button', { name: 'Write a Instagram variant in English' }).click();
  await page.getByLabel('Sentence 1 in English (Instagram variant)').fill('Hand-woven in Patan, for cold days.');
  await expect(page.getByText(/of 2200 characters on Instagram/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => w.bodies.find((b) => b.m === 'PATCH')?.body.variants?.[0]).toMatchObject({ channel: 'instagram', language: 'en', cta: 'Visit the shop' });
  // Shorter is a proposal: nothing is saved until it is accepted.
  await page.getByRole('tab', { name: 'Master' }).click();
  await page.getByRole('button', { name: /^Shorter/ }).first().click();
  const proposal = page.getByRole('region', { name: /Proposed version: Shorter, English/ });
  await expect(proposal).toContainText('Warm pashmina, NPR 4,500');
  await expect(proposal).toContainText('The softest in Nepal');
  await expect(proposal).toContainText('Every claim is backed by an approved fact.');
  expect(w.bodies.filter((b) => b.m === 'PATCH')).toHaveLength(1);
  await proposal.getByRole('button', { name: /^Accept as version/ }).click();
  await expect.poll(() => w.bodies.filter((b) => b.m === 'PATCH').length).toBe(2);
  expect(w.bodies.filter((b) => b.m === 'PATCH')[1]!.body.copies[0]).toMatchObject({ language: 'en', cta: 'Visit the shop' });
});
