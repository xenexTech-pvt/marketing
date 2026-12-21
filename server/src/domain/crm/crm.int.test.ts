import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { createApp as realApp } from '../../app.ts';
import { withBrand } from '../../db/tenant.ts';
import { createApp } from '../../test-app.ts';
import { hasConsent, leadsSummary } from './index.ts';

let t: TestDb;
const app = createApp();
beforeAll(async () => { t = await testDb(); });
afterAll(async () => { await t.close(); });

const send = async (a: { request: typeof app.request }, method: string, path: string, body?: unknown) => {
  const res = await a.request(`/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
const call = (method: string, path: string, body?: unknown) => send(app, method, path, body);

describe('crm', () => {
  it('takes a lead from the inbox through consent, owner and stage, with a score that lists its reasons', async () => {
    const brand = await t.makeBrand();
    const p = `/brands/${brand}/crm`;
    const [item] = await t.adminQuery(
      `insert into inbox_items (tenant_id, brand_id, channel_id, platform, kind, external_id, author_name, body, received_at, category)
       values ($1, $2, $3, 'facebook', 'comment', 'x1', 'Anita T.', 'Do you sell gift boxes?', now(), 'lead') returning id`,
      [t.tenantId, brand, randomUUID()],
    );
    const list = (await call('GET', p)).body;
    expect(list.candidates.map((c: any) => c.inboxItemId)).toEqual([item.id]);

    const made = await call('POST', `${p}/contacts/from-inbox`, { inboxItemId: item.id });
    expect(made.status).toBe(201);
    expect(made.body.contact).toMatchObject({ name: 'Anita T.', source: 'inbox', stage: 'new', assignee: null, consent: [] });
    expect(made.body.contact.scoreReasons.map((r: any) => r.label)).toContain('Said what they want');
    expect((await call('POST', `${p}/contacts/from-inbox`, { inboxItemId: item.id })).status).toBe(409);
    expect((await call('GET', p)).body.candidates).toEqual([]);

    const id = made.body.contact.id;
    await withBrand(brand, async (tx) => expect(await hasConsent(tx, brand, id, 'whatsapp')).toBe(false));
    // A consent needs proof.
    expect((await call('POST', `${p}/contacts/${id}/consents`, { channel: 'whatsapp', purpose: 'Offers', method: 'whatsapp_click', proof: '' })).status).toBe(400);
    expect((await call('POST', `${p}/contacts/${id}/consents`, { channel: 'whatsapp', purpose: 'Offers', method: 'whatsapp_click', proof: 'msg log 41', at: '2999-01-01T00:00:00Z' })).status).toBe(400);
    const granted = await call('POST', `${p}/contacts/${id}/consents`, { channel: 'whatsapp', purpose: 'Offers', method: 'whatsapp_click', proof: 'msg log 41' });
    expect(granted.body.contact.consent).toMatchObject([{ channel: 'whatsapp', status: 'granted' }]);
    expect(granted.body.contact.score).toBeGreaterThan(made.body.contact.score);
    await withBrand(brand, async (tx) => {
      expect(await hasConsent(tx, brand, id, 'whatsapp')).toBe(true);
      expect(await hasConsent(tx, brand, id, 'email')).toBe(false);
    });
    const withdrawn = await call('POST', `${p}/contacts/${id}/consents`, { channel: 'whatsapp', purpose: 'Offers', status: 'withdrawn', method: 'other', proof: 'replied STOP' });
    expect(withdrawn.body.consents).toHaveLength(2);
    await withBrand(brand, async (tx) => expect(await hasConsent(tx, brand, id, 'whatsapp')).toBe(false));

    await call('POST', `${p}/contacts/${id}/assign`, { assignee: 'S. Karki' });
    await call('POST', `${p}/contacts/${id}/notes`, { body: 'Asked about Tihar boxes' });
    expect((await call('POST', `${p}/contacts/${id}/stage`, { stage: 'disqualified' })).status).toBe(400);
    const d = (await call('POST', `${p}/contacts/${id}/stage`, { stage: 'qualified' })).body;
    expect(d.contact).toMatchObject({ stage: 'qualified', assignee: 'S. Karki', sla: { state: 'none' } });
    expect(d.notes).toHaveLength(1);
    expect(d.activity.map((a: any) => a.kind)).toEqual(expect.arrayContaining(['converted', 'consent', 'assigned', 'stage', 'note']));
    await withBrand(brand, async (tx) => expect(await leadsSummary(tx, brand)).toEqual({ newLeads: 0, open: 1, breached: 0 }));
  });

  it('finds duplicates by normalised email and phone, on add and on import, and reports rows without echoing values', async () => {
    const brand = await t.makeBrand();
    const p = `/brands/${brand}/crm`;
    expect((await call('POST', `${p}/contacts`, { name: 'Rabin', email: 'Rabin.S@Example.test', phone: '9841234567' })).status).toBe(201);
    expect((await call('POST', `${p}/contacts`, { name: 'Other', email: ' rabin.s@example.TEST ' })).status).toBe(409);
    expect((await call('POST', `${p}/contacts`, { name: 'Other', phone: '+977 984-123-4567' })).status).toBe(409);
    expect((await call('POST', `${p}/contacts`, { name: 'Bad', email: 'nope' })).status).toBe(400);

    const csv = 'Full name,E-mail,Mobile\r\nRabin S,rabin.s@example.test,\r\nMina K.,mina@example.test,9801111111\r\n"Hari, P.",mina@example.test,\r\nNo reach,,\r\nBad,not-an-email,\r\n';
    const prev = (await call('POST', `${p}/import/preview`, { csv })).body;
    expect(prev).toMatchObject({ headers: ['Full name', 'E-mail', 'Mobile'], rowCount: 5, guess: { name: 'Full name', email: 'E-mail', phone: 'Mobile' } });
    const mapping = { name: 'Full name', email: 'E-mail', phone: 'Mobile' };
    const dry = (await call('POST', `${p}/import`, { csv, mapping, dryRun: true })).body;
    expect(dry).toMatchObject({ dryRun: true, created: 1, duplicates: 2, invalid: 2 });
    expect((await call('GET', p)).body.counts.total).toBe(1);
    const done = (await call('POST', `${p}/import`, { csv, mapping })).body;
    expect(done).toMatchObject({ created: 1, duplicates: 2, invalid: 2 });
    expect(JSON.stringify(done)).not.toContain('example.test');
    expect((await call('GET', p)).body.counts.total).toBe(2);
    expect((await call('POST', `${p}/import`, { csv, mapping: { name: 'Nope', email: 'E-mail' } })).status).toBe(400);
  });

  it('masks email and phone for a Viewer, lets only an Owner export, and keeps contact data out of audit rows', async () => {
    const brand = await t.makeBrand();
    const p = `/brands/${brand}/crm`;
    const made = (await call('POST', `${p}/contacts`, { name: '=cmd|x', email: 'secret.person@example.test', phone: '9841234567' })).body;
    const as = (role: 'viewer' | 'editor') => realApp(async () => ({ tenantId: t.tenantId, userId: role, email: `${role}@example.test`, name: role, isOwner: false, brandRoles: { [brand]: role } }));
    const viewer = (await send(as('viewer'), 'GET', `${p}/contacts/${made.contact.id}`)).body;
    expect(viewer.contact).toMatchObject({ masked: true });
    expect(JSON.stringify(viewer)).not.toContain('secret.person');
    expect(JSON.stringify(viewer)).not.toContain('9841234567');
    expect((await send(as('editor'), 'GET', `${p}/contacts/${made.contact.id}`)).body.contact.email).toBe('secret.person@example.test');
    expect((await send(as('editor'), 'GET', `${p}/export`)).status).toBe(403);
    expect((await send(as('viewer'), 'POST', `${p}/contacts/${made.contact.id}/notes`, { body: 'x' })).status).toBe(403);

    const exp = await call('GET', `${p}/export`);
    expect(exp.status).toBe(200);
    expect(exp.body.rows).toBe(1);
    expect(exp.body.csv).toContain("'=cmd|x"); // a formula is neutralised
    const rows = await t.adminQuery(`select action, object_id, reason from audit_events where brand_id = $1`, [brand]);
    expect(rows.map((r: any) => r.action)).toEqual(expect.arrayContaining(['crm.contact_created', 'crm.exported']));
    expect(JSON.stringify(rows)).not.toMatch(/secret\.person|9841234567/);
  });
});
