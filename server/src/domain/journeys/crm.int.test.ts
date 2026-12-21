// Journeys on the real CRM contacts source (no FakeContacts): consent, the stage trigger and the unsubscribe link.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { outbox } from '../../auth/mailer.ts';
import { crmConsents } from '../../db/schema/crm.ts';
import { journeyEnrolments } from '../../db/schema/journeys.ts';
import { withBrand } from '../../db/tenant.ts';
import { createApp } from '../../test-app.ts';
import { crmContacts } from '../crm/index.ts';
import { advanceEnrolment, scanAll } from './run.ts';

let t: TestDb;
let stop: () => Promise<void>;
const app = createApp();
beforeAll(async () => {
  t = await testDb();
  stop = await launchTestWorkflows(t);
});
afterAll(async () => {
  await stop();
  await t.close();
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
};

describe('journeys on the CRM', () => {
  it('enrols a consented contact on a stage trigger and sends one email; a contact without consent gets none; an unsubscribe withdraws the CRM consent', async () => {
    expect(crmContacts.id).toBe('crm');
    const brand = await t.makeBrand();
    const p = `/brands/${brand}`;
    await call('PUT', `${p}/approve/settings`, { ownerSelfApprove: true, maxAgeDays: 14, approvers: [] });
    const j = (await call('POST', `${p}/journeys`, { name: 'Qualified welcome', trigger: { type: 'stage', stage: 'qualified' } })).body;
    const tpl = j.templates[0];
    const put = await call('PUT', `${p}/journeys/${j.id}`, { steps: [{ id: 'w', kind: 'wait', minutes: 0 }, { id: 'm1', kind: 'message', templateId: tpl.id }] });
    expect(put.status, put.text).toBe(200);
    const detail = (await call('GET', `${p}/journeys/${j.id}`)).body;
    await call('POST', `${p}/journeys/${j.id}/templates/${tpl.id}/approve`, { version: detail.templates[0].version, payloadHash: detail.templates[0].payloadHash });

    const make = async (name: string, email: string, consent: boolean) => {
      const id = (await call('POST', `${p}/crm/contacts`, { name, email })).body.contact.id as string;
      if (consent) expect((await call('POST', `${p}/crm/contacts/${id}/consents`, { channel: 'email', purpose: 'Marketing email', method: 'form', proof: 'web form 42' })).status).toBe(200);
      return id;
    };
    const yes = await make('Hari Sharma', 'hari.crm@example.test', true);
    const no = await make('Nisha Rai', 'nisha.crm@example.test', false);
    // The check before starting reads the CRM: one contact has consent evidence.
    const started = await call('POST', `${p}/journeys/${j.id}/start`);
    expect(started.status, started.text).toBe(200);
    await new Promise((r) => setTimeout(r, 20));

    for (const id of [yes, no]) expect((await call('POST', `${p}/crm/contacts/${id}/stage`, { stage: 'qualified' })).status).toBe(200);
    outbox.length = 0;
    const found = await scanAll();
    expect(found).toHaveLength(1); // the contact without consent never enters
    for (let i = 0; i < 20; i++) if ((await advanceEnrolment(found[0]!.brandId, found[0]!.enrolmentId)).done) break;
    expect(outbox.filter((m) => m.to === 'hari.crm@example.test')).toHaveLength(1);
    expect(outbox.filter((m) => m.to === 'nisha.crm@example.test')).toHaveLength(0);
    const enrolled = await withBrand(brand, (tx) => tx.select().from(journeyEnrolments).where(eq(journeyEnrolments.journeyId, j.id)));
    expect(enrolled.map((e) => e.contactId)).toEqual([yes]);

    const link = /\/api\/unsubscribe\/(\S+)/.exec(outbox.find((m) => m.to === 'hari.crm@example.test')!.text)![1]!;
    expect((await app.request(`/api/unsubscribe/${link}`, { method: 'POST' })).status).toBe(200);
    const rows = await withBrand(brand, (tx) => tx.select().from(crmConsents).where(and(eq(crmConsents.contactId, yes), eq(crmConsents.channel, 'email'))));
    expect(rows.map((r) => r.status).sort()).toEqual(['granted', 'withdrawn']);
    expect(rows.find((r) => r.status === 'withdrawn')!.method).toBe('unsubscribe_link');
    const crm = (await call('GET', `${p}/crm/contacts/${yes}`)).body;
    expect(crm.contact.consent).toMatchObject([{ channel: 'email', status: 'withdrawn' }]);
  });
});
