import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { withBrand } from '../../db/tenant.ts';
import { setSettings as setPlanSettings } from '../plan/index.ts';
import { approve, bulkApprove, recordView, reject, requestChanges, validApproval, destinations } from './decisions.ts';
import { comparison, preview, queue } from './queue.ts';
import { setPaused, setSettings } from './settings.ts';
import { approvedHash, content, DEST, fact, fakeStudio, fakeTenant, hashOf, fakeDestinations } from './studio.fake.ts';
import type { ReadyDraft, StudioReads } from './studio.ts';

let t: TestDb;
beforeAll(async () => {
  Object.assign(destinations, fakeDestinations);
  t = await testDb();
  fakeTenant.id = t.tenantId;
});
afterAll(() => t.close());

const studio = fakeStudio();
const F1 = randomUUID();
const facts = [fact(F1)];
const NOTE = 'Checked the claim with the pharmacist today.';
const ok = (b: string, d: ReadyDraft, reviewNote?: string) => withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST, reviewNote }, facts, studio.reads));
const gate = (b: string, d: { id: string }, f = facts) => withBrand(b, (tx) => validApproval(tx, b, d.id, f, studio.reads));
const view = (b: string, d: ReadyDraft) => withBrand(b, (tx) => recordView(tx, b, d.id, d.currentVersion, hashOf(d)));
const bulk = (b: string, ds: ReadyDraft[]) => withBrand(b, (tx) => bulkApprove(tx, b, ds.map((d) => ({ draftId: d.id, payloadHash: hashOf(d), ...DEST })), facts, studio.reads));
const stored = async (b: string) => (await t.adminQuery(`select count(*)::int as n from approvals where brand_id = $1`, [b]))[0].n as number;
const risky = { content: content('Results guaranteed in a week.') };
const no = (b: string, d: ReadyDraft, reason = 'Withdrawn: the photo is wrong') =>
  withBrand(b, (tx) => reject(tx, b, { draftId: d.id, payloadHash: hashOf(d), reason }, facts, studio.reads));
// The owner role may update; the app role may not. Moves an approval's expiry into the past.
const expire = (id: string) => t.adminQuery(`update approvals set expires_at = now() - interval '1 second' where id = $1`, [id]);
const state = async (b: string, d: ReadyDraft) => (await withBrand(b, (tx) => preview(tx, b, d.id, facts, studio.reads, { record: false }))).state;
const blocking = [{ check: 'prohibited_word', blocking: true, where: 'caption en', message: 'Uses "miracle"' }];
const sameVersion = { currentVersion: 1, status: 'ready' as const, readyVersion: 1 };
const pharmacy = [...facts, fact(randomUUID(), { section: 'identity', subjectType: 'brand', field: 'industry', value: 'Pharmacy', unit: null })];

/**
 * Two approvals and a rejection of one draft at the same instant: Studio answers all three together, so each reads the
 * same latest decision and takes the same seq. Exactly one is stored; the others are refused by the unique index.
 */
async function race(b: string, d: ReadyDraft) {
  let held: (() => void)[] = [];
  const together: StudioReads = {
    ...studio.reads,
    async getDraft(...a) {
      await new Promise<void>((go) => {
        held.push(go);
        if (held.length === 3) for (const g of held.splice(0)) g();
      });
      return studio.reads.getDraft(...a);
    },
  };
  const results = await Promise.allSettled([
    withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST }, facts, together)),
    withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST }, facts, together)),
    withBrand(b, (tx) => reject(tx, b, { draftId: d.id, payloadHash: hashOf(d), reason: 'No' }, facts, together)),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const r of results.filter((x) => x.status === 'rejected')) expect(String((r as PromiseRejectedResult).reason)).toMatch(/same moment/);
}

