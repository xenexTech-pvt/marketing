import { DBOS } from '@dbos-inc/dbos-sdk';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { studioBrand } from '../../../test/fixtures/studio/setup.ts';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { AiError, ImagesUnavailable, mockAi, mockImages } from '../../ai/index.ts';
import { config } from '../../config.ts';
import { withBrand } from '../../db/tenant.ts';
import { BudgetError, ConflictError, NotFoundError } from '../../http/errors.ts';
import { brandPrefix, getObject } from '../../storage/index.ts';
import { editDraft, getDraft, listDrafts } from './drafts.ts';
import { estimatePictures, listPictures, makePictures, pictureAsset } from './pictures.ts';
import { cancelRun, getRun, retryRun, startGenerate, startPictures } from './runs.ts';

let t: TestDb;
let stop: () => Promise<void>;
const saved = { model: config.IMAGE_MODEL, cap: config.AI_MONTHLY_CAP_NPR };
beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
});
afterAll(async () => {
  await stop();
  await t.close();
});
afterEach(() => {
  mockAi.reset();
  mockImages.reset();
  config.IMAGE_MODEL = saved.model;
  config.AI_MONTHLY_CAP_NPR = saved.cap;
});

type S = Awaited<ReturnType<typeof studioBrand>>;
const wait = async (brand: string, runId: string) => {
  for (let i = 0; i < 200; i++) {
    const run = await withBrand(brand, (tx) => getRun(tx, brand, runId));
    if (run.state !== 'running') return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('run did not finish');
};
const BRIEF = 'Morning mist over terraced tea gardens, calm, room at the bottom';
const copy = (s: S) => [{ language: 'en', sentences: [{ text: 'A warm shawl.', claim: true, factIds: [s.price.id] }], hashtags: [], cta: 'Order today' }];
/** A brand whose first plan item is drafted with the given slides; returns the draft. */
const drafted = async (o: { formats?: string[]; slides?: Record<string, unknown>[] } = {}) => {
  const s = await studioBrand(t, { formats: o.formats ?? ['image'] });
  mockAi.queue({ copies: copy(s), slides: o.slides ?? [{ headline: 'Pashmina', picture: BRIEF }], scenes: [{ onScreenText: 'Pashmina', voiceover: 'v', shot: 's', seconds: 2 }] });
  await wait(s.brand, (await startGenerate(s.brand, [s.itemIds[0]!], s.facts)).runId);
  const [d] = await withBrand(s.brand, (tx) => listDrafts(tx, s.brand, s.facts));
  return { s, d: d! };
};
const pictures = (s: S, draftId: string) => withBrand(s.brand, (tx) => listPictures(tx, s.brand, draftId));
const png = async () => ({ bytes: new Uint8Array(await sharp({ create: { width: 6, height: 6, channels: 3, background: '#5f93cc' } }).png().toBuffer()), mime: 'image/png', generationId: 'g' });
const spent = async () => Number((await t.adminQuery(`select coalesce(sum(cost_npr), 0)::text as npr from cost_events`))[0]!.npr);

describe('picture runs', () => {
  it('estimate is count times the picture price, and a run stores the options under the brand prefix', async () => {
    const { s, d } = await drafted();
    expect(await estimatePictures(s.brand, d.id, 0, 3)).toEqual({ usd: '0.0900', npr: '13.96' });
    const run = await wait(s.brand, (await startPictures(s.brand, d.id, 0, 3, s.facts)).runId);
    expect(run).toMatchObject({ kind: 'picture', state: 'completed', targets: [d.id], counts: { slide: 0, asked: 3, pictures: 3 } });
    expect(Number(run.actual!.npr)).toBeCloseTo(13.96, 2);
    expect(mockImages.calls[0]!.prompt).toContain(BRIEF);
    expect(mockImages.calls[0]!.aspectRatio).toBe('4:5'); // an Instagram image renders at 1:1 and 4:5
    const ps = await pictures(s, d.id);
    expect(ps).toHaveLength(3);
    const tenant = (await t.adminQuery(`select tenant_id from brands where id = $1`, [s.brand]))[0]!.tenant_id;
    for (const p of ps) {
      expect(p.objectKey.startsWith(brandPrefix(tenant, s.brand))).toBe(true);
      expect((await sharp(await getObject(p.objectKey)).metadata()).format).toBe('png');
      expect(p).toMatchObject({ slide: 0, width: 8, height: 8, assetId: null });
    }
    expect((await withBrand(s.brand, (tx) => getDraft(tx, s.brand, d.id, s.facts))).content.slides[0]).not.toHaveProperty('photoAssetId');
  });

  it('refuses a text post, a video, a quote slide, an empty brief and the cap, and another brand draft first', async () => {
    const post = await drafted({ formats: ['text'] });
    await expect(estimatePictures(post.s.brand, post.d.id, 0, 3)).rejects.toBeInstanceOf(ConflictError);
    const video = await drafted({ formats: ['short_video'] });
    await expect(estimatePictures(video.s.brand, video.d.id, 0, 3)).rejects.toBeInstanceOf(ConflictError);
    const { s, d } = await drafted();
    await expect(estimatePictures(s.brand, d.id, 1, 3)).rejects.toBeInstanceOf(ConflictError); // a static post has one slide
    await expect(estimatePictures(post.s.brand, d.id, 0, 3)).rejects.toBeInstanceOf(NotFoundError);
    config.AI_MONTHLY_CAP_NPR = '0';
    await expect(startPictures(s.brand, d.id, 0, 3, s.facts)).rejects.toBeInstanceOf(BudgetError);
    config.AI_MONTHLY_CAP_NPR = saved.cap;
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, { template: 'quote' }, s.facts));
    await expect(estimatePictures(s.brand, d.id, 0, 3)).rejects.toThrow("A quote's photo is the person quoted");
    const bare = await drafted({ slides: [{ headline: 'Pashmina' }] });
    await expect(estimatePictures(bare.s.brand, bare.d.id, 0, 3)).rejects.toThrow('Write a picture brief');
    expect(mockImages.calls).toEqual([]);
  });

  it('refuses a second start for the same slide while one is running', async () => {
    const { s, d } = await drafted();
    await t.adminQuery(
      `insert into studio_runs (tenant_id, brand_id, kind, targets, state, counts) select tenant_id, id, 'picture', $2, 'running', '{"slide":0}' from brands where id = $1`,
      [s.brand, JSON.stringify([d.id])],
    );
    await expect(startPictures(s.brand, d.id, 0, 3, s.facts)).rejects.toThrow('already being made for this slide');
  });

  it('keeps what came back and retries only the rest', async () => {
    const { s, d } = await drafted();
    mockImages.queue([await png(), await png()]);
    const run = await wait(s.brand, (await startPictures(s.brand, d.id, 0, 3, s.facts)).runId);
    expect(run).toMatchObject({ state: 'completed', counts: { asked: 3, pictures: 2 } });
    expect(await t.adminQuery(`select input_tokens from cost_events where run_id = $1`, [run.id])).toEqual([{ input_tokens: 2 }]);
    await retryRun(s.brand, run.id, s.facts);
    expect(await wait(s.brand, run.id)).toMatchObject({ state: 'completed', counts: { asked: 3, pictures: 3 } });
    expect(mockImages.calls.map((c) => c.count)).toEqual([3, 1]);
    expect(await pictures(s, d.id)).toHaveLength(3);
  });

  it('fails retryably and keeps the pictures made when the cap runs out mid-run', async () => {
    config.IMAGE_MODEL = 'mock-single';
    const { s, d } = await drafted();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    mockImages.queue(held.then(png).then((p) => [p]));
    const { runId } = await startPictures(s.brand, d.id, 0, 3, s.facts);
    for (let i = 0; i < 200 && !mockImages.calls.length; i++) await new Promise((r) => setTimeout(r, 25));
    config.AI_MONTHLY_CAP_NPR = String((await spent()) + 1); // the first picture is reserved; nothing more fits
    release();
    const run = await wait(s.brand, runId);
    expect(run).toMatchObject({ state: 'failed_retryable', counts: { asked: 3, pictures: 1 } });
    expect(run.error).toContain("of this month's AI budget is left");
    expect(await pictures(s, d.id)).toHaveLength(1);
  });

  it('makes a picked picture one asset with a generated source and the model licence, and the slide then says it is AI-generated', async () => {
    const { s, d } = await drafted();
    const run = await wait(s.brand, (await startPictures(s.brand, d.id, 0, 3, s.facts)).runId);
    const [p] = await pictures(s, d.id);
    const asset = await withBrand(s.brand, (tx) => pictureAsset(tx, s.brand, d.id, p!.id));
    expect(asset).toMatchObject({ kind: 'photo', variant: 'generated', licensed: true, rights: { licence: 'Test picture', commercialUse: true } });
    expect(asset.source).toMatchObject({ kind: 'upload', meta: { status: 'ready', generated: { provider: 'mock', model: 'mock', pictureId: p!.id, runId: run.id } } });
    expect(String(asset.source.meta.filename)).toMatch(/\.png$/);
    expect((await withBrand(s.brand, (tx) => pictureAsset(tx, s.brand, d.id, p!.id))).id).toBe(asset.id);
    expect((await pictures(s, d.id)).find((x) => x.id === p!.id)!.assetId).toBe(asset.id);
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, { slides: [{ headline: 'Pashmina', picture: BRIEF, photoAssetId: asset.id }] }, s.facts));
    const v = await withBrand(s.brand, (tx) => getDraft(tx, s.brand, d.id, s.facts));
    expect(v.findings.filter((f) => f.check === 'ai_picture')).toEqual([{ check: 'ai_picture', blocking: false, where: 'slide 1', message: 'Slide 1 has an AI-generated picture' }]);
    expect(v.findings.filter((f) => f.check === 'no_rights')).toEqual([]);
  });

  it('refuses to make an asset of a picture whose slide no longer exists', async () => {
    const { s, d } = await drafted({ formats: ['carousel'], slides: [{ headline: 'One', picture: BRIEF }, { headline: 'Two', picture: BRIEF }, { headline: 'Three', picture: BRIEF }] });
    await wait(s.brand, (await startPictures(s.brand, d.id, 2, 1, s.facts)).runId);
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, { slides: [{ headline: 'One' }, { headline: 'Two' }] }, s.facts));
    const [p] = await pictures(s, d.id);
    await expect(withBrand(s.brand, (tx) => pictureAsset(tx, s.brand, d.id, p!.id))).rejects.toThrow('no longer exists');
  });

  it('pictures follow their slide when an earlier slide is removed, and leave every slide when nothing says where they went', async () => {
    const three = [{ headline: 'One', picture: 'A loom' }, { headline: 'Two', picture: 'Tea gardens' }, { headline: 'Three', picture: 'A river' }];
    const { s, d } = await drafted({ formats: ['carousel'], slides: three });
    await wait(s.brand, (await startPictures(s.brand, d.id, 1, 1, s.facts)).runId);
    await wait(s.brand, (await startPictures(s.brand, d.id, 2, 1, s.facts)).runId);
    const madeFor = new Map((await pictures(s, d.id)).map((p) => [p.slide, p.id]));
    // The editor says where each kept slide was in the version it started from; slide 1 is removed.
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, { slides: [{ ...three[1]!, from: 1 }, { ...three[2]!, from: 2 }] }, s.facts));
    const after = new Map((await pictures(s, d.id)).map((p) => [p.id, p.slide]));
    expect(after.get(madeFor.get(1)!)).toBe(0);
    expect(after.get(madeFor.get(2)!)).toBe(1);
    expect((await withBrand(s.brand, (tx) => getDraft(tx, s.brand, d.id, s.facts))).content.slides[0]).not.toHaveProperty('from');
    // A save that changes the slide count and gives no positions: no picture can be placed for sure, so none is.
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, { slides: [{ headline: 'New first' }, three[1]!, three[2]!] }, s.facts));
    expect((await pictures(s, d.id)).map((p) => p.slide)).toEqual([null, null]);
    await expect(withBrand(s.brand, (tx) => pictureAsset(tx, s.brand, d.id, madeFor.get(1)!))).rejects.toThrow('no longer');
  });

  it('refuses to move slides while pictures are being made for the draft', async () => {
    const three = [{ headline: 'One', picture: 'A loom' }, { headline: 'Two', picture: 'Tea gardens' }, { headline: 'Three', picture: 'A river' }];
    const { s, d } = await drafted({ formats: ['carousel'], slides: three });
    await t.adminQuery(
      `insert into studio_runs (tenant_id, brand_id, kind, targets, state, counts) select tenant_id, id, 'picture', $2, 'running', '{"slide":2}' from brands where id = $1`,
      [s.brand, JSON.stringify([d.id])],
    );
    const remove = { slides: [{ ...three[1]!, from: 1 }, { ...three[2]!, from: 2 }] };
    await expect(withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, remove, s.facts))).rejects.toThrow('wait for that run');
    // Text edits that keep every slide in its place are fine.
    await withBrand(s.brand, (tx) => editDraft(tx, s.brand, d.id, { slides: three.map((x, i) => ({ ...x, headline: `${x.headline}!`, from: i })) }, s.facts));
  });

  it('a cancel that lands while the run is starting stops it before any paid call', async () => {
    const { s, d } = await drafted();
    const start = DBOS.startWorkflow.bind(DBOS);
    let runId = '';
    const spy = vi.spyOn(DBOS, 'startWorkflow').mockImplementationOnce(((fn: never, o: { workflowID: string }) => async (...args: unknown[]) => {
      runId = o.workflowID;
      await cancelRun(s.brand, runId); // the owner's cancel arrives between the run row and the workflow
      return (start(fn as never, o as never) as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as never);
    try {
      await startPictures(s.brand, d.id, 0, 3, s.facts);
    } finally {
      spy.mockRestore();
    }
    await DBOS.retrieveWorkflow(runId).getResult().catch(() => undefined);
    expect(await withBrand(s.brand, (tx) => getRun(tx, s.brand, runId))).toMatchObject({ state: 'cancelled' });
    expect(mockImages.calls).toEqual([]);
    expect(await pictures(s, d.id)).toHaveLength(0);
  });

  it('a call replayed after a crash is not paid for again or stored twice', async () => {
    const { s, d } = await drafted();
    const run = await wait(s.brand, (await startPictures(s.brand, d.id, 0, 3, s.facts)).runId);
    await t.adminQuery(`update studio_runs set state = 'running' where id = $1`, [run.id]);
    const before = mockImages.calls.length;
    await makePictures(s.brand, run.id, d.id, 0, 3, undefined, 0, 'wf-x:0');
    const replay = makePictures(s.brand, run.id, d.id, 0, 3, undefined, 0, 'wf-x:0');
    await expect(replay).rejects.toBeInstanceOf(AiError);
    await expect(makePictures(s.brand, run.id, d.id, 0, 3, undefined, 0, 'wf-x:0')).rejects.toThrow('interrupted');
    expect(mockImages.calls.length - before).toBe(1);
    expect(await pictures(s, d.id)).toHaveLength(6);
    expect((await withBrand(s.brand, (tx) => getRun(tx, s.brand, run.id))).counts.pictures).toBe(6);
  });

  it('answers 503 when IMAGE_MODEL is unset, after the brand check', async () => {
    const { s, d } = await drafted();
    const other = await t.makeBrand();
    config.IMAGE_MODEL = undefined;
    await expect(estimatePictures(other, d.id, 0, 3)).rejects.toBeInstanceOf(NotFoundError);
    await expect(estimatePictures(s.brand, d.id, 0, 3)).rejects.toBeInstanceOf(ImagesUnavailable);
  });
});
