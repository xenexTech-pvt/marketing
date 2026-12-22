import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { requiredRole } from '../../auth/permissions.ts';
import type { Mail } from '../../auth/mailer.ts';
import { journeyEnrolments, journeySends } from '../../db/schema/journeys.ts';
import { withBrand } from '../../db/tenant.ts';
import { createApp } from '../../test-app.ts';
import { startEnrolment } from '../../workflows/journey-run.ts';
import { FakeContacts, testContacts } from './contacts.ts';
import { advanceEnrolment, scanAll } from './run.ts';
import { NotSentError, testDeps } from './send.ts';

let t: TestDb;
let stop: () => Promise<void>;
const app = createApp();
const contacts = new FakeContacts();
// 05:00 UTC tomorrow, 10:45 in Kathmandu: always after the real clock, which stamps when a journey starts.
const DAY = new Date(`${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T05:00:00Z`);
let now = DAY;
let mails: Mail[] = [];
let mailError: unknown = null;

beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
  testContacts.current = contacts;
});
afterAll(async () => {
  delete testContacts.current;
  delete testDeps.current;
  await stop();
  await t.close();
});
beforeEach(() => {
  contacts.contacts.clear();
  contacts.optedOut = [];
  mails = [];
  mailError = null;
  now = DAY;
  testDeps.current = {
    contacts, now: () => now,
    mail: async (m) => {
      if (mailError) throw mailError;
      mails.push(m);
    },
  };
});
afterEach(() => undefined);

const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
};
const trigger = { type: 'stage', stage: 'Enquiry' } as const;

/** A brand with a welcome journey whose waits are zero, its email approved and the journey started. */
async function started(o: { steps?: unknown[]; cap?: number; quiet?: [number, number] } = {}) {
  const brand = await t.makeBrand();
  const p = `/brands/${brand}`;
  await call('PUT', `${p}/approve/settings`, { ownerSelfApprove: true, maxAgeDays: 14, approvers: [] });
  const j = (await call('POST', `${p}/journeys`, { name: 'Welcome', trigger })).body;
  const tpl = j.templates[0];
  const steps = o.steps ?? [{ id: 'w', kind: 'wait', minutes: 0 }, { id: 'm1', kind: 'message', templateId: tpl.id }, { id: 'b', kind: 'branch', condition: { kind: 'replied' }, ifTrue: 'exit', ifFalse: 'continue' }];
  const put = await call('PUT', `${p}/journeys/${j.id}`, { steps, capMax: o.cap ?? 2, ...(o.quiet ? { quietStart: o.quiet[0], quietEnd: o.quiet[1] } : {}) });
  expect(put.status, put.text).toBe(200);
  const detail = (await call('GET', `${p}/journeys/${j.id}`)).body;
  const ap = await call('POST', `${p}/journeys/${j.id}/templates/${tpl.id}/approve`, { version: detail.templates[0].version, payloadHash: detail.templates[0].payloadHash });
  expect(ap.status, ap.text).toBe(200);
  return { brand, p, id: j.id as string, tpl, started: () => call('POST', `${p}/journeys/${j.id}/start`) };
}
const enrol = async (brand: string, journeyId: string, cid: string) =>
  (await withBrand(brand, (tx) => tx.insert(journeyEnrolments).values({ brandId: brand, journeyId, contactId: cid, enrolledAt: now }).returning()))[0]!;
const enrolment = (brand: string, id: string) => withBrand(brand, async (tx) => (await tx.select().from(journeyEnrolments).where(eq(journeyEnrolments.id, id)))[0]!);
const sends = (brand: string, id: string) => withBrand(brand, (tx) => tx.select().from(journeySends).where(and(eq(journeySends.enrolmentId, id))));
const run = async (brand: string, id: string) => {
  for (let i = 0; i < 20; i++) if ((await advanceEnrolment(brand, id)).done) return;
};

