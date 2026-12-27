import { expect, roleOn, signInAs, test, type Page } from './signed';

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

type Own = { id: string; media: { assetId: string; alt?: string }[]; channels: string[]; copies: A[]; version: number; status: 'draft' | 'ready'; approved?: { channelIds: string[]; scheduledAt: string } };
type World = {
  assets: A[]; drafts: Own[]; calls: string[]; bodies: Record<string, any[]>; uploads: number; failAssets: boolean; failOverview: boolean; failDraft: boolean; createError: string | null;
  holdAssets: Promise<void> | null; refuse: Record<string, string>; jobs: A[]; selfApprove: boolean; approversPost?: boolean; accounts?: A[]; postError: string | null;
};

const byId = (w: World, id: string) => w.assets.find((a) => a.id === id);
const mediumOf = (a: A) => (a.kind === 'video' ? { kind: 'video', ...a.source.meta.video } : { kind: 'image', ...a.source.meta.image });

/** What the server's own-post checks say about a draft: alt text on each photo (it does not block) and each platform's fit. */
function findingsOf(w: World, d: Own) {
  const out: A[] = [];
  d.media.forEach((m, n) => {
    const a = byId(w, m.assetId)!;
    if (a.kind !== 'video' && !m.alt?.trim()) out.push({ check: 'missing_alt', blocking: false, where: `media ${n + 1}`, message: `Photo ${n + 1} has no alt text` });
  });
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
const contentOf = (d: Own) => ({ ...((d as A).extra ?? {}),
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
    content: contentOf(d), leftOut: [], facts: [], claims: [], captionLimit: 2200, limits: d.channels.map((channel) => ({ channel, captionLimit: 2200, hashtagLimit: null })), brief: null, findings, blockingCount: blocking.length, renders: rendersOf(w, d),
    canMarkReady: blocking.length === 0, cannotMarkReadyReason: blocking.length ? `${blocking.length} blocking: ${blocking[0].message}` : null, latestRun: null, assetIds: d.media.map((m) => m.assetId), factIds: [],
  };
}
const previewOf = (w: World, d: Own) => ({
  draftId: d.id, state: d.approved ? 'approved' : 'waiting', stateReason: null, paused: false,
  latest: d.approved ? { id: 'dec-1', draftId: d.id, version: d.version, decision: 'approved', payloadHash: `h-${d.version}`, risk: 'low', reason: null, reviewNote: null, decidedBy: 'Owner', decidedAt: NOW, channelId: d.approved.channelIds[0], alsoChannelIds: d.approved.channelIds.slice(1), scheduledAt: d.approved.scheduledAt, expiresAt: '2027-01-01T00:00:00.000Z', bulkId: null } : null,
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

const SETTINGS = { windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false };
const jobOf = (channelId: string, d: Own, at: string, state: string) => {
  const c = channelId === FB.id ? FB : IG;
  return {
    id: `job-${channelId}`, draftId: d.id, draftVersion: d.version, payloadHash: 'h', channelId, channel: { id: c.id, platform: c.platform, accountName: c.accountName, mode: c.mode, status: c.status }, kind: 'own', excerpt: d.copies[0]!.caption,
    scheduledAt: at, dueAt: at, state, attempts: 0, error: null, retryable: false, externalId: null, externalUrl: null, publishedAt: null, manual: false, createdAt: NOW,
    actions: { cancel: true, reschedule: true, retry: false, confirmManual: false, resolveUnknown: false },
  };
};

async function stub(page: Page, init: Partial<World> = {}) {
  const w: World = { assets: seed(), drafts: [], calls: [], bodies: {}, uploads: 0, failAssets: false, failOverview: false, failDraft: false, createError: null, holdAssets: null, refuse: {}, jobs: [], selfApprove: true, postError: null, ...init };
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
    if (path === '/publish/channels') return send(w.accounts ?? [FB, IG]);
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
    if (path === '/approve/settings') {
      if (m === 'PUT') w.selfApprove = body.ownerSelfApprove;
      return send({ ownerSelfApprove: w.selfApprove, approverSelfApprove: w.approversPost ?? false, maxAgeDays: 14, approvers: ['Sita'], paused: false, pausedReason: null, pausedAt: null });
    }
    if (path === '/publish/settings') return send(SETTINGS);
    if (path === '/publish/post') {
      if (w.postError) return fail(400, w.postError);
      const d = w.drafts.find((s) => s.id === body.draftId)!;
      const at = body.scheduledAt ? new Date(body.scheduledAt).toISOString() : NOW;
      d.approved = { channelIds: body.channelIds, scheduledAt: at };
      w.jobs = body.channelIds.map((c: string) => jobOf(c, d, at, 'scheduled'));
      return send({ timezone: TZ, scheduledAt: at, jobs: w.jobs }, 201);
    }
    if ((x = path.match(/^\/publish\/jobs\/(job-[\w-]+)$/))) return send({ timezone: TZ, job: { ...w.jobs.find((j) => j.id === x![1])!, state: 'published', externalUrl: 'https://facebook.com/p/1' }, history: [], package: { available: false, reason: null, ratio: null, captions: [], media: [] } });
    if (path === '/plan/settings') return send({ weekStarts: 0 });
    if (path === '/publish/schedulable') {
      const drafts = w.drafts.filter((d) => d.approved).map((d) => ({
        draftId: d.id, version: d.version, kind: 'own', day: '2026-12-21', plannedChannel: d.channels[0], excerpt: d.copies[0]?.caption ?? '', thumbnailUrl: null, approvalExpiresAt: '2027-01-01T00:00:00.000Z',
        approvedFor: { channelId: d.approved!.channelIds[0], channelIds: d.approved!.channelIds, scheduledAt: d.approved!.scheduledAt },
        channels: [FB, IG].map((c) => ({ channelId: c.id, platform: c.platform, accountName: c.accountName, status: 'connected', fits: true, reason: null })),
      }));
      return send({ timezone: TZ, settings: SETTINGS, drafts });
    }
    if (path === '/publish/jobs' && m === 'POST') return send({ id: 'job-1', state: 'scheduled', ...body }, 201);
    return send({ error: { code: 'not_found', message: `Stub has no ${m} ${path}` } }, 404);
  });
  return w;
}

const studio = (page: Page, q = '') => page.goto(`/app/b/${B}/studio${q}`);
const bodyOf = (w: World, key: string) => w.bodies[key]!.at(-1);
const newPost = (page: Page, q = '') => page.goto(`/app/b/${B}/publish/new${q}`);
const composer = (page: Page) => page.getByRole('form', { name: 'New post' });
const mp4 = (name: string) => ({ name, mimeType: 'video/mp4', buffer: Buffer.from('not a real video, the stub does not read it') });

/** More options holds what most posts do not need: call to action, hashtags, alt text and Save draft. */
async function openOptions(page: Page) {
  const d = composer(page).locator('details', { has: page.getByText('More options') });
  if (!(await d.evaluate((e: HTMLDetailsElement) => e.open))) await d.locator('summary').click();
}
const openLibrary = (page: Page) => composer(page).getByText('Choose from your library').click();

async function fillCopy(page: Page, caption = 'Hand-woven in Patan.', cta = 'Visit the shop') {
  const f = composer(page);
  await f.getByLabel('Caption').fill(caption);
  await openOptions(page);
  await f.getByLabel('Hashtags (optional)').fill('#pashmina, nepal');
  await f.getByLabel('Call to action (optional)').fill(cta);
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
});