describe('approve decisions', () => {
  it('refuses a stale hash; with the current one stores one approval with its risk, expiry and an audit event carrying version and hash', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b, { currentVersion: 2, readyVersion: 2, content: content('Only Rs 4,500 this week.') });
    await expect(withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: '0'.repeat(64), ...DEST }, facts, studio.reads))).rejects.toThrow('changed since you opened it');
    expect(await stored(b)).toBe(0);

    const before = Date.now();
    const a = await ok(b, d);
    expect(a).toMatchObject({ objectId: d.id, objectVersion: 2, payloadHash: approvedHash(d), decision: 'approved', risk: 'medium', decidedBy: 'operator', bulkId: null });
    const days = (a.expiresAt!.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(13.99);
    expect(days).toBeLessThan(14.01);
    expect(await t.adminQuery(`select object_version, reason from audit_events where brand_id = $1 and action = 'approve.approved'`, [b]))
      .toEqual([{ object_version: 2, reason: `payload ${approvedHash(d)}` }]);
    expect(await gate(b, d)).toMatchObject({ id: a.id });
    expect(await stored(b)).toBe(1);
  });

  it('refuses a draft that is not ready, blocked, citing an unapproved fact, or already decided at this version', async () => {
    const b = await t.makeBrand();
    const notReady = studio.put(b, { status: 'draft', readyVersion: null });
    await expect(withBrand(b, (tx) => approve(tx, b, { draftId: notReady.id, payloadHash: 'a'.repeat(64), ...DEST }, facts, studio.reads))).rejects.toThrow('not ready');
    const blocked = studio.put(b, { findings: [{ check: 'too_long', blocking: true, where: 'caption en', message: 'Too long for x' }] });
    await expect(ok(b, blocked)).rejects.toThrow(/blocked: Too long/);
    await expect(ok(b, studio.put(b, { factIds: [randomUUID()] }))).rejects.toThrow(/fact is not approved/);
    await expect(ok(b, studio.put(b, { assetIds: [randomUUID()] }))).rejects.toThrow(/no rights/);

    const d = studio.put(b);
    await no(b, d, 'Wrong photo');
    await expect(no(b, d, 'Still wrong')).rejects.toThrow(/already rejected/);
    await expect(no(b, d, '  ​ ')).rejects.toThrow(/needs a reason/);
    expect(await stored(b)).toBe(1);
  });

  it('(AT-013) makes validApproval return null once Studio returns the draft at a new version, ready or not', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await ok(b, d);
    expect(await gate(b, d)).not.toBeNull();
    studio.edit(b, d.id, { content: content('Warm shawls.') });
    expect(await gate(b, d)).toBeNull();
    studio.edit(b, d.id, { status: 'ready', currentVersion: 2, readyVersion: 2 });
    expect(await gate(b, d)).toBeNull();
  });

  it('makes validApproval return null when the files change at the same version', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await ok(b, d);
    studio.edit(b, d.id, { currentVersion: 1, status: 'ready', readyVersion: 1, renders: [{ ...d.renders[0]!, sha256: 'b'.repeat(64) }] });
    expect(await gate(b, d)).toBeNull();
  });

  it('makes validApproval return null when a cited fact is missing from facts or has expired', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b, { factIds: [F1] });
    await ok(b, d);
    expect(await gate(b, d)).not.toBeNull();
    expect(await gate(b, d, [])).toBeNull();
    expect(await gate(b, d, [fact(F1, { expiresAt: new Date(Date.now() - 1000).toISOString() })])).toBeNull();
  });

  it('caps the expiry at the earliest cited fact expiry and asset rights expiry, and drops the approval when rights go', async () => {
    const b = await t.makeBrand();
    const [src] = await t.adminQuery(
      `insert into sources (tenant_id, brand_id, kind, uri, mime, checksum, object_key, trust) values ($1, $2, 'upload', 'x', 'image/png', 'c', 'k', 'owner') returning id`,
      [t.tenantId, b],
    );
    const rightsUntil = new Date(Date.now() + 3 * 86_400_000);
    const [asset] = await t.adminQuery(`insert into assets (tenant_id, brand_id, source_id, kind, rights) values ($1, $2, $3, 'photo', $4) returning id`,
      [t.tenantId, b, src.id, JSON.stringify({ licence: 'Owned', expiresAt: rightsUntil.toISOString() })]);
    const factUntil = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const d = studio.put(b, { factIds: [F1], assetIds: [asset.id] });
    const a = await withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST }, [fact(F1, { expiresAt: factUntil })], studio.reads));
    expect(a.expiresAt).toEqual(rightsUntil);
    expect(await gate(b, d)).not.toBeNull();
    await t.adminQuery(`update assets set rights = '{}' where id = $1`, [asset.id]);
    expect(await gate(b, d)).toBeNull();
  });

  it('drops the approval when a cited asset licence ends, or the asset is archived', async () => {
    const b = await t.makeBrand();
    const [src] = await t.adminQuery(
      `insert into sources (tenant_id, brand_id, kind, uri, mime, checksum, object_key, trust) values ($1, $2, 'upload', 'x', 'image/png', 'c', 'k', 'owner') returning id`,
      [t.tenantId, b],
    );
    const [asset] = await t.adminQuery(`insert into assets (tenant_id, brand_id, source_id, kind, rights) values ($1, $2, $3, 'photo', $4) returning id`,
      [t.tenantId, b, src.id, JSON.stringify({ licence: 'Stock licence', expiresAt: new Date(Date.now() + 86_400_000).toISOString() })]);
    const d = studio.put(b, { factIds: [F1], assetIds: [asset.id] });
    await ok(b, d);
    expect(await gate(b, d)).not.toBeNull();
    expect(await state(b, d)).toBe('approved');
    await t.adminQuery(`update assets set rights = jsonb_set(rights, '{expiresAt}', to_jsonb((now() - interval '1 minute')::text)) where id = $1`, [asset.id]);
    expect(await gate(b, d)).toBeNull();
    expect(await state(b, d)).toBe('invalid');
    await t.adminQuery(`update assets set rights = jsonb_set(rights, '{expiresAt}', to_jsonb((now() + interval '1 day')::text)) where id = $1`, [asset.id]);
    expect(await gate(b, d)).not.toBeNull();
    await t.adminQuery(`update assets set archived_at = now() where id = $1`, [asset.id]);
    expect(await gate(b, d)).toBeNull();
  });

  it('(review focus 1) stores one decision when two approvals of one draft race; the other is refused', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await race(b, d);
    expect(await stored(b)).toBe(1);
  });

  it('renews an approval once it has expired, with every check run again, and refuses to renew one that is still valid', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const first = await ok(b, d);
    await expect(ok(b, d)).rejects.toThrow(/already approved/); // nothing to renew
    await withBrand(b, (tx) => setPaused(tx, b, true, 'Checking the week'));
    await expect(ok(b, d)).rejects.toThrow(/already approved/); // paused, not expired: resuming is the remedy
    await withBrand(b, (tx) => setPaused(tx, b, false, 'Checked'));
    expect(await stored(b)).toBe(1);

    await expire(first.id);
    expect(await state(b, d)).toBe('expired');
    expect(await gate(b, d)).toBeNull();
    // Today's findings and risk apply to the renewal.
    studio.edit(b, d.id, { ...sameVersion, findings: blocking });
    await expect(ok(b, d)).rejects.toThrow(/blocked/);
    studio.edit(b, d.id, { ...sameVersion, findings: [] });
    await expect(withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST }, pharmacy, studio.reads))).rejects.toThrow(/high risk/);
    expect(await stored(b)).toBe(1);

    const renewed = await ok(b, d);
    expect(renewed).toMatchObject({ objectVersion: 1, seq: 2, decision: 'approved' });
    expect(renewed.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
    expect(await gate(b, d)).toMatchObject({ id: renewed.id });
    expect(await state(b, d)).toBe('approved');
  });

  it('renews an approval made invalid at the same version, against the new payload only', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await ok(b, d);
    const rerendered = studio.edit(b, d.id, { ...sameVersion, renders: [{ ...d.renders[0]!, sha256: 'b'.repeat(64) }] });
    expect(await state(b, d)).toBe('invalid');
    await expect(ok(b, d)).rejects.toThrow(/changed since you opened it/);
    expect(await ok(b, rerendered)).toMatchObject({ seq: 2, payloadHash: approvedHash(rerendered) });
    expect(await gate(b, d)).not.toBeNull();
  });

  it('withdraws an approval with a reject, after which the gate returns nothing and an approve is allowed again with every check', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await ok(b, d);
    await expect(no(b, d, '   ')).rejects.toThrow(/needs a reason/);
    expect(await no(b, d)).toMatchObject({ decision: 'rejected', seq: 2, reason: 'Withdrawn: the photo is wrong' });
    expect(await gate(b, d)).toBeNull();
    expect(await state(b, d)).toBe('rejected');

    studio.edit(b, d.id, { ...sameVersion, findings: blocking });
    await expect(ok(b, d)).rejects.toThrow(/blocked/);
    studio.edit(b, d.id, { ...sameVersion, findings: [] });
    expect(await ok(b, d)).toMatchObject({ decision: 'approved', seq: 3 });
    expect(await gate(b, d)).not.toBeNull();
    expect(await stored(b)).toBe(3);
  });

  it('stores one decision when two renewals of an expired approval race', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await expire((await ok(b, d)).id);
    await race(b, d);
    expect(await stored(b)).toBe(2);
  });

  it('refuses a high-risk draft without a long enough note, accepts it with one, and refuses it in a bulk approval', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b, risky);
    for (const note of [undefined, '', 'Looks fine to me ok', `   short note   ${'​'.repeat(20)}`, ' '.repeat(30), `Looks fine${'️'.repeat(20)}`])
      await expect(ok(b, d, note)).rejects.toThrow(/review note of at least 20/);
    const e = studio.put(b, risky);
    await view(b, e);
    await expect(bulk(b, [e])).rejects.toThrow(/high risk/);
    expect(await stored(b)).toBe(0);
    expect(await ok(b, d, NOTE)).toMatchObject({ risk: 'high', reviewNote: NOTE });
  });

  it('drops a bulk or note-less approval once the unchanged draft turns high risk, until it is renewed on its own with a note', async () => {
    const b = await t.makeBrand();
    const [x, y, single] = [studio.put(b), studio.put(b), studio.put(b)];
    for (const d of [x, y]) await view(b, d);
    await bulk(b, [x, y]);
    await ok(b, single);
    for (const d of [x, single]) {
      expect(await gate(b, d)).not.toBeNull();
      expect(await gate(b, d, pharmacy)).toBeNull(); // the brand's industry is now known to be regulated
    }
    const renewed = await withBrand(b, (tx) => approve(tx, b, { draftId: single.id, payloadHash: hashOf(single), ...DEST, reviewNote: NOTE }, pharmacy, studio.reads));
    expect(await gate(b, single, pharmacy)).toMatchObject({ id: renewed.id });
  });

  it('treats a regulated industry fact as high risk', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const withIndustry = [...facts, fact(randomUUID(), { section: 'identity', subjectType: 'brand', field: 'industry', value: 'Pharmacy', unit: null })];
    await expect(withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST }, withIndustry, studio.reads))).rejects.toThrow(/high risk/);
  });

  it('bulk-approves viewed items of one channel, risk and week with one bulk id, and refuses any mix, storing nothing', async () => {
    const b = await t.makeBrand();
    const mk = (over: Partial<ReadyDraft> = {}) => studio.put(b, over);
    const [x, y] = [mk({ day: '2026-11-29' }), mk({ day: '2026-12-05' })]; // Sunday and Saturday of one week
    const otherChannel = mk({ channel: 'instagram' });
    const medium = mk({ content: content('Only Rs 4,500.') });
    const nextWeek = mk({ day: '2026-12-06' });
    const unseen = mk();
    for (const d of [x, y, otherChannel, medium, nextWeek]) await view(b, d);

    await expect(bulk(b, [x, otherChannel])).rejects.toThrow(/one channel/);
    await expect(bulk(b, [x, medium])).rejects.toThrow(/one risk/);
    await expect(bulk(b, [x, nextWeek])).rejects.toThrow(/one week/);
    await expect(bulk(b, [x, unseen])).rejects.toThrow(new RegExp(`${unseen.id}: open its preview first`));
    await expect(bulk(b, [x, x])).rejects.toThrow(/twice/);
    await expect(withBrand(b, (tx) => bulkApprove(tx, b, [{ draftId: x.id, payloadHash: hashOf(x), ...DEST }, { draftId: y.id, payloadHash: '0'.repeat(64), ...DEST }], facts, studio.reads)))
      .rejects.toThrow(new RegExp(`${y.id}: changed since you opened it`));
    expect(await stored(b)).toBe(0);

    // A view of an earlier set of files does not count once Studio re-renders the version.
    const rerendered = mk();
    await view(b, rerendered);
    studio.edit(b, rerendered.id, { currentVersion: 1, status: 'ready', readyVersion: 1, renders: [] });
    const now = (await withBrand(b, (tx) => studio.reads.getDraft(tx, b, rerendered.id, facts)))!;
    await expect(bulk(b, [x, now])).rejects.toThrow(/open its preview first/);
    expect(await stored(b)).toBe(0);

    const done = await bulk(b, [x, y]);
    expect(done).toHaveLength(2);
    expect(done[0]!.bulkId).toBeTruthy();
    expect(done[1]!.bulkId).toBe(done[0]!.bulkId);
    expect(await gate(b, y)).not.toBeNull();
    // A second bulk including an approved item fails as a whole.
    await view(b, unseen);
    await expect(bulk(b, [unseen, x])).rejects.toThrow(/already approved/);
    expect(await stored(b)).toBe(2);
  });

  it('uses the brand plan week for the one-week rule', async () => {
    const b = await t.makeBrand();
    await withBrand(b, (tx) => setPlanSettings(tx, b, { channels: [], pillars: [], weekStarts: 1 }));
    const sun = studio.put(b, { day: '2026-11-29' });
    const mon = studio.put(b, { day: '2026-11-30' });
    for (const d of [sun, mon]) await view(b, d);
    await expect(bulk(b, [sun, mon])).rejects.toThrow(/one week/);
  });

  it("(review focus 4) stores an approval given while paused, which the gate returns only after resuming", async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await withBrand(b, (tx) => setPaused(tx, b, true, 'Flood news this week'));
    const a = await ok(b, d);
    expect(await stored(b)).toBe(1);
    expect(await gate(b, d)).toBeNull();
    await withBrand(b, (tx) => setPaused(tx, b, false, 'Back to normal'));
    expect(await gate(b, d)).toMatchObject({ id: a.id });
  });

  it('honours the brand validity days and refuses brand B drafts through brand A', async () => {
    const a = await t.makeBrand();
    const b = await t.makeBrand();
    await withBrand(a, (tx) => setSettings(tx, a, { maxAgeDays: 1, approvers: [] }));
    const mine = studio.put(a);
    const ap = await ok(a, mine);
    expect(ap.expiresAt!.getTime() - ap.decidedAt.getTime()).toBe(86_400_000);

    const theirs = studio.put(b);
    await expect(ok(a, theirs)).rejects.toThrow(/not found/);
    await expect(withBrand(a, (tx) => bulkApprove(tx, a, [{ draftId: theirs.id, payloadHash: hashOf(theirs), ...DEST }], facts, studio.reads))).rejects.toThrow(/not found/);
    await ok(b, theirs);
    expect(await gate(a, theirs)).toBeNull();
    expect(await gate(b, theirs)).not.toBeNull();
    expect(await gate(a, { id: 'not-a-uuid' })).toBeNull();
  });
});