describe('journeys: from template to a started journey', () => {
  it('starts paused, needs an approved email and a consent record, and only an Approver starts it', async () => {
    const brand = await t.makeBrand();
    const p = `/brands/${brand}`;
    await call('PUT', `${p}/approve/settings`, { ownerSelfApprove: true, maxAgeDays: 14, approvers: [] });
    const j = (await call('POST', `${p}/journeys`, { name: 'Welcome', trigger })).body;
    expect(j).toMatchObject({ state: 'paused', steps: [{ kind: 'wait' }, { kind: 'message' }, { kind: 'wait' }, { kind: 'branch' }] });
    expect(j.templates[0]).toMatchObject({ approved: false, version: 1 });
    contacts.add({ id: 'a' });
    contacts.add({ id: 'b', consent: false });
    contacts.add({ id: 'c', email: null });
    const check = (await call('GET', `${p}/journeys/${j.id}/check`)).body;
    expect(check).toMatchObject({ audience: 3, noConsent: 2, sendingTo: 1 });
    expect(check.blockers.join()).toContain('not approved');
    expect((await call('POST', `${p}/journeys/${j.id}/start`)).status).toBe(409);

    const ap = await call('POST', `${p}/journeys/${j.id}/templates/${j.templates[0].id}/approve`, { version: 1, payloadHash: j.templates[0].payloadHash });
    expect(ap.body).toMatchObject({ approved: true });
    expect((await call('GET', `${p}/journeys/${j.id}/check`)).body.blockers).toEqual([]);
    // An edit is a new version: the approval no longer holds and the journey cannot start until it is approved again.
    const edited = await call('PUT', `${p}/journeys/${j.id}/templates/${j.templates[0].id}`, { body: 'Different words' });
    expect(edited.body).toMatchObject({ version: 2, approved: false });
    expect((await call('POST', `${p}/journeys/${j.id}/start`)).status).toBe(409);
    expect((await call('POST', `${p}/journeys/${j.id}/templates/${j.templates[0].id}/approve`, { version: 1, payloadHash: j.templates[0].payloadHash })).status).toBe(409);
    await call('POST', `${p}/journeys/${j.id}/templates/${j.templates[0].id}/approve`, { version: 2, payloadHash: edited.body.payloadHash });
    const go = await call('POST', `${p}/journeys/${j.id}/start`);
    expect(go.body).toMatchObject({ state: 'active' });
    // A started journey cannot be edited until it is paused.
    expect((await call('PUT', `${p}/journeys/${j.id}`, { name: 'x' })).status).toBe(409);
    expect((await call('POST', `${p}/journeys/${j.id}/pause`)).body.state).toBe('paused');

    expect(requiredRole('POST', `/journeys/${j.id}/start`)).toBe('approver');
    expect(requiredRole('POST', `/journeys/${j.id}/templates/${j.templates[0].id}/approve`)).toBe('approver');
    expect(requiredRole('DELETE', '/journeys/suppressions/x')).toBe('owner');
    expect(requiredRole('PUT', `/journeys/${j.id}`)).toBe('editor');
    expect(requiredRole('GET', '/journeys')).toBe('viewer');
  });

  it('refuses to start with no contacts source: there is no consent record to check', async () => {
    const brand = await t.makeBrand();
    const p = `/brands/${brand}`;
    await call('PUT', `${p}/approve/settings`, { ownerSelfApprove: true, maxAgeDays: 14, approvers: [] });
    const j = (await call('POST', `${p}/journeys`, { name: 'Welcome', trigger })).body;
    await call('POST', `${p}/journeys/${j.id}/templates/${j.templates[0].id}/approve`, { version: 1, payloadHash: j.templates[0].payloadHash });
    delete testContacts.current;
    const r = await call('POST', `${p}/journeys/${j.id}/start`);
    testContacts.current = contacts;
    expect(r.status).toBe(409);
    expect(r.text).toContain('consent');
  });
});