test.describe('making an own post', () => {
  test('from Assets: select files, "Make a post" opens the composer with them chosen, and saving opens the editor', async ({ page }) => {
    const w = await stub(page);
    await page.goto(`/app/b/${B}/assets`);
    await expect(page.getByLabel('Select Unlicensed photo')).toHaveCount(0); // a file with no licence cannot be chosen
    await expect(page.getByRole('link', { name: /Make a post/ })).toHaveCount(0);
    await page.getByLabel('Select Shawl 2').check();
    await page.getByLabel('Select Shawl 1').check();
    await page.getByRole('link', { name: 'Make a post (2)' }).click();
    await expect(page).toHaveURL(new RegExp(`/publish/new\\?media=p2,p1$`));
    const f = composer(page);
    const chosen = f.getByRole('region', { name: 'Chosen files' });
    await expect(chosen.getByRole('listitem')).toHaveCount(2);
    await expect(chosen.getByRole('listitem').nth(0)).toContainText('Shawl 2');
    await expect(chosen.getByRole('listitem').nth(1)).toContainText('Shawl 1');
    await openOptions(page);
    await f.getByLabel('Alt text for Shawl 2').fill('A grey shawl on a loom');
    await f.getByLabel('Alt text for Shawl 1').fill('A red shawl, folded');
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
    await expect(f.getByText('Add a photo or video')).toBeVisible();
    await openOptions(page);
    await expect(f.getByRole('button', { name: 'Save draft' })).toBeDisabled(); // nothing to save yet
    await openLibrary(page);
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
    for (const n of ['Shawl 1', 'Wide banner']) await f.getByLabel(`Alt text for ${n}`).fill(`${n} alt`);
    await f.getByLabel(/Instagram · @himal/).uncheck();
    await fillCopy(page);
    await f.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your own post' })).toBeVisible();
    expect(bodyOf(w, 'POST /studio/drafts/own').media).toEqual([{ assetId: 'wide', alt: 'Wide banner alt' }, { assetId: 'p1', alt: 'Shawl 1 alt' }]);
  });

  test('one video is posted without alt text, and the post appears in "Your own posts" with its poster', async ({ page }) => {
    const w = await stub(page);
    await newPost(page, '?media=v1');
    const f = composer(page);
    await expect(f.getByLabel(/^Alt text for/)).toHaveCount(0);
    await f.getByLabel(/Instagram · @himal/).uncheck();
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
});

test.describe('posting from the composer', () => {
  test('one press saves, approves and posts to every connected account, then follows each one', async ({ page }) => {
    const w = await stub(page);
    await newPost(page, '?media=p1');
    const f = composer(page);
    await expect(f.getByLabel(/Facebook · Himal Page/)).toBeChecked();
    await expect(f.getByLabel(/Instagram · @himal/)).toBeChecked();
    await f.getByRole('button', { name: 'Post now' }).click(); // says what is missing, sends nothing
    await expect(f.getByRole('alert', { name: 'Problems with this post' })).toContainText('Write a caption.');
    expect(w.calls).not.toContain('POST /studio/drafts/own');
    await expect(f.getByLabel('Call to action (optional)')).toBeHidden(); // a photo and a caption are enough
    await f.getByLabel('Caption').fill('Hand-woven in Patan.');
    await f.getByRole('button', { name: 'Post now' }).click();
    await expect(page.getByRole('heading', { name: 'Posting now' })).toBeFocused();
    expect(bodyOf(w, 'POST /studio/drafts/own')).toMatchObject({ channels: ['facebook', 'instagram'], copies: [{ language: 'en', caption: 'Hand-woven in Patan.' }] });
    expect(bodyOf(w, 'POST /publish/post')).toEqual({ draftId: 'own-1', payloadHash: 'h-1', channelIds: ['ch-fb', 'ch-ig'] });
    const rows = page.getByRole('list', { name: 'Accounts' }).getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Published');
    await expect(rows.nth(0).getByRole('link', { name: 'Open the post' })).toHaveAttribute('href', 'https://facebook.com/p/1');
    await page.getByRole('button', { name: 'Create another' }).click();
    await expect(composer(page).getByLabel('Caption')).toHaveValue('');
  });

  test('a set time and one account; a refusal keeps the form, and trying again does not make a second draft', async ({ page }) => {
    const w = await stub(page, { postError: '2026-12-23 23:00 Asia/Kathmandu is outside the publishing hours, 7:00 to 21:00' });
    await newPost(page, '?media=p1');
    const f = composer(page);
    await fillCopy(page);
    await f.getByLabel(/Instagram · @himal/).uncheck();
    await f.getByRole('button', { name: 'Post later' }).click();
    await f.getByLabel('Day').fill('2026-12-23');
    await f.getByLabel(/^Time/).fill('23:00');
    await f.getByRole('button', { name: 'Schedule' }).click();
    await expect(f.getByText('outside the publishing hours')).toBeVisible();
    w.postError = null;
    await f.getByLabel(/^Time/).fill('18:00');
    await f.getByRole('button', { name: 'Schedule' }).click();
    await expect(page.getByRole('heading', { name: /^Scheduled for/ })).toBeVisible();
    expect(bodyOf(w, 'POST /publish/post')).toEqual({ draftId: 'own-1', payloadHash: 'h-1', channelIds: ['ch-fb'], scheduledAt: '2026-12-23T18:00:00+05:45' });
    expect(w.drafts).toHaveLength(1);
  });

  test('a blocking check says why and posts nothing; the fix edits the same draft', async ({ page }) => {
    const w = await stub(page);
    await newPost(page, '?media=wide');
    const f = composer(page);
    await fillCopy(page);
    await f.getByRole('button', { name: 'Post now' }).click();
    await expect(f.getByRole('alert').filter({ hasText: 'Not posted' })).toContainText("Instagram's feed takes shapes from 4:5");
    expect(w.calls).not.toContain('POST /publish/post');
    await f.getByLabel(/Instagram · @himal/).uncheck();
    await f.getByRole('button', { name: 'Post now' }).click();
    await expect(page.getByRole('heading', { name: 'Posting now' })).toBeVisible();
    expect(w.drafts).toHaveLength(1);
    expect(bodyOf(w, 'PATCH /studio/drafts/own-1')).toMatchObject({ channels: ['facebook'], baseVersion: 1 });
    expect(bodyOf(w, 'POST /publish/post')).toMatchObject({ payloadHash: 'h-2', channelIds: ['ch-fb'] });
  });

  test('files upload straight into the post, and the form says only files they may post', async ({ page }) => {
    const w = await stub(page);
    await newPost(page);
    const f = composer(page);
    await expect(f.getByText('Only add files you own or may post.')).toBeVisible();
    await f.getByLabel('Add a photo or video').setInputFiles([{ name: 'garden.png', mimeType: 'image/png', buffer: PNG }, { name: 'gate.png', mimeType: 'image/png', buffer: PNG }]);
    const chosen = f.getByRole('region', { name: 'Chosen files' }).getByRole('listitem');
    await expect(chosen).toHaveCount(2);
    await expect(chosen.nth(0)).toContainText('garden');
    expect(bodyOf(w, 'POST /knowledge/assets')).toMatchObject({ kind: 'photo', name: 'gate', rights: { licence: expect.stringContaining('permission') } });
  });

  test('asks what YouTube, TikTok and X need, only for accounts Prachaar posts to, and sends it with the post', async ({ page }) => {
    const api = (platform: string) => ({ ...FB, id: `ch-${platform}`, platform, mode: 'api', connector: platform, accountName: 'himal' });
    const w = await stub(page, { accounts: [FB, api('youtube'), api('tiktok'), api('x')] });
    await newPost(page, '?media=v1');
    const f = composer(page);
    await f.getByLabel('Caption').fill(`Dashain offer <today>\n${'a'.repeat(270)} https://brand.com.np`);
    await expect(f.getByLabel('YouTube title')).toHaveValue('Dashain offer today'); // from the first line, until it is changed
    await f.getByLabel('YouTube title').fill('Our Dashain offer');
    await f.getByLabel('Who can see it on YouTube').selectOption('unlisted');
    await f.getByLabel('Comment').uncheck();
    await f.getByLabel(/It promotes our own brand/).check();
    await expect(f.getByRole('link', { name: 'Branded Content Policy' })).toHaveCount(0);
    await expect(f.getByLabel('Duet')).toBeChecked();
    await f.getByRole('button', { name: 'Post now' }).click();
    await expect(f.getByRole('alert', { name: 'Problems with this post' })).toContainText('Write a shorter text for X.');
    await f.getByLabel('Shorter text for X').fill('Dashain offer: brand.com.np');
    await expect(f.getByText('38 of 280 characters')).toBeVisible(); // a link counts as 23
    await expect(f.getByText(/X charges more for a post with a link/)).toBeVisible();
    await f.getByRole('button', { name: 'Post now' }).click();
    await expect(page.getByRole('heading', { name: 'Posting now' })).toBeVisible();
    expect(bodyOf(w, 'POST /studio/drafts/own').options).toEqual({ youtube: { title: 'Our Dashain offer', visibility: 'unlisted', madeForKids: false }, tiktok: { comments: false, duet: true, stitch: true, ownBrand: true, paidPartnership: false } });
    expect(bodyOf(w, 'PATCH /studio/drafts/own-1')).toMatchObject({ baseVersion: 1, variants: [{ channel: 'x', language: 'en', sentences: [{ text: 'Dashain offer: brand.com.np' }] }] });

    // Photos: YouTube takes none, so it is left out by itself, and TikTok has no duet or stitch for them.
    await newPost(page, '?media=p1');
    await expect(f.getByLabel(/YouTube · himal/)).toBeDisabled();
    await expect(f.getByLabel(/YouTube · himal/)).not.toBeChecked();
    await expect(f.getByText('takes videos only')).toBeVisible();
    await expect(f.getByLabel('YouTube title')).toHaveCount(0);
    await expect(f.getByLabel('Comment')).toBeVisible();
    await expect(f.getByLabel('Duet')).toHaveCount(0);
    await f.getByLabel(/TikTok · himal/).uncheck();
    await expect(f.getByText('On TikTok, people may')).toHaveCount(0);
  });

  test('an Approver posts their own work to the accounts once the Owner allows it, and sends it for approval until then', async ({ page }) => {
    const w = await stub(page, { selfApprove: true });
    await signInAs(page, roleOn(B, 'approver'));
    await newPost(page, '?media=p1');
    const f = composer(page);
    await expect(f.getByRole('button', { name: 'Send for approval' })).toBeVisible(); // what Owners may do is not theirs
    w.approversPost = true;
    await newPost(page, '?media=p1');
    await fillCopy(page);
    await f.getByRole('button', { name: 'Post now' }).click();
    await expect(page.getByRole('heading', { name: 'Posting now' })).toBeVisible();
    expect(w.calls).toContain('POST /publish/post');
  });

  test('an Owner may turn on posting their own work; until then, and for an Editor, it goes for approval', async ({ page }) => {
    const w = await stub(page, { selfApprove: false });
    await newPost(page, '?media=p1');
    const f = composer(page);
    await expect(f.getByRole('button', { name: 'Send for approval' })).toBeVisible();
    await f.getByRole('button', { name: 'Let Owners post their own work' }).click();
    await expect(f.getByRole('button', { name: 'Post now' })).toBeVisible();
    expect(bodyOf(w, 'PUT /approve/settings')).toEqual({ maxAgeDays: 14, approvers: ['Sita'], ownerSelfApprove: true });

    await signInAs(page, roleOn(B, 'editor'));
    await newPost(page, '?media=p1');
    await expect(f.getByRole('button', { name: 'Let Owners post their own work' })).toHaveCount(0);
    await fillCopy(page);
    await f.getByRole('button', { name: 'Send for approval' }).click();
    await expect(page.getByRole('heading', { name: 'Sent for approval' })).toBeVisible();
    expect(w.calls).toContain('POST /studio/drafts/own-1/ready');
    expect(w.calls).not.toContain('POST /publish/post');
  });
});

const draftWith = (o: Partial<Own> = {}): Own => ({
  id: 'own-1', media: [{ assetId: 'p1' }, { assetId: 'p2' }], channels: ['facebook', 'instagram'], version: 1, status: 'draft',
  copies: [{ language: 'en', caption: 'Hand-woven in Patan.', hashtags: ['pashmina'], cta: 'Visit the shop' }], ...o,
});

test.describe('the own-post editor and its checks', () => {
  test('a photo with no alt text is said but does not block Ready; saving makes a new version with the order and channels as set', async ({ page }) => {
    const w = await stub(page, { drafts: [draftWith()] });
    await page.goto(`/app/b/${B}/studio/drafts/own-1`);
    await expect(page.getByRole('heading', { level: 1, name: 'Your own post' })).toBeVisible();
    await expect(page.getByText('Photo 1 has no alt text')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Rendered previews' }).getByRole('img')).toHaveCount(2);
    await expect(page.getByLabel('Summary')).toContainText('Alt text missing on 2');
    const mark = page.getByRole('button', { name: 'Mark ready' });
    await expect(mark).toBeEnabled();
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
});

test.describe('approving and posting', () => {
  test('the approver sees everything that goes out: a text written for one platform, and the choices made for one', async ({ page }) => {
    await stub(page, { drafts: [{ ...draftWith({ status: 'ready' }), extra: {
      variants: [{ channel: 'x', language: 'en', sentences: [{ text: 'Only on X: apply today', claim: false, factIds: [] }], hashtags: [], cta: '' }],
      options: { youtube: { title: 'Our Dashain offer', visibility: 'unlisted', madeForKids: false }, tiktok: { comments: true, duet: false, stitch: false, ownBrand: true, paidPartnership: true } },
    } } as Own] });
    await page.goto(`/app/b/${B}/approve/own-1`);
    const own = page.getByRole('region', { name: 'Different on one platform' });
    for (const text of ['Instead of the caption on X · English', 'Only on X: apply today', 'Our Dashain offer', 'Anyone with the link (unlisted)', 'Paid partnership']) await expect(own.getByText(text)).toBeVisible();
  });

  const ready = (o: Partial<Own> = {}) => draftWith({ status: 'ready', media: [{ assetId: 'p2', alt: 'A red shawl' }, { assetId: 'p1', alt: 'A grey shawl' }], ...o });

  test('Approve shows the photos as uploaded, in order, with their alt text; the approval covers every ticked account at one time; the calendar starts from the same', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-21T06:00:00.000Z'));
    const w = await stub(page, { drafts: [ready()] });
    await page.goto(`/app/b/${B}/approve/own-1`);
    await expect(page.getByRole('heading', { level: 1, name: 'Approve version 1' })).toBeVisible();
    await expect(page.getByText('Your own post, for Facebook, Instagram.')).toBeVisible();
    const media = page.getByRole('region', { name: 'Photos or video, as uploaded' });
    await expect(media.getByRole('img').nth(0)).toHaveAttribute('alt', 'A red shawl');
    await expect(media.getByRole('img').nth(1)).toHaveAttribute('alt', 'A grey shawl');
    await expect(media).not.toContainText('Size ');
    const accounts = page.getByRole('group', { name: 'Accounts' });
    await accounts.getByLabel(/Facebook/).uncheck();
    await accounts.getByLabel(/Instagram/).uncheck();
    await expect(page.getByRole('button', { name: 'Approve and post now' })).toBeDisabled();
    await accounts.getByLabel(/Facebook/).check();
    await accounts.getByLabel(/Instagram/).check();
    await page.getByLabel(/^Time/).fill('12:30');
    await page.getByRole('button', { name: 'Approve and schedule' }).click();
    await expect(page.getByRole('heading', { name: 'You approved this version' })).toBeVisible();
    expect(bodyOf(w, 'POST /publish/post')).toEqual({ draftId: 'own-1', payloadHash: 'h-1', channelIds: ['ch-fb', 'ch-ig'], scheduledAt: '2026-12-21T12:30:00+05:45' });

    await page.goto(`/app/b/${B}/publish/calendar`);
    const card = page.getByRole('listitem').filter({ hasText: 'Hand-woven in Patan' }).last();
    await expect(card).toContainText('Your own post, approved for the accounts and time below');
    await expect(card.getByLabel(/Instagram · @himal/)).toBeChecked();
    await expect(card.getByLabel(/Facebook · Himal Page/)).toBeChecked();
    await expect(card.getByLabel('Time')).toHaveValue('12:30');
  });
});