const CH2 = '22222222-2222-4222-8222-222222222222';
const asked = (b: string, d: ReadyDraft, note = 'The price is wrong: it is Rs 4,200 now') =>
  withBrand(b, (tx) => requestChanges(tx, b, { draftId: d.id, payloadHash: hashOf(d), note }, facts, studio.reads));
const gateAt = (b: string, d: { id: string }, dest: { channelId: string; scheduledAt: string | Date }) =>
  withBrand(b, (tx) => validApproval(tx, b, d.id, facts, studio.reads, dest));

describe('an approval is for one account and one instant', () => {
  it('passes the gate only for the account and the exact time it was given for', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const a = await ok(b, d);
    expect(a).toMatchObject({ channelId: DEST.channelId, scheduledAt: new Date(DEST.scheduledAt) });
    expect(await gateAt(b, d, DEST)).toMatchObject({ id: a.id });
    expect(await gateAt(b, d, { channelId: DEST.channelId.toUpperCase(), scheduledAt: new Date(DEST.scheduledAt) })).toMatchObject({ id: a.id });
    expect(await gateAt(b, d, { ...DEST, channelId: CH2 })).toBeNull();
    // Moved by one minute, and by hours within the same day: both are another time.
    expect(await gateAt(b, d, { ...DEST, scheduledAt: new Date(Date.parse(DEST.scheduledAt) + 60_000) })).toBeNull();
    expect(await gateAt(b, d, { ...DEST, scheduledAt: new Date(Date.parse(DEST.scheduledAt) + 3 * 3_600_000) })).toBeNull();
    expect(await gate(b, d)).not.toBeNull(); // asked without a destination, as the screens do
  });

  it('covers no destination when the approval row has none (an approval from before it was bound)', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const a = await ok(b, d);
    await t.adminQuery(`update approvals set channel_id = null, scheduled_at = null, payload_hash = $2 where id = $1`, [a.id, hashOf(d)]);
    expect(await gate(b, d)).not.toBeNull();
    expect(await gateAt(b, d, DEST)).toBeNull();
  });

  it('is invalid when the stored account or time is changed behind its back', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const a = await ok(b, d);
    await t.adminQuery(`update approvals set scheduled_at = scheduled_at + interval '1 hour' where id = $1`, [a.id]);
    expect(await state(b, d)).toBe('invalid');
    expect(await gate(b, d)).toBeNull();
  });

  it('needs a real channel id and time, and a time the approval outlasts', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const go = (over: object) => withBrand(b, (tx) => approve(tx, b, { draftId: d.id, payloadHash: hashOf(d), ...DEST, ...over }, facts, studio.reads));
    await expect(go({ channelId: 'abc' })).rejects.toThrow(/channel id/);
    await expect(go({ scheduledAt: 'soon' })).rejects.toThrow(/date and time/);
    await expect(go({ scheduledAt: new Date(Date.now() + 40 * 86_400_000).toISOString() })).rejects.toThrow(/expire before that time/);
    expect(await stored(b)).toBe(0);
  });

  it('binds every item of a bulk approval to its own destination', async () => {
    const b = await t.makeBrand();
    const [d1, d2] = [studio.put(b), studio.put(b)];
    await view(b, d1);
    await view(b, d2);
    const items = [{ d: d1, ...DEST }, { d: d2, channelId: CH2, scheduledAt: DEST.scheduledAt }];
    const done = await withBrand(b, (tx) => bulkApprove(tx, b, items.map((i) => ({ draftId: i.d.id, payloadHash: hashOf(i.d), channelId: i.channelId, scheduledAt: i.scheduledAt })), facts, studio.reads));
    expect(done.map((a) => a.channelId)).toEqual([DEST.channelId, CH2]);
    expect(await gateAt(b, d2, { ...DEST, channelId: DEST.channelId })).toBeNull();
    expect(await gateAt(b, d2, { ...DEST, channelId: CH2 })).not.toBeNull();
  });
});

