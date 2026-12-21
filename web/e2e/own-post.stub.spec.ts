import { expect, test, type Page } from './signed';

// Your own post (photos or one video made outside Prachaar) against a stubbed API, from upload to a scheduled job.
// Bodies follow server/openapi.json; the stub applies the rules the server does (alt text, platform fit) so the screens can be judged.
const B = 'brand-1';
const NOW = '2026-12-21T06:00:00.000Z';
const TZ = 'Asia/Kathmandu';
const brand = { id: B, name: 'Himal Pashmina', slug: 'himal', website: null, country: 'NP', timezone: TZ, currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const IMG = 'https://img.test/photo.png';
const POSTER = 'https://img.test/poster.png';
const VIDEO = 'https://img.test/reel.mp4';
const PUT = 'https://storage.test/put';
const FB = { id: 'ch-fb', platform: 'facebook', mode: 'manual', connector: 'manual', accountName: 'Himal Page', accountUrl: null, status: 'connected', lastVerifiedAt: NOW, createdAt: NOW };
const IG = { ...FB, id: 'ch-ig', platform: 'instagram', accountName: '@himal' };

type A = Record<string, any>;
const rightsOk = { state: 'ok', blocked: false, reason: null, expiresAt: null, daysLeft: null };
const asset = (id: string, name: string, o: A = {}): A => {
  const video = o.kind === 'video';
  const filename = o.filename ?? `${id}.png`;
  const meta = video ? { filename, video: { seconds: o.seconds ?? 4, width: 320, height: 568, codec: 'h264', audioCodec: 'aac', poster: true } } : { filename, image: { width: o.width ?? 1080, height: o.height ?? 1350 } };
  return {
    id, sourceId: `s-${id}`, kind: 'photo', variant: null, name, folder: 'product', tags: [], proof: null, archivedAt: null, createdAt: NOW,
    rights: { owner: 'Himal', licence: 'Own work' }, rightsView: rightsOk, licensed: true,
    posterUrl: video ? POSTER : null, source: { id: `s-${id}`, kind: 'upload', uri: `upload:${id}`, meta, downloadUrl: video ? VIDEO : IMG }, ...o, ...{ filename: undefined, seconds: undefined, width: undefined, height: undefined },
  };
};
const photos = (n: number) => Array.from({ length: n }, (_, i) => asset(`p${i + 1}`, `Shawl ${i + 1}`));
const seed = (): A[] => [
  ...photos(3),
  asset('v1', 'Loom reel', { kind: 'video', filename: 'loom.mp4', seconds: 4 }),
  asset('v2', 'Weaving reel', { kind: 'video', filename: 'weave.mp4', seconds: 12 }),
  asset('wide', 'Wide banner', { width: 3000, height: 1000 }),
  asset('nolic', 'Unlicensed photo', { rights: {}, licensed: false, rightsView: { ...rightsOk, state: 'missing', blocked: true, reason: 'No licence is on file' } }),
];

type Own = { id: string; media: { assetId: string; alt?: string }[]; channels: string[]; copies: A[]; version: number; status: 'draft' | 'ready'; approved?: { channelId: string; scheduledAt: string } };
type World = {
  assets: A[]; drafts: Own[]; calls: string[]; bodies: Record<string, any[]>; uploads: number; failAssets: boolean; failOverview: boolean; failDraft: boolean; createError: string | null;
  holdAssets: Promise<void> | null; refuse: Record<string, string>; jobs: A[];
};

const byId = (w: World, id: string) => w.assets.find((a) => a.id === id);
const mediumOf = (a: A) => (a.kind === 'video' ? { kind: 'video', ...a.source.meta.video } : { kind: 'image', ...a.source.meta.image });

/** What the server's own-post checks say about a draft: alt text on each photo, a call to action, and each platform's fit. */
function findingsOf(w: World, d: Own) {
  const out: A[] = [];
  d.media.forEach((m, n) => {
    const a = byId(w, m.assetId)!;
    if (a.kind !== 'video' && !m.alt?.trim()) out.push({ check: 'missing_alt', blocking: true, where: `media ${n + 1}`, message: `Photo ${n + 1} has no alt text` });
  });
  for (const c of d.copies) if (!c.cta.trim()) out.push({ check: 'missing_cta', blocking: true, where: `cta ${c.language}`, message: 'No call to action' });
  for (const ch of d.channels) {
    if (ch !== 'instagram') continue;
    d.media.forEach((m) => {
      const x = mediumOf(byId(w, m.assetId)!);
      if (x.kind === 'image' && x.width / x.height > 1.92) out.push({ check: 'platform_fit', blocking: true, where: 'media instagram', message: `instagram: Photo is ${x.width}x${x.height}; Instagram's feed takes shapes from 4:5 (portrait) to 1.91:1 (wide)` });
    });
  }
  return out;
}
const rendersOf = (w: World, d: Own) => d.media.map((m, index) => {
  const a = byId(w, m.assetId)!;
  const x = mediumOf(a);
  return { ratio: x.width > x.height ? '16:9' : '4:5', width: x.width, height: x.height, overflow: false, index, type: x.kind, url: a.kind === 'video' ? VIDEO : IMG };
});
const contentOf = (d: Own) => ({
  copies: d.copies.map((c) => ({ language: c.language, sentences: c.caption ? [{ text: c.caption, claim: false, factIds: [] }] : [], hashtags: c.hashtags, cta: c.cta })),
  slides: [], scenes: [], template: 'headline', ratios: [], channel: d.channels[0], channels: d.channels,
  media: d.media.map((m) => ({ assetId: m.assetId, ...(m.alt ? { alt: m.alt } : {}) })),
});
function viewOf(w: World, d: Own) {
  const findings = findingsOf(w, d);
  const blocking = findings.filter((f) => f.blocking);
  return {
    draft: { id: d.id, planItemId: null, kind: 'own', status: d.status, currentVersion: d.version, readyVersion: d.status === 'ready' ? d.version : null, readyAt: d.status === 'ready' ? NOW : null, createdAt: NOW },
    version: { version: d.version, origin: 'owner', createdAt: NOW }, versions: [{ version: d.version, origin: 'owner', createdAt: NOW }],
    planItem: null, planApproved: false, weekStart: null, channel: d.channels[0], channels: d.channels, languages: ['en'], missingLanguages: [],
    content: contentOf(d), leftOut: [], facts: [], claims: [], captionLimit: 2200, findings, blockingCount: blocking.length, renders: rendersOf(w, d),
    canMarkReady: blocking.length === 0, cannotMarkReadyReason: blocking.length ? `${blocking.length} blocking: ${blocking[0].message}` : null, latestRun: null, assetIds: d.media.map((m) => m.assetId), factIds: [],
  };
}
const previewOf = (w: World, d: Own) => ({
  draftId: d.id, state: d.approved ? 'approved' : 'waiting', stateReason: null, paused: false,
  latest: d.approved ? { id: 'dec-1', draftId: d.id, version: d.version, decision: 'approved', payloadHash: `h-${d.version}`, risk: 'low', reason: null, reviewNote: null, decidedBy: 'Owner', decidedAt: NOW, ...d.approved, expiresAt: '2027-01-01T00:00:00.000Z', bulkId: null } : null,
  draft: {
    version: d.version, kind: 'own', status: 'ready', channel: d.channels[0], channels: d.channels, day: '2026-12-21', weekStart: '2026-12-20', pillar: null, campaignId: null,
    content: contentOf(d), leftOut: [], findings: [], blockingCount: 0, facts: [], missingFactIds: [], renders: rendersOf(w, d), risk: 'low', riskReasons: [], payloadHash: `h-${d.version}`,
    expiresIfApproved: '2027-01-01T00:00:00.000Z', noteRequired: false, canApprove: !d.approved, cannotApproveReason: null, canReject: !d.approved, cannotRejectReason: null, canRequestChanges: !d.approved, cannotRequestChangesReason: null,
  },
  history: [], voidedApproval: null,
});
const cardOf = (w: World, d: Own) => {
  const first = byId(w, d.media[0]!.assetId)!;
  return {
    id: d.id, kind: 'own', status: d.status, currentVersion: d.version, blockingCount: findingsOf(w, d).filter((f) => f.blocking).length, thumbnailUrl: first.kind === 'video' ? POSTER : IMG,
    channels: d.channels, excerpt: d.copies[0]?.caption ?? '', mediaCount: d.media.length, hasVideo: d.media.some((m) => byId(w, m.assetId)!.kind === 'video'), createdAt: NOW,
  };
};
const overview = (w: World) => ({
  weekStart: '2026-12-20', planApproved: true, items: [], own: w.drafts.map((d) => cardOf(w, d)), ready: { facts: true }, latestRun: null, monthCost: { npr: '0.00', usd: '0.0000' },
});

async function stub(page: Page, init: Partial<World> = {}) {
  const w: World = { assets: seed(), drafts: [], calls: [], bodies: {}, uploads: 0, failAssets: false, failOverview: false, failDraft: false, createError: null, holdAssets: null, refuse: {}, jobs: [], ...init };
  await page.route('https://img.test/**', (r) => (r.request().url().endsWith('.mp4') ? r.fulfill({ status: 200, contentType: 'video/mp4', body: Buffer.alloc(0) }) : r.fulfill({ status: 200, contentType: 'image/png', body: PNG })));
  await page.route(`${PUT}**`, (r) => r.fulfill({ status: 200, body: '' }));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(`/api/brands/${B}`, '') || '/';
    const m = req.method();
    const body = req.postDataJSON?.() ?? null;
    const key = `${m} ${path}`;
    w.calls.push(key);
    (w.bodies[key] ??= []).push(body);
    const send = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const fail = (status: number, message: string) => send({ error: { code: status === 400 ? 'bad_request' : 'internal', message } }, status);
    let x: RegExpMatchArray | null;
    if (path === '/api/brands') return send([brand]);
    if (path === '/') return send(brand);
    if (path === '/publish/channels') return send([FB, IG]);
    if (path === '/knowledge/library') {
      const items = w.assets.filter((a) => !a.archivedAt);
      return send({ items, counts: { total: items.length, archived: 0, byState: { ok: items.filter((a) => !a.rightsView.blocked).length, missing: items.filter((a) => a.rightsView.blocked).length }, byFolder: { product: items.length } } });
    }
    if (path === '/knowledge/assets' && m === 'GET') {
      if (w.holdAssets) await w.holdAssets;
      return w.failAssets ? fail(500, 'The library broke.') : send(w.assets.filter((a) => !a.archivedAt));
    }
    if (path === '/sources/uploads') {
      w.uploads += 1;
      return send({ source: { id: `up-${w.uploads}`, brandId: B, kind: 'upload', meta: { filename: body.filename } }, uploadUrl: PUT }, 201);
    }
    if ((x = path.match(/^\/sources\/(up-\d+)\/complete$/))) {
      const name = w.bodies['POST /sources/uploads']![Number(x[1].slice(3)) - 1].filename as string;
      if (w.refuse[name]) return fail(400, w.refuse[name]);
      const video = /\.(mp4|mov)$/i.test(name);
      return send({ id: x[1], brandId: B, kind: 'upload', uri: `upload:${x[1]}`, mime: video ? 'video/mp4' : 'image/png', checksum: 'c', capturedAt: NOW, trust: 'owner', meta: { filename: name }, hasText: false, downloadUrl: video ? VIDEO : IMG });
    }
    if (path === '/knowledge/assets' && m === 'POST') {
      const name = w.bodies['POST /sources/uploads']!.at(-1).filename as string;
      const a = asset(`a-new-${w.assets.length}`, body.name ?? 'New', { kind: body.kind, filename: name, seconds: 4, rights: body.rights ?? {} });
      w.assets.push(a);
      return send(a, 201);
    }
    if (path === '/studio/overview') return w.failOverview ? fail(500, 'The overview broke.') : send(overview(w));
    if (path === '/studio/templates') return send({ templates: [], ratios: [], pictures: { available: false, perPicture: { npr: '0.00', usd: '0.0000' } } });
    if (path === '/studio/drafts/own' && m === 'POST') {
      if (w.createError) return fail(400, w.createError);
      const d: Own = { id: `own-${w.drafts.length + 1}`, media: body.media, channels: body.channels, copies: body.copies, version: 1, status: 'draft' };
      w.drafts.push(d);
      return send(viewOf(w, d), 201);
    }
    if ((x = path.match(/^\/studio\/drafts\/([\w-]+)$/))) {
      if (w.failDraft) return fail(500, 'The draft broke.');
      const d = w.drafts.find((s) => s.id === x![1])!;
      if (m === 'PATCH') {
        if (body.media) d.media = body.media;
        if (body.channels) d.channels = body.channels;
        if (body.copies) d.copies = body.copies.map((c: any) => ({ language: c.language, caption: c.sentences.map((s: any) => s.text).join(' '), hashtags: c.hashtags, cta: c.cta }));
        d.version += 1;
        d.status = 'draft';
      }
      return send(viewOf(w, d));
    }
    if ((x = path.match(/^\/studio\/drafts\/([\w-]+)\/ready$/))) {
      const d = w.drafts.find((s) => s.id === x![1])!;
      d.status = 'ready';
      return send(viewOf(w, d));
    }
    if ((x = path.match(/^\/approve\/queue\/([\w-]+)$/))) return send(previewOf(w, w.drafts.find((s) => s.id === x![1])!));
    if ((x = path.match(/^\/approve\/queue\/([\w-]+)\/approve$/))) {
      const d = w.drafts.find((s) => s.id === x![1])!;
      d.approved = { channelId: body.channelId, scheduledAt: body.scheduledAt };
      return send(previewOf(w, d));
    }
    if (path === '/plan/settings') return send({ weekStarts: 0 });
    if (path === '/publish/schedulable') {
      const drafts = w.drafts.filter((d) => d.approved).map((d) => ({
        draftId: d.id, version: d.version, kind: 'own', day: '2026-12-21', plannedChannel: d.channels[0], excerpt: d.copies[0]?.caption ?? '', thumbnailUrl: null, approvalExpiresAt: '2027-01-01T00:00:00.000Z',
        approvedFor: { channelId: d.approved!.channelId, scheduledAt: new Date(d.approved!.scheduledAt).toISOString() },
        channels: [FB, IG].map((c) => ({ channelId: c.id, platform: c.platform, accountName: c.accountName, status: 'connected', fits: true, reason: null })),
      }));
      return send({ timezone: TZ, settings: { windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false }, drafts });
    }
    if (path === '/publish/jobs' && m === 'POST') return send({ id: 'job-1', state: 'scheduled', ...body }, 201);
    return send({ error: { code: 'not_found', message: `Stub has no ${m} ${path}` } }, 404);
  });
  return w;
}

