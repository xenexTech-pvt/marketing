// Your own post, from an upload to a connector, through the real Brand, Studio, Approve and Publish modules: photos and a
// video made outside Prachaar, no model call, the files posted as uploaded. Video tests skip without ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchTestWorkflows, testDb, type TestDb } from '../test/helpers.ts';
import { createApp as createAppAs } from './app.ts';
import { createApp } from './test-app.ts';
import { withBrand } from './db/tenant.ts';
import { MockConnector } from './domain/publish/connectors/index.ts';
import { createChannel, sendJob } from './domain/publish/index.ts';

let t: TestDb;
let stop: () => Promise<void>;
beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
});
afterAll(async () => {
  await stop();
  await t.close();
});

const have = (cmd: string) => { try { execFileSync(cmd, ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const ffmpegHere = have('ffmpeg') && have('ffprobe');

const app = createApp();
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};
const AT = `${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}T10:00:00+05:45`;
const RIGHTS = { owner: 'Studio Karki', licence: 'Own work' };

const png = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#335577' } }).png().toBuffer();
function mp4(o: { codec?: string; seconds?: number; size?: string; audio?: string | null } = {}): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), 'own-'));
  try {
    const out = join(dir, 'v.mp4');
    const seconds = o.seconds ?? 4;
    const audio = o.audio === null ? ['-an'] : ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-c:a', o.audio ?? 'aac'];
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=${o.size ?? '320x568'}:rate=25`, ...audio, '-c:v', o.codec ?? 'libx264', '-pix_fmt', 'yuv420p', '-y', out]);
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The presigned flow, as the browser does it: register, PUT, complete. */
async function upload(brand: string, filename: string, mime: string, bytes: Uint8Array) {
  const made = await call('POST', `/brands/${brand}/sources/uploads`, { filename, mime, bytes: bytes.byteLength });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const put = await fetch(made.body.uploadUrl, { method: 'PUT', headers: { 'content-type': mime }, body: bytes });
  expect(put.ok).toBe(true);
  return { id: made.body.source.id as string, done: await call('POST', `/brands/${brand}/sources/${made.body.source.id}/complete`) };
}
async function asset(brand: string, filename: string, mime: string, bytes: Uint8Array, rights: object = RIGHTS) {
  const u = await upload(brand, filename, mime, bytes);
  expect(u.done.status, JSON.stringify(u.done.body)).toBe(200);
  const kind = mime.startsWith('video/') ? 'video' : 'photo';
  const a = await call('POST', `/brands/${brand}/knowledge/assets`, { sourceId: u.id, kind, rights });
  expect(a.status, JSON.stringify(a.body)).toBe(201);
  return a.body;
}

const post = (brand: string, o: { media: { assetId: string; alt?: string }[]; channels?: string[]; caption?: string; factIds?: string[] }) =>
  call('POST', `/brands/${brand}/studio/drafts/own`, {
    media: o.media, channels: o.channels ?? ['facebook'],
    copies: [{ language: 'en', caption: o.caption ?? 'Our new shawl is here.', hashtags: ['pashmina'], cta: 'Visit the shop', factIds: o.factIds ?? [] }],
  });
const checksOf = (d: any) => d.body.findings.map((f: any) => `${f.check}${f.blocking ? '!' : ''}:${f.where}`);

/** Ready, approved for a mock channel at AT, scheduled; sends through a mock connector and answers what it was asked to post. */
async function publishOwn(brand: string, draftId: string, platform: string) {
  const channel = await withBrand(brand, (tx) => createChannel(tx, brand, { platform: platform as never, accountName: `@${platform}`, connector: 'mock' }));
  expect((await call('POST', `/brands/${brand}/studio/drafts/${draftId}/ready`)).status).toBe(200);
  await call('PUT','/brands/'+brand+'/approve/settings',{maxAgeDays:14,approvers:[],ownerSelfApprove:true});
  const preview = (await call('GET', `/brands/${brand}/approve/queue/${draftId}`)).body;
  expect(preview.draft).toMatchObject({ canApprove: true });
  const approved = await call('POST', `/brands/${brand}/approve/queue/${draftId}/approve`, { payloadHash: preview.draft.payloadHash, channelId: channel.id, scheduledAt: AT });
  expect(approved.body.state, JSON.stringify(approved.body)).toBe('approved');
  const listed = (await call('GET', `/brands/${brand}/publish/schedulable`)).body.drafts.find((x: any) => x.draftId === draftId);
  expect(listed.approvedFor).toEqual({ channelId: channel.id, channelIds: [channel.id], scheduledAt: new Date(AT).toISOString() });
  const job = await call('POST', `/brands/${brand}/publish/jobs`, { draftId, channelId: channel.id, scheduledAt: AT });
  expect(job.status, JSON.stringify(job.body)).toBe(201);
  const connector = new MockConnector();
  const sent = await sendJob(brand, job.body.id, { connector, now: () => new Date(Date.parse(AT) + 60_000), sleep: async () => {} });
  return { sent, calls: connector.calls, jobId: job.body.id as string };
}

describe('uploading media', () => {
  it('records a photo\'s size', async () => {
    const b = await t.makeBrand();
    const a = await asset(b, 'shawl.png', 'image/png', await png(1080, 1350));
    expect(a.source.meta.image).toEqual({ width: 1080, height: 1350 });
  });

  it.skipIf(!ffmpegHere)('probes a video, keeps a poster frame next to it and shows both in the library', async () => {
    const b = await t.makeBrand();
    const a = await asset(b, 'reel.mp4', 'video/mp4', mp4());
    expect(a.kind).toBe('video');
    expect(a.source.meta.video).toMatchObject({ width: 320, height: 568, codec: 'h264', audioCodec: 'aac', poster: true });
    expect(a.source.meta.video.seconds).toBeGreaterThan(3.5);
    expect(a.source.meta.video.seconds).toBeLessThan(4.5);
    const poster = await fetch(a.posterUrl);
    expect(poster.ok).toBe(true);
    expect(poster.headers.get('content-type')).toBe('image/jpeg');
    const lib = await call('GET', `/brands/${b}/knowledge/library`);
    expect(lib.body.items[0]).toMatchObject({ kind: 'video', posterUrl: expect.stringContaining('.poster.jpg') });
  });

  it.skipIf(!ffmpegHere)('takes a video without audio, and refuses what Meta cannot take', async () => {
    const b = await t.makeBrand();
    expect((await upload(b, 'silent.mp4', 'video/mp4', mp4({ audio: null }))).done.status).toBe(200);
    const mpeg4 = await upload(b, 'old.mp4', 'video/mp4', mp4({ codec: 'mpeg4' }));
    expect(mpeg4.done.status).toBe(400);
    expect(mpeg4.done.body.error.message).toMatch(/H\.264/);
    const mp3 = await upload(b, 'mp3.mp4', 'video/mp4', mp4({ audio: 'libmp3lame' }));
    expect(mp3.done.status).toBe(400);
    expect(mp3.done.body.error.message).toMatch(/AAC/);
  });

  it.skipIf(!ffmpegHere)('refuses a video upload with a clear 503, and keeps the file, when ffprobe is not on the PATH', async () => {
    const b = await t.makeBrand();
    const bytes = mp4();
    const made = await call('POST', `/brands/${b}/sources/uploads`, { filename: 'reel.mp4', mime: 'video/mp4', bytes: bytes.byteLength });
    await fetch(made.body.uploadUrl, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: bytes });
    const path = process.env.PATH;
    process.env.PATH = '';
    try {
      const done = await call('POST', `/brands/${b}/sources/${made.body.source.id}/complete`);
      expect(done.status).toBe(503);
      expect(done.body.error.message).toMatch(/ffprobe is not installed/);
    } finally {
      process.env.PATH = path;
    }
    expect((await call('POST', `/brands/${b}/sources/${made.body.source.id}/complete`)).status).toBe(200); // the same upload completes once it is installed
  });

  it('checks a video by its bytes, and a video file is only a video asset', async () => {
    const b = await t.makeBrand();
    const fake = await upload(b, 'x.mp4', 'video/mp4', new TextEncoder().encode('this is not a video at all'));
    expect(fake.done.status).toBe(400);
    expect(fake.done.body.error.message).toMatch(/contents are not video\/mp4/);
    const tooBig = await call('POST', `/brands/${b}/sources/uploads`, { filename: 'big.mp4', mime: 'video/mp4', bytes: 301 * 1024 * 1024 });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.message).toMatch(/300 MB/);
    const img = await upload(b, 'a.png', 'image/png', await png(10, 10));
    expect((await call('POST', `/brands/${b}/knowledge/assets`, { sourceId: img.id, kind: 'video', rights: RIGHTS })).status).toBe(400);
  });
});

describe('your own post', () => {
  it('is made without a plan item or a model call, posts the photos as uploaded, and goes out through the gate', async () => {
    const b = await t.makeBrand();
    const a1 = await asset(b, 'one.png', 'image/png', await png(1080, 1350));
    const a2 = await asset(b, 'two.png', 'image/png', await png(1080, 1080));
    const made = await post(b, { media: [{ assetId: a2.id, alt: 'Shawl, folded' }, { assetId: a1.id }], channels: ['instagram', 'facebook'] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.draft.id;
    expect(made.body.draft).toMatchObject({ kind: 'own', planItemId: null, status: 'draft', currentVersion: 1 });
    expect(made.body.channels).toEqual(['instagram', 'facebook']);
    expect(made.body.content.media.map((m: any) => m.assetId)).toEqual([a2.id, a1.id]);
    expect(made.body.renders.map((r: any) => [r.index, r.width, r.height, r.type])).toEqual([[0, 1080, 1080, 'image'], [1, 1080, 1350, 'image']]);
    expect(await t.adminQuery(`select 1 from cost_events where brand_id = $1`, [b])).toHaveLength(0); // no model, no money

    // A photo with no alt text is said, and does not stop the post.
    expect(checksOf(made)).toContain('missing_alt:media 2');
    expect(made.body.canMarkReady).toBe(true);
    expect((await call('POST', `/brands/${b}/studio/drafts/${id}/render`)).status).toBe(409); // nothing to render

    // An edit makes a new version with the files untouched.
    const fixed = await call('PATCH', `/brands/${b}/studio/drafts/${id}`, { media: [{ assetId: a2.id, alt: 'Shawl, folded' }, { assetId: a1.id, alt: 'Shawl, worn' }] });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    expect(fixed.body.draft.currentVersion).toBe(2);
    expect(fixed.body.findings.filter((f: any) => f.blocking)).toEqual([]);
    const reply = await call('PATCH', `/brands/${b}/studio/drafts/${id}`, { copies: [{ language: 'en', sentences: [{ text: 'Our new shawl is here, in two sizes.', claim: false, factIds: [] }], hashtags: ['pashmina'], cta: 'Visit the shop' }] });
    expect(reply.body.draft.currentVersion).toBe(3);
    expect(reply.body.renders).toHaveLength(2);

    const { sent, calls } = await publishOwn(b, id, 'instagram');
    expect(sent.state).toBe('published');
    expect(calls).toHaveLength(1);
    const keys = await t.adminQuery<{ object_key: string }>(`select s.object_key from assets a join sources s on s.id = a.source_id where a.id = any($1)`, [[a2.id, a1.id]]);
    expect(new Set(calls[0]!.req.media.map((m: any) => m.key))).toEqual(new Set(keys.map((k) => k.object_key)));
    expect(calls[0]!.req.media.map((m: any) => m.kind)).toEqual(['image', 'image']);
    expect(calls[0]!.req.caption).toBe('Our new shawl is here, in two sizes.\n\nVisit the shop');
  });

  it.skipIf(!ffmpegHere)('posts one video as a video, and shows it to the owner who posts by hand', async () => {
    const b = await t.makeBrand();
    const v = await asset(b, 'reel.mp4', 'video/mp4', mp4());
    const made = await post(b, { media: [{ assetId: v.id }], channels: ['instagram', 'facebook'] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.renders[0]).toMatchObject({ type: 'video', width: 320, height: 568 });
    expect(made.body.findings.filter((f: any) => f.blocking)).toEqual([]); // a video needs no alt text
    const { sent, calls, jobId } = await publishOwn(b, made.body.draft.id, 'instagram');
    expect(sent.state).toBe('published');
    expect(calls[0]!.req.media).toMatchObject([{ kind: 'video' }]);
    const shown = (await call('GET', `/brands/${b}/publish/jobs/${jobId}`)).body;
    expect(shown.job.state).toBe('published');
  });

  it('refuses what the platform cannot take, when it is saved and when it is checked again', async () => {
    const b = await t.makeBrand();
    const tall = await asset(b, 'story.png', 'image/png', await png(1080, 1920));
    const sq = await asset(b, 'sq.png', 'image/png', await png(1080, 1080));
    const made = await post(b, { media: [{ assetId: tall.id, alt: 'x' }], channels: ['instagram', 'facebook'] });
    expect(made.status).toBe(201);
    expect(checksOf(made)).toContain('platform_fit!:media instagram');
    expect(made.body.canMarkReady).toBe(false);
    expect((await call('POST', `/brands/${b}/studio/drafts/${made.body.draft.id}/ready`)).status).toBe(409);
    // Dropping Instagram clears it: Facebook takes any shape.
    const fb = await call('PATCH', `/brands/${b}/studio/drafts/${made.body.draft.id}`, { channels: ['facebook'] });
    expect(fb.body.findings.filter((f: any) => f.blocking)).toEqual([]);

    const eleven = Array.from({ length: 11 }, () => ({ assetId: sq.id, alt: 'x' }));
    expect((await post(b, { media: eleven })).status).toBe(400);
    expect((await post(b, { media: [{ assetId: sq.id, alt: 'x' }, { assetId: sq.id, alt: 'x' }] })).status).toBe(400); // listed twice
    expect((await post(b, { media: [] })).status).toBe(400);
  });

  it('uses only assets whose rights allow it, and stops when they stop allowing it', async () => {
    const b = await t.makeBrand();
    const none = await asset(b, 'nolicence.png', 'image/png', await png(500, 500), {});
    const ok = await asset(b, 'ok.png', 'image/png', await png(500, 500));
    const refused = await post(b, { media: [{ assetId: none.id, alt: 'x' }] });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/cannot be used/);
    const made = await post(b, { media: [{ assetId: ok.id, alt: 'x' }] });
    expect(made.body.canMarkReady).toBe(true);
    expect((await call('POST', `/brands/${b}/knowledge/assets/${ok.id}/archive`)).status).toBe(200);
    const after = await call('GET', `/brands/${b}/studio/drafts/${made.body.draft.id}`);
    expect(checksOf(after)).toContain('no_rights!:media 1');
  });

  it('says which numbers and claims no fact backs, and leaves them to the person who wrote them', async () => {
    const b = await t.makeBrand();
    const a = await asset(b, 'ok.png', 'image/png', await png(500, 500));
    const made = await post(b, { media: [{ assetId: a.id, alt: 'x' }], caption: 'Only 4000 rupees until 5 January, the best shawl. Call 9800000000.' });
    const c = checksOf(made);
    expect(c).toContain('unverified_number:caption en');
    expect(c).toContain('unbacked_claim:caption en');
    expect(made.body.canMarkReady).toBe(true);
    const { sent, calls } = await publishOwn(b, made.body.draft.id, 'facebook');
    expect(sent.state).toBe('published');
    expect(calls[0]!.req.caption).toContain('Only 4000 rupees until 5 January, the best shawl. Call 9800000000.');
  });

  it('sends the choices made for one platform and the photo\'s alt text, and a changed choice needs a new approval', async () => {
    const b = await t.makeBrand();
    const a = await asset(b, 'ok.png', 'image/png', await png(1080, 1080));
    const tiktok = { comments: true, duet: false, stitch: false, ownBrand: true, paidPartnership: false };
    const make = async () => (await call('POST', `/brands/${b}/studio/drafts/own`, { media: [{ assetId: a.id, alt: 'A shawl' }], channels: ['tiktok'], copies: [{ language: 'en', caption: 'New shawl.', hashtags: [], cta: '' }], options: { tiktok } })).body;
    const made = await make();
    expect(made.content.options).toEqual({ tiktok });
    const { calls } = await publishOwn(b, made.draft.id, 'tiktok');
    expect(calls[0]!.req).toMatchObject({ options: { tiktok }, media: [{ alt: 'A shawl' }] });
    const id = (await make()).draft.id;
    expect((await call('POST', `/brands/${b}/studio/drafts/${id}/ready`)).status).toBe(200);
    const edited = await call('PATCH', `/brands/${b}/studio/drafts/${id}`, { options: { tiktok: { ...tiktok, paidPartnership: true } } });
    expect(edited.body.draft).toMatchObject({ status: 'draft', currentVersion: 2 });
  });

  it('still stops a caption the platform would refuse', async () => {
    const b = await t.makeBrand();
    const a = await asset(b, 'ok.png', 'image/png', await png(500, 500));
    const long = await post(b, { media: [{ assetId: a.id, alt: 'x' }], caption: 'word '.repeat(500) });
    expect(checksOf(long)).toContain('too_long!:caption en');
    expect(long.body.canMarkReady).toBe(false);
    expect(long.body.captionLimit).toBe(2000);
  });
});

describe('one click to several accounts', () => {
  /** A ready own post for Facebook and Instagram, with a mock account on each and hours that take any time. */
  async function readyPost(b: string, selfApprove = true) {
    const a = await asset(b, 'one.png', 'image/png', await png(1080, 1080));
    const made = await post(b, { media: [{ assetId: a.id, alt: 'Shawl' }], channels: ['facebook', 'instagram'] });
    const id = made.body.draft.id as string;
    expect((await call('POST', `/brands/${b}/studio/drafts/${id}/ready`)).status).toBe(200);
    await call('PUT', `/brands/${b}/approve/settings`, { maxAgeDays: 14, approvers: [], ownerSelfApprove: selfApprove });
    await call('PUT', `/brands/${b}/publish/settings`, { windowStart: 0, windowEnd: 24, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [] });
    const make = (platform: string, name: string) => withBrand(b, (tx) => createChannel(tx, b, { platform: platform as never, accountName: name, connector: 'mock' }));
    const [fb, ig, fb2] = [await make('facebook', 'Page'), await make('instagram', '@shop'), await make('facebook', 'Other page')];
    const payloadHash = (await call('GET', `/brands/${b}/approve/queue/${id}`)).body.draft.payloadHash as string;
    return { id, fb, ig, fb2, payloadHash };
  }
  const jobsOf = (b: string) => t.adminQuery<{ channel_id: string; state: string }>('select channel_id, state from publish_jobs where brand_id = $1', [b]);
  const approvalsOf = (b: string) => t.adminQuery('select 1 from approvals where brand_id = $1', [b]);
  const send = (b: string, jobId: string, at: string, connector: MockConnector) => sendJob(b, jobId, { connector, now: () => new Date(Date.parse(at) + 60_000), sleep: async () => {} });

  it('posts now to every ticked account under one approval, and each one goes out', async () => {
    const b = await t.makeBrand();
    const p = await readyPost(b);
    const res = await call('POST', `/brands/${b}/publish/post`, { draftId: p.id, payloadHash: p.payloadHash, channelIds: [p.fb.id, p.ig.id] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.jobs.map((j: any) => j.channelId)).toEqual([p.fb.id, p.ig.id]);
    expect(Math.abs(Date.parse(res.body.scheduledAt) - Date.now())).toBeLessThan(60_000);
    expect(await approvalsOf(b)).toHaveLength(1);
    const latest = (await call('GET', `/brands/${b}/approve/queue/${p.id}`)).body.history[0];
    expect(latest).toMatchObject({ decision: 'approved', channelId: p.fb.id, alsoChannelIds: [p.ig.id] });
    for (const j of res.body.jobs) {
      const connector = new MockConnector();
      expect((await send(b, j.id, res.body.scheduledAt, connector)).state).toBe('published');
      expect(connector.calls).toHaveLength(1);
    }
  });

  it('covers no account that was not ticked, and no other time', async () => {
    const b = await t.makeBrand();
    const p = await readyPost(b);
    const res = await call('POST', `/brands/${b}/publish/post`, { draftId: p.id, payloadHash: p.payloadHash, channelIds: [p.fb.id, p.ig.id], scheduledAt: AT });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const other = await call('POST', `/brands/${b}/publish/jobs`, { draftId: p.id, channelId: p.fb2.id, scheduledAt: AT });
    expect(other.status).toBe(409);
    expect((await call('POST', `/brands/${b}/publish/jobs/${res.body.jobs[1].id}/reschedule`, { scheduledAt: AT.replace('T10', 'T11') })).status).toBe(409);
    // The stored accounts are part of the hash: a row that gained one covers nothing.
    await t.adminQuery(`update approvals set also_channel_ids = also_channel_ids || to_jsonb($2::text) where brand_id = $1`, [b, p.fb2.id]);
    const connector = new MockConnector();
    expect((await send(b, res.body.jobs[0].id, AT, connector)).state).toBe('blocked');
    expect(connector.calls).toHaveLength(0);
  });

  it('is all or nothing: one refused account, a wrong payload or a time out of hours approves and schedules none', async () => {
    const b = await t.makeBrand();
    const p = await readyPost(b);
    const go = (o: object) => call('POST', `/brands/${b}/publish/post`, { draftId: p.id, payloadHash: p.payloadHash, channelIds: [p.fb.id, p.ig.id], scheduledAt: AT, ...o });
    expect((await go({ payloadHash: 'a'.repeat(64) })).body.error.code).toBe('changed');
    await call('PUT', `/brands/${b}/publish/settings`, { windowStart: 11, windowEnd: 24, maxAttempts: 3 });
    const late = await go({});
    expect(late.status).toBe(400);
    expect(late.body.error.message).toMatch(/outside the publishing hours/);
    await call('PUT', `/brands/${b}/publish/settings`, { windowStart: 0, windowEnd: 24, maxAttempts: 3 });
    await call('PATCH', `/brands/${b}/publish/channels/${p.ig.id}`, { status: 'disabled' });
    expect((await go({})).status).toBe(409);
    expect(await approvalsOf(b)).toHaveLength(0);
    expect(await jobsOf(b)).toHaveLength(0);
    expect((await go({ channelIds: [p.fb.id] })).status).toBe(201);
    expect(await jobsOf(b)).toHaveLength(1);
  });

  it('does not let a person approve their own post while the brand has not allowed it', async () => {
    const b = await t.makeBrand();
    const p = await readyPost(b, false);
    const res = await call('POST', `/brands/${b}/publish/post`, { draftId: p.id, payloadHash: p.payloadHash, channelIds: [p.fb.id] });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Another person must approve/);
    expect(await jobsOf(b)).toHaveLength(0);
  });

  describe('by a marketing person who is an Approver of the brand', () => {
    /** The app as this person, with a role on one brand and nothing else. */
    const as = (role: 'approver' | 'editor', b: string) => {
      const mine = createAppAs(async () => ({ tenantId: t.tenantId, userId: 'marketer', email: 'm@example.test', name: 'Marketer', isOwner: false, brandRoles: { [b]: role } }));
      return async (method: string, path: string, body?: unknown) => {
        const res = await mine.request(`/api/brands/${b}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
        return { status: res.status, body: (await res.json()) as any };
      };
    };
    async function theirs(b: string, person: ReturnType<typeof as>) {
      const a = await asset(b, 'one.png', 'image/png', await png(1080, 1080));
      const made = await person('POST', '/studio/drafts/own', { media: [{ assetId: a.id }], channels: ['facebook'], copies: [{ language: 'en', caption: 'Our new shawl is here.', hashtags: [], cta: '', factIds: [] }] });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect((await person('POST', `/studio/drafts/${made.body.draft.id}/ready`)).status).toBe(200);
      await call('PUT', `/brands/${b}/publish/settings`, { windowStart: 0, windowEnd: 24, maxAttempts: 3, minSpacingMinutes: 0, quietDays: [] });
      const fb = await withBrand(b, (tx) => createChannel(tx, b, { platform: 'facebook', accountName: 'Page', connector: 'mock' }));
      const seen = (await person('GET', `/approve/queue/${made.body.draft.id}`)).body.draft;
      return { seen, body: { draftId: made.body.draft.id, payloadHash: seen.payloadHash, channelIds: [fb.id] } };
    }
    const settings = (b: string, o: object) => call('PUT', `/brands/${b}/approve/settings`, { maxAgeDays: 14, approvers: [], ...o });

    it('posts their own work once the Owner has allowed it, and it is recorded as theirs', async () => {
      const b = await t.makeBrand();
      expect((await settings(b, { approverSelfApprove: true })).body.approverSelfApprove).toBe(true);
      const person = as('approver', b);
      const p = await theirs(b, person);
      expect(p.seen).toMatchObject({ canApprove: true });
      const res = await person('POST', '/publish/post', p.body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect((await send(b, res.body.jobs[0].id, res.body.scheduledAt, new MockConnector())).state).toBe('published');
      expect((await t.adminQuery('select decided_by from approvals where brand_id = $1', [b]))[0].decided_by).toContain('user:marketer');
    });

    it('waits for someone else until then, also when only Owners were allowed', async () => {
      const b = await t.makeBrand();
      await settings(b, { ownerSelfApprove: true });
      const person = as('approver', b);
      const p = await theirs(b, person);
      expect(p.seen).toMatchObject({ canApprove: false });
      const res = await person('POST', '/publish/post', p.body);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/Another person must approve/);
      expect(await jobsOf(b)).toHaveLength(0);
    });

    it('cannot turn it on themselves, and an Editor cannot use it', async () => {
      const b = await t.makeBrand();
      expect((await as('approver', b)('PUT', '/approve/settings', { maxAgeDays: 14, approvers: [], approverSelfApprove: true })).status).toBe(403);
      await settings(b, { approverSelfApprove: true });
      const editor = as('editor', b);
      const p = await theirs(b, editor);
      expect(p.seen).toMatchObject({ canApprove: false });
      expect((await editor('POST', '/publish/post', p.body)).status).toBe(403);
      // Saving the other settings leaves it as it was.
      expect((await settings(b, { maxAgeDays: 7 })).body.approverSelfApprove).toBe(true);
    });
  });
});