describe('request changes', () => {
  it('sends a ready draft back to draft at the same version with the note, an audit row and a decision on record', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await ok(b, d);
    const c = await asked(b, d);
    expect(c).toMatchObject({ decision: 'changes_requested', reason: 'The price is wrong: it is Rs 4,200 now', objectVersion: 1, seq: 2, expiresAt: null, channelId: null });
    const p = await withBrand(b, (tx) => preview(tx, b, d.id, facts, studio.reads, { record: false }));
    expect(p).toMatchObject({ state: 'changes_requested', stateReason: 'The price is wrong: it is Rs 4,200 now', draft: { status: 'draft', canApprove: false, canRequestChanges: false } });
    expect(p.history.map((h) => h.decision)).toEqual(['changes_requested', 'approved']);
    expect(await gate(b, d)).toBeNull(); // the earlier approval no longer opens the gate
    const rows = await t.adminQuery(`select action, reason from audit_events where brand_id = $1 and action = 'approve.changes_requested'`, [b]);
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toContain('The price is wrong');
  });

  it('is not a rejection: the same version can be approved again once it is ready again', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await asked(b, d);
    const again = studio.edit(b, d.id, { currentVersion: 1, status: 'ready', readyVersion: 1 });
    expect(await state(b, again)).toBe('waiting'); // ready again: it is back in the queue for a decision
    expect(await ok(b, again)).toMatchObject({ decision: 'approved', seq: 2 });
    expect(await gate(b, again)).not.toBeNull();
  });

  it('refuses without a note, on a stale hash, on a draft that is not ready, and on a rejected version', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await expect(asked(b, d, '   ')).rejects.toThrow(/needs a note/);
    await expect(asked(b, d, '\u200b')).rejects.toThrow(/needs a note/);
    await expect(withBrand(b, (tx) => requestChanges(tx, b, { draftId: d.id, payloadHash: '0'.repeat(64), note: 'x' }, facts, studio.reads))).rejects.toThrow('changed since you opened it');
    await no(b, d);
    await expect(asked(b, d)).rejects.toThrow(/already rejected/);
    const edited = studio.edit(b, d.id);
    await expect(asked(b, edited)).rejects.toThrow(/not ready/);
    expect(await stored(b)).toBe(1);
  });

  it('counts in the queue summary and keeps the item in the queue', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    await asked(b, d);
    const q = await withBrand(b, (tx) => queue(tx, b, facts, studio.reads));
    expect(q.summary.counts.changes_requested).toBe(1);
    expect(q.items[0]).toMatchObject({ state: 'changes_requested', latest: { decision: 'changes_requested' } });
  });
});