const studio = (page: Page, q = '') => page.goto(`/app/b/${B}/studio${q}`);
const bodyOf = (w: World, key: string) => w.bodies[key]!.at(-1);
const composer = (page: Page) => page.getByRole('form', { name: 'New post from your own media' });
const mp4 = (name: string) => ({ name, mimeType: 'video/mp4', buffer: Buffer.from('not a real video, the stub does not read it') });

async function fillCopy(page: Page, caption = 'Hand-woven in Patan.', cta = 'Visit the shop') {
  const f = composer(page);
  await f.getByLabel('Caption in English').fill(caption);
  await f.getByLabel('Hashtags in English').fill('#pashmina, nepal');
  await f.getByLabel('Call to action in English').fill(cta);
}

test.describe('video upload in Assets', () => {
  test('a video uploads with its rights and shows its poster, length and a player', async ({ page }) => {
    const w = await stub(page);
    await page.goto(`/app/b/${B}/assets`);
    await page.getByRole('button', { name: 'Upload asset' }).click();
    const form = page.getByRole('form', { name: 'Upload an asset' });
    await expect(form.getByText('Videos: H.264 MP4 or MOV, up to 300 MB.')).toBeVisible();
    await form.getByLabel('Image or video file').setInputFiles(mp4('spring-reel.mp4'));
    await expect(form.getByLabel('Name')).toHaveValue('spring-reel');
    await expect(form.getByLabel('What it is')).toHaveValue('video');
    await form.getByLabel('Licence', { exact: true }).fill('Own work');
    await form.getByRole('button', { name: 'Upload asset' }).click();
    const detail = page.getByRole('complementary', { name: 'spring-reel details' });
    await expect(detail).toBeVisible();
    await expect(detail.getByLabel('spring-reel, video')).toHaveAttribute('poster', POSTER);
    await expect(detail).toContainText('0:04');
    expect(bodyOf(w, 'POST /knowledge/assets')).toMatchObject({ kind: 'video', name: 'spring-reel', rights: { licence: 'Own work' } });
    const card = page.getByRole('button', { name: /^spring-reel/ });
    await expect(card).toContainText('Video · 0:04');
    await expect(card.getByRole('img')).toHaveCount(0); // the poster is decoration: the card's name says what it is
    await expect(card.locator('img')).toHaveAttribute('src', POSTER);
  });

  test('a video Meta cannot take is refused with the reason, a file over the limit is refused before it is sent', async ({ page }) => {
    const w = await stub(page, { refuse: {
      'old.mp4': 'The video is mpeg4; Facebook and Instagram take H.264. Export it again as H.264 (AAC audio or none)',
      'long.mp4': 'The video is longer than 15 minutes; Instagram takes at most 15',
    } });
    await page.goto(`/app/b/${B}/assets`);
    await page.getByRole('button', { name: 'Upload asset' }).click();
    const form = page.getByRole('form', { name: 'Upload an asset' });
    const file = form.getByLabel('Image or video file');
    await file.setInputFiles(mp4('old.mp4'));
    await form.getByRole('button', { name: 'Upload asset' }).click();
    await expect(form.getByRole('alert')).toContainText('The video is mpeg4; Facebook and Instagram take H.264');
    await file.setInputFiles(mp4('long.mp4'));
    await form.getByRole('button', { name: 'Upload asset' }).click();
    await expect(form.getByRole('alert')).toContainText('longer than 15 minutes');
    expect(w.calls).not.toContain('POST /knowledge/assets');
    await file.setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(26 * 1024 * 1024) });
    await expect(form.getByRole('alert').filter({ hasText: 'larger than 25 MB' })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Upload asset' })).toBeDisabled();
    expect(w.bodies['POST /sources/uploads']!.map((b) => b.filename)).toEqual(['old.mp4', 'long.mp4']); // the oversized file was never sent
  });

  test('the library shows a video with its poster and length', async ({ page }) => {
    await stub(page);
    await page.goto(`/app/b/${B}/assets`);
    const card = page.getByRole('button', { name: /^Loom reel/ });
    await expect(card).toContainText('Video · 0:04');
    await expect(card.locator('img')).toHaveAttribute('src', POSTER);
    await expect(page.getByRole('button', { name: /^Weaving reel/ })).toContainText('Video · 0:12');
  });
});