describe('journeys: sending', () => {
  it('enrols only contacts with consent, sends to them with an unsubscribe link, and never to a suppressed address', async () => {
    const s = await started();
    contacts.add({ id: 'yes', email: 'yes@example.test', name: 'Hari Sharma' });
    contacts.add({ id: 'no', consent: false });
    contacts.add({ id: 'blocked', email: 'Blocked@Example.test' });
    for (const id of ['yes', 'no', 'blocked']) contacts.trigger(id, trigger, new Date(DAY.getTime() + 1000));
    await call('POST', `${s.p}/journeys/suppressions`, { email: 'blocked@example.test' });
    expect((await s.started()).status).toBe(200);
    now = new Date(DAY.getTime() + 60_000);
    const found = await scanAll();
    expect(found).toHaveLength(2); // the contact without consent never enters

    for (const f of found) await run(f.brandId, f.enrolmentId);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe('yes@example.test');
    expect(mails[0]!.text).toContain('Namaste Hari,');
    expect(mails[0]!.text).toMatch(/Unsubscribe: http\S+\/api\/unsubscribe\//);
    expect(mails[0]!.headers?.['List-Unsubscribe']).toMatch(/^<http/);
    const states = await Promise.all(found.map(async (f) => (await enrolment(f.brandId, f.enrolmentId)).state));
    expect(states.sort()).toEqual(['completed', 'exited']);
    expect((await call('GET', `${s.p}/journeys`)).body.journeys[0].metrics).toMatchObject({ enrolled: 2, sent: 1, refused: 1 });
  });

  it('refuses to send when the contact has no consent record, even for an enrolment that already exists', async () => {
    const s = await started();
    contacts.add({ id: 'x', consent: true });
    await s.started();
    const e = await enrol(s.brand, s.id, 'x');
    contacts.contacts.get('x')!.consent = { granted: true, evidence: null }; // a consent without evidence is no consent
    await run(s.brand, e.id);
    expect(mails).toEqual([]);
    expect(await enrolment(s.brand, e.id)).toMatchObject({ state: 'exited', reason: 'no_consent' });
  });

  it('holds quiet hours, and caps how many a contact gets', async () => {
    const q = await started({ quiet: [21, 8] });
    contacts.add({ id: 'q' });
    const e = await enrol(q.brand, q.id, 'q');
    await call('POST', `${q.p}/journeys/${q.id}/start`);
    now = new Date(DAY.getTime() + 11.25 * 3_600_000); // 22:00 in Kathmandu
    await advanceEnrolment(q.brand, e.id); // the wait
    const r = await advanceEnrolment(q.brand, e.id);
    expect(r).toMatchObject({ done: false });
    expect((r as { sleepMs: number }).sleepMs).toBeGreaterThan(8 * 3_600_000 - 1);
    expect(mails).toEqual([]);
    now = new Date(DAY.getTime() + 22 * 3_600_000); // 08:45 the next day
    await run(q.brand, e.id);
    expect(mails).toHaveLength(1);

    const c = await started({ cap: 1 });
    contacts.add({ id: 'cap' });
    const tpl = c.tpl.id;
    await call('PUT', `${c.p}/journeys/${c.id}`, { steps: [{ id: 'm1', kind: 'message', templateId: tpl }, { id: 'm2', kind: 'message', templateId: tpl }] });
    // The edit is of steps only: the email keeps its version and approval.
    const e2 = await enrol(c.brand, c.id, 'cap');
    await call('POST', `${c.p}/journeys/${c.id}/start`);
    mails = [];
    await run(c.brand, e2.id);
    expect(mails).toHaveLength(1);
    expect((await sends(c.brand, e2.id)).map((x) => [x.stepId, x.state, x.reason])).toEqual(expect.arrayContaining([['m1', 'sent', null], ['m2', 'skipped', 'frequency_cap']]));
  });

  it('never sends again after an unknown outcome, whether the mailer threw or the process died after claiming', async () => {
    const s = await started();
    contacts.add({ id: 'u1' });
    contacts.add({ id: 'u2' });
    await s.started();
    const e1 = await enrol(s.brand, s.id, 'u1');
    mailError = new Error('socket hang up');
    await run(s.brand, e1.id);
    expect(await enrolment(s.brand, e1.id)).toMatchObject({ state: 'halted' });
    expect((await sends(s.brand, e1.id))[0]).toMatchObject({ state: 'unknown' });
    mailError = null;
    await run(s.brand, e1.id);
    expect(mails).toEqual([]);

    // A claim with no answer (the process died between the claim and the mail) is also unknown.
    const e2 = await enrol(s.brand, s.id, 'u2');
    await withBrand(s.brand, (tx) => tx.insert(journeySends).values({ brandId: s.brand, journeyId: s.id, enrolmentId: e2.id, stepId: 'm1', contactId: 'u2', templateId: s.tpl.id, templateVersion: 1, state: 'sending' }));
    await run(s.brand, e2.id);
    expect(mails).toEqual([]);
    expect(await enrolment(s.brand, e2.id)).toMatchObject({ state: 'halted' });

    // Not sent for certain (nothing reached a server): failed, and still not retried.
    contacts.add({ id: 'u3' });
    const e3 = await enrol(s.brand, s.id, 'u3');
    mailError = new NotSentError('refused');
    await run(s.brand, e3.id);
    expect((await sends(s.brand, e3.id))[0]).toMatchObject({ state: 'failed' });
  });

  it('waits while the journey is paused or approvals are paused, and sends nothing', async () => {
    const s = await started();
    contacts.add({ id: 'p' });
    const e = await enrol(s.brand, s.id, 'p'); // the journey was never started: it is paused
    expect(await advanceEnrolment(s.brand, e.id)).toMatchObject({ done: false });
    expect(mails).toEqual([]);
    await s.started();
    await call('POST', `${s.p}/approve/pause`, { reason: 'Holiday' });
    await advanceEnrolment(s.brand, e.id); // the wait
    expect(await advanceEnrolment(s.brand, e.id)).toMatchObject({ done: false });
    expect(mails).toEqual([]);
    await call('POST', `${s.p}/approve/resume`, { reason: 'Back' });
    await run(s.brand, e.id);
    expect(mails).toHaveLength(1);
  });
});

describe('journeys: unsubscribing', () => {
  it('a signed link suppresses the address and withdraws consent; a page view alone does nothing; a forged link finds nothing', async () => {
    const s = await started();
    contacts.add({ id: 'ul', email: 'ul@example.test' });
    await s.started();
    const e = await enrol(s.brand, s.id, 'ul');
    await run(s.brand, e.id);
    const link = /\/api\/unsubscribe\/(\S+)/.exec(mails[0]!.text)![1]!;

    const view = await app.request(`/api/unsubscribe/${link}`);
    expect(view.status).toBe(200);
    expect((await call('GET', `${s.p}/journeys/suppressions`)).body.suppressions).toEqual([]);
    expect((await app.request(`/api/unsubscribe/${link}x`, { method: 'POST' })).status).toBe(404);
    expect((await app.request('/api/unsubscribe/nonsense', { method: 'POST' })).status).toBe(404);

    expect((await app.request(`/api/unsubscribe/${link}`, { method: 'POST' })).status).toBe(200);
    expect((await call('GET', `${s.p}/journeys/suppressions`)).body.suppressions).toMatchObject([{ email: 'ul@example.test', reason: 'unsubscribed' }]);
    expect(contacts.optedOut).toEqual(['ul']);
    expect((await call('GET', `${s.p}/journeys`)).body.journeys[0].metrics.optOuts).toBe(1);
    // Twice is harmless; a later send to the address is refused.
    expect((await app.request(`/api/unsubscribe/${link}`, { method: 'POST' })).status).toBe(200);
  });
});

describe('journeys: as a workflow', () => {
  it('runs one enrolment as a DBOS workflow to the end, and starting it twice sends once', async () => {
    const s = await started();
    contacts.add({ id: 'wf' });
    await s.started();
    const e = await enrol(s.brand, s.id, 'wf');
    const h = await startEnrolment(s.brand, e.id);
    await startEnrolment(s.brand, e.id);
    await h.getResult();
    expect(mails).toHaveLength(1);
    expect(await enrolment(s.brand, e.id)).toMatchObject({ state: 'completed' });
  });
});