describe('the queue and the preview', () => {
  it('shows when an approval given now would expire, and a banner data point once a newer version voids an approval', async () => {
    const b = await t.makeBrand();
    const d = studio.put(b);
    const q = await withBrand(b, (tx) => queue(tx, b, facts, studio.reads));
    expect(Date.parse(q.items[0]!.draft!.expiresIfApproved!) - Date.now()).toBeGreaterThan(13.9 * 86_400_000);
    await ok(b, d);
    expect((await withBrand(b, (tx) => preview(tx, b, d.id, facts, studio.reads, { record: false }))).voidedApproval).toBeNull();
    const v2 = studio.edit(b, d.id, { status: 'ready', readyVersion: 2 });
    const p = await withBrand(b, (tx) => preview(tx, b, d.id, facts, studio.reads, { record: false }));
    expect(p).toMatchObject({ state: 'waiting', voidedApproval: { approvedVersion: 1, currentVersion: 2 } });
    await ok(b, v2);
    expect((await withBrand(b, (tx) => preview(tx, b, d.id, facts, studio.reads, { record: false }))).voidedApproval).toBeNull();
  });

  it('compares the current version with the one before: copy rows and the facts it cites', async () => {
    const b = await t.makeBrand();
    const F2 = randomUUID();
    const d = studio.put(b, { content: content('Only Rs 4,500 this week.'), factIds: [F1] });
    const v2 = studio.edit(b, d.id, { status: 'ready', readyVersion: 2, content: content('Only Rs 4,200 this week.'), factIds: [F2] });
    const c = await withBrand(b, (tx) => comparison(tx, b, v2.id, [...facts, fact(F2, { field: 'price_2' })], studio.reads));
    expect(c).toMatchObject({ version: 2, previousVersion: 1 });
    expect(c.rows.find((r) => r.where === 'caption (en)')).toEqual({ where: 'caption (en)', status: 'changed', before: 'Only Rs 4,500 this week.', after: 'Only Rs 4,200 this week.' });
    expect(c.rows.find((r) => r.where === 'call to action (en)')).toMatchObject({ status: 'same' });
    expect(c.facts).toEqual([{ id: F1, label: 'Shawl: price 4500 NPR', status: 'removed' }, { id: F2, label: 'Shawl: price_2 4500 NPR', status: 'added' }]);
    expect(c.changed).toBe(3);
    const first = await withBrand(b, (tx) => comparison(tx, b, studio.put(b).id, facts, studio.reads));
    expect(first).toMatchObject({ previousVersion: null });
    expect(first.rows.every((r) => r.status === 'added')).toBe(true);
  });
});