test.describe('making an own post', () => {
  test('from Assets: select files, "Make a post" opens Studio with them chosen, and saving opens the editor', async ({ page }) => {
    const w = await stub(page);
    await page.goto(`/app/b/${B}/assets`);
    await expect(page.getByLabel('Select Unlicensed photo')).toHaveCount(0); // a file with no licence cannot be chosen
    await expect(page.getByRole('link', { name: /Make a post/ })).toHaveCount(0);
    await page.getByLabel('Select Shawl 2').check();
    await page.getByLabel('Select Shawl 1').check();
    await page.getByRole('link', { name: 'Make a post (2)' }).click();
    await expect(page).toHaveURL(new RegExp(`/studio\\?media=p2,p1$`));
    const f = composer(page);
    const chosen = f.getByRole('region', { name: 'Chosen files' });
    await expect(chosen.getByRole('listitem')).toHaveCount(2);
    await expect(chosen.getByRole('listitem').nth(0)).toContainText('Shawl 2');
    await expect(chosen.getByRole('listitem').nth(1)).toContainText('Shawl 1');
    await chosen.getByLabel('Alt text for Shawl 2').fill('A grey shawl on a loom');
    await chosen.getByLabel('Alt text for Shawl 1').fill('A red shawl, folded');
    await f.getByLabel('Facebook').check();
    await f.getByLabel('Instagram').check();
    await fillCopy(page);
    await f.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your own post' })).toBeVisible();
    expect(bodyOf(w, 'POST /studio/drafts/own')).toEqual({
      media: [{ assetId: 'p2', alt: 'A grey shawl on a loom' }, { assetId: 'p1', alt: 'A red shawl, folded' }],
      channels: ['facebook', 'instagram'],
      copies: [{ language: 'en', factIds: [], caption: 'Hand-woven in Patan.', hashtags: ['pashmina', 'nepal'], cta: 'Visit the shop' }],
    });
    await expect(page.getByText('Facebook, Instagram', { exact: true })).toBeVisible();
    await expect(page.getByText('This plan item is no longer approved')).toHaveCount(0);
  });

  test('from Studio: "New post" opens an empty composer; files are added, reordered and removed, and the video shows its length', async ({ page }) => {
    const w = await stub(page);
    await studio(page);
    await expect(page.getByRole('heading', { name: /Your own posts/ })).toHaveCount(0);
    await page.getByRole('link', { name: 'New post' }).click();
    const f = composer(page);
    await expect(f.getByText('Nothing chosen yet.')).toBeVisible();
    await expect(f.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    const lib = f.getByRole('region', { name: 'Library' });
    await expect(lib).toContainText('Video · 0:04');
    await expect(lib.getByRole('listitem').filter({ hasText: 'Unlicensed photo' })).toContainText('Unavailable: No licence is on file'); // said, and not addable
    await expect(lib.getByRole('button', { name: 'Add Unlicensed photo' })).toBeDisabled();
    await lib.getByRole('button', { name: 'Add Shawl 1' }).click();
    await lib.getByRole('button', { name: 'Add Shawl 3' }).click();
    await lib.getByRole('button', { name: 'Add Wide banner' }).click();
    const chosen = f.getByRole('region', { name: 'Chosen files' });
    await chosen.getByRole('button', { name: 'Move Wide banner up' }).click();
    await expect(chosen.getByRole('listitem').nth(1)).toContainText('Wide banner');
    await chosen.getByRole('button', { name: 'Move Shawl 1 down' }).click();
    await chosen.getByRole('button', { name: 'Remove Shawl 3' }).click();
    await expect(chosen.getByRole('listitem')).toHaveCount(2);
    for (const n of ['Shawl 1', 'Wide banner']) await chosen.getByLabel(`Alt text for ${n}`).fill(`${n} alt`);
    await f.getByLabel('Facebook').check();
    await fillCopy(page);
    await f.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your own post' })).toBeVisible();
    expect(bodyOf(w, 'POST /studio/drafts/own').media).toEqual([{ assetId: 'wide', alt: 'Wide banner alt' }, { assetId: 'p1', alt: 'Shawl 1 alt' }]);
  });

  test('one video is posted without alt text, and the post appears in "Your own posts" with its poster', async ({ page }) => {
    const w = await stub(page);
    await studio(page, '?media=v1');
    const f = composer(page);
    await expect(f.getByLabel(/^Alt text for/)).toHaveCount(0);
    await f.getByLabel('Facebook').check();
    await fillCopy(page, 'Watch it woven.');
    await f.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your own post' })).toBeVisible();
    expect(bodyOf(w, 'POST /studio/drafts/own').media).toEqual([{ assetId: 'v1' }]);
    await page.getByRole('link', { name: 'Back to Studio' }).click();
    const row = page.getByRole('region', { name: /Your own posts/ }).getByRole('link');
    await expect(row).toContainText('Watch it woven.');
    await expect(row).toContainText('Facebook · Video');
    await expect(row.locator('img')).toHaveAttribute('src', POSTER);
  });

  test('a refusal from the server is shown and the form keeps what was typed', async ({ page }) => {
    await stub(page, { createError: 'Media 1 cannot be used: no licence is recorded, consent is missing, the licence has expired or it was archived' });
    await studio(page, '?media=p1');
    const f = composer(page);
    await f.getByLabel('Alt text for Shawl 1').fill('alt');
    await f.getByLabel('Facebook').check();
    await fillCopy(page);
    await f.getByRole('button', { name: 'Save draft' }).click();
    await expect(f.getByRole('alert')).toContainText('Media 1 cannot be used');
    await expect(f.getByLabel('Caption in English')).toHaveValue('Hand-woven in Patan.');
  });
});

test.describe('validation in the composer', () => {
  test('Instagram needs media, and no channel at all is refused', async ({ page }) => {
    await stub(page);
    await studio(page, '?media=');
    const f = composer(page);
    await f.getByLabel('Instagram').check();
    await expect(f.getByRole('alert', { name: 'Problems with this post' })).toContainText('Instagram needs a photo or a video and this post has none');
    await f.getByLabel('Instagram').uncheck();
    await expect(f.getByRole('alert', { name: 'Problems with this post' })).toContainText('Choose at least one channel');
    await expect(f.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  });

  test('eleven photos are refused and ten are allowed', async ({ page }) => {
    const w = await stub(page, { assets: photos(11) });
    await studio(page, `?media=${photos(11).map((p) => p.id).join(',')}`);
    const f = composer(page);
    await f.getByLabel('Facebook').check();
    await expect(f.getByRole('alert', { name: 'Problems with this post' })).toContainText('11 photos; a post takes at most 10');
    await expect(f.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await f.getByRole('region', { name: 'Chosen files' }).getByRole('button', { name: 'Remove Shawl 11' }).click();
    await expect(f.getByRole('alert', { name: 'Problems with this post' })).toHaveCount(0);
    await expect(f.getByRole('button', { name: 'Save draft' })).toBeEnabled();
    expect(w.calls).not.toContain('POST /studio/drafts/own');
  });

  test('two videos, or a video with a photo, are refused', async ({ page }) => {
    await stub(page);
    await studio(page, '?media=v1,v2');
    const f = composer(page);
    await f.getByLabel('Facebook').check();
    const issues = f.getByRole('alert', { name: 'Problems with this post' });
    await expect(issues).toContainText('A post takes one video on its own, or photos, not both. This one has two videos.');
    await expect(f.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await f.getByRole('region', { name: 'Chosen files' }).getByRole('button', { name: 'Remove Weaving reel' }).click();
    await expect(issues).toHaveCount(0);
    await f.getByRole('region', { name: 'Library' }).getByRole('button', { name: 'Add Shawl 1' }).click();
    await expect(issues).toContainText('A post takes one video on its own, or photos, not both.');
  });
});

const draftWith = (o: Partial<Own> = {}): Own => ({
  id: 'own-1', media: [{ assetId: 'p1' }, { assetId: 'p2' }], channels: ['facebook', 'instagram'], version: 1, status: 'draft',
  copies: [{ language: 'en', caption: 'Hand-woven in Patan.', hashtags: ['pashmina'], cta: 'Visit the shop' }], ...o,
});

test.describe('the own-post editor and its checks', () => {
  test('a photo with no alt text blocks Ready until it has some; saving makes a new version with the order and channels as set', async ({ page }) => {
    const w = await stub(page, { drafts: [draftWith()] });
    await page.goto(`/app/b/${B}/studio/drafts/own-1`);
    await expect(page.getByRole('heading', { level: 1, name: 'Your own post' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '2 things block Ready' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Rendered previews' }).getByRole('img')).toHaveCount(2);
    await expect(page.getByLabel('Summary')).toContainText('Alt text missing on 2');
    const mark = page.getByRole('button', { name: 'Mark ready' });
    await expect(mark).toBeDisabled();
    const form = page.getByRole('form', { name: 'Edit the draft' });
    await form.getByLabel('Alt text for Shawl 1').fill('A grey shawl');
    await form.getByLabel('Alt text for Shawl 2').fill('A red shawl');
    await form.getByRole('button', { name: 'Move Shawl 2 up' }).click();
    await form.getByLabel('Instagram').uncheck();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Version 2, written by you')).toBeVisible();
    expect(bodyOf(w, 'PATCH /studio/drafts/own-1')).toMatchObject({
      media: [{ assetId: 'p2', alt: 'A red shawl' }, { assetId: 'p1', alt: 'A grey shawl' }], channels: ['facebook'], baseVersion: 1,
    });
    await expect(page.getByRole('heading', { name: 'All checks pass' })).toBeVisible();
    await expect(page.getByLabel('Summary')).toContainText('Alt text present');
    await expect(mark).toBeEnabled();
    await mark.click();
    await expect(page.getByRole('button', { name: 'Marked ready' })).toBeDisabled();
  });

  test('a photo Instagram cannot take is a blocking fit warning, which goes when Instagram is left out; a video needs no alt text', async ({ page }) => {
    await stub(page, { drafts: [draftWith({ media: [{ assetId: 'wide', alt: 'A wide banner' }] }), draftWith({ id: 'own-2', media: [{ assetId: 'v1' }] })] });
    await page.goto(`/app/b/${B}/studio/drafts/own-1`);
    const findings = page.getByRole('region', { name: /blocks? Ready/ });
    await expect(findings).toContainText('Platform fit');
    await expect(findings).toContainText("Instagram's feed takes shapes from 4:5 (portrait) to 1.91:1 (wide)");
    await page.getByRole('form', { name: 'Edit the draft' }).getByLabel('Instagram').uncheck();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { name: 'All checks pass' })).toBeVisible();
    await page.goto(`/app/b/${B}/studio/drafts/own-2`);
    await expect(page.getByRole('heading', { name: 'All checks pass' })).toBeVisible();
    await expect(page.getByLabel('Video, 4:5')).toBeVisible();
    await expect(page.getByRole('form', { name: 'Edit the draft' }).getByLabel(/^Alt text for/)).toHaveCount(0);
  });

  test('the editor offers the same validation: two videos and no channel are said at once', async ({ page }) => {
    await stub(page, { drafts: [draftWith({ media: [{ assetId: 'v1' }] })] });
    await page.goto(`/app/b/${B}/studio/drafts/own-1`);
    const form = page.getByRole('form', { name: 'Edit the draft' });
    await form.getByRole('region', { name: 'Library' }).getByRole('button', { name: 'Add Weaving reel' }).click();
    await expect(form.getByRole('alert', { name: 'Problems with this post' })).toContainText('This one has two videos');
    await form.getByLabel('Facebook').uncheck();
    await form.getByLabel('Instagram').uncheck();
    await expect(form.getByRole('alert', { name: 'Problems with this post' })).toContainText('Choose at least one channel');
  });
});

test.describe('approving and posting', () => {
  const ready = (o: Partial<Own> = {}) => draftWith({ status: 'ready', media: [{ assetId: 'p2', alt: 'A red shawl' }, { assetId: 'p1', alt: 'A grey shawl' }], ...o });

  test('Approve shows the photos as uploaded, in order, with their alt text; "Post now" sets a time five minutes out and the approval is bound to the account and time; Publish schedules exactly that', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-21T06:00:00.000Z'));
    const w = await stub(page, { drafts: [ready()] });
    await page.goto(`/app/b/${B}/approve/own-1`);
    await expect(page.getByRole('heading', { level: 1, name: 'Approve version 1' })).toBeVisible();
    await expect(page.getByText('Your own post, for Facebook, Instagram.')).toBeVisible();
    const media = page.getByRole('region', { name: 'Photos or video, as uploaded' });
    await expect(media.getByRole('img').nth(0)).toHaveAttribute('alt', 'A red shawl');
    await expect(media.getByRole('img').nth(1)).toHaveAttribute('alt', 'A grey shawl');
    await expect(media).not.toContainText('Size ');
    await page.getByLabel('Account').selectOption({ label: 'Instagram · @himal' });
    await page.getByRole('button', { name: 'Post now', exact: true }).click();
    await expect(page.getByLabel('Day')).toHaveValue('2026-12-21');
    await expect(page.getByLabel(/^Time/)).toHaveValue('11:50'); // 06:05 UTC in Kathmandu
    await page.getByRole('button', { name: 'Approve and schedule' }).click();
    await expect(page.getByRole('heading', { name: 'You approved this version' })).toBeVisible();
    expect(bodyOf(w, 'POST /approve/queue/own-1/approve')).toEqual({ payloadHash: 'h-1', channelId: 'ch-ig', scheduledAt: '2026-12-21T11:50:00+05:45' });

    await page.goto(`/app/b/${B}/publish/calendar`);
    const card = page.getByRole('listitem').filter({ hasText: 'Hand-woven in Patan' }).last();
    await expect(card).toContainText('Your own post, approved for the account and time below');
    await expect(card.getByLabel(/Instagram · @himal/)).toBeChecked();
    await expect(card.getByLabel(/Facebook · Himal Page/)).not.toBeChecked();
    await expect(card.getByLabel('Day')).toHaveValue('2026-12-21');
    await expect(card.getByLabel('Time')).toHaveValue('11:50');
    await card.getByRole('button', { name: /^Schedule to/ }).click();
    await expect(card.getByRole('status')).toContainText('Instagram · @himal: scheduled');
    expect(bodyOf(w, 'POST /publish/jobs')).toEqual({ draftId: 'own-1', channelId: 'ch-ig', scheduledAt: '2026-12-21T11:50:00+05:45' });
  });

  test('a video is shown as a video, and an own post with no connected account for its channels says so', async ({ page }) => {
    await stub(page, { drafts: [ready({ media: [{ assetId: 'v1' }], channels: ['facebook'] })] });
    await page.goto(`/app/b/${B}/approve/own-1`);
    await expect(page.getByRole('region', { name: 'Photos or video, as uploaded' }).getByLabel('Video')).toBeVisible();
    await expect(page.getByLabel('Account')).toContainText('Facebook · Himal Page');
    await expect(page.getByLabel('Account').locator('option')).toHaveCount(1);
  });
});

test.describe('loading, empty and error states', () => {
  test('the composer shows the library loading, then its files', async ({ page }) => {
    let release!: () => void;
    await stub(page, { holdAssets: new Promise<void>((r) => { release = r; }) });
    await studio(page, '?media=');
    await expect(composer(page).getByText('Loading the asset library')).toBeVisible();
    release();
    await expect(composer(page).getByRole('region', { name: 'Library' })).toContainText('Shawl 1');
  });

  test('an empty library points to Assets', async ({ page }) => {
    await stub(page, { assets: [] });
    await studio(page, '?media=');
    const lib = composer(page).getByRole('region', { name: 'Library' });
    await expect(lib).toContainText('There are no photos or videos yet.');
    await expect(lib.getByRole('link', { name: 'Upload them in Assets' })).toHaveAttribute('href', `/app/b/${B}/assets`);
  });

  test('a library that fails to load can be retried', async ({ page }) => {
    const w = await stub(page, { failAssets: true });
    await studio(page, '?media=');
    await expect(composer(page).getByText('The asset library could not be loaded')).toBeVisible();
    await expect(composer(page)).toContainText('The library broke.');
    w.failAssets = false;
    await composer(page).getByRole('button', { name: 'Try again' }).click();
    await expect(composer(page).getByRole('region', { name: 'Library' })).toContainText('Shawl 1');
  });

  test('a Studio that fails to load, and a draft that fails to load, say so', async ({ page }) => {
    const w = await stub(page, { failOverview: true, drafts: [draftWith()], failDraft: true });
    await studio(page);
    await expect(page.getByText('The studio week could not be loaded')).toBeVisible();
    w.failOverview = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: /Your own posts \(1\)/ })).toBeVisible();
    await page.goto(`/app/b/${B}/studio/drafts/own-1`);
    await expect(page.getByText('The draft could not be loaded')).toBeVisible();
    await expect(page.getByText('The draft broke.')).toBeVisible();
  });
});
