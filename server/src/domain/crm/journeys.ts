// The CRM's side of Journeys: the `JourneyContacts` interface (journeys/contacts.ts) implemented on the CRM tables. Every read runs inside
// `withBrand`. Journeys reaches this only through `crm/index.ts`. Stage names are the CRM's own (`contactStages`), matched without case.
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { currentActor } from '../../auth/context.ts';
import { crmActivity, crmConsents, crmContacts, contactStages } from '../../db/schema/crm.ts';
import { isUuid, withBrand } from '../../db/tenant.ts';
import { audit } from '../audit/index.ts';
import { currentConsent } from './contacts.ts';

type Stage = (typeof contactStages)[number];
const stageOf = (name: string): Stage | null => contactStages.find((s) => s === name.trim().toLowerCase()) ?? null;

/** The email consent as it holds now, with where it came from as evidence; none (or withdrawn) is not granted. */
async function emailConsent(brandId: string, contactId: string) {
  if (!isUuid(contactId)) return { granted: false, evidence: null };
  const rows = await withBrand(brandId, (tx) => tx.select().from(crmConsents).where(and(eq(crmConsents.brandId, brandId), eq(crmConsents.contactId, contactId), eq(crmConsents.channel, 'email'))));
  const now = currentConsent(rows)[0];
  if (!now || now.status !== 'granted' || !now.proof.trim()) return { granted: false, evidence: null };
  return { granted: true, evidence: `${now.method}: ${now.proof} (${now.consentedAt.toISOString().slice(0, 10)})` };
}

export const crmContactsSource = {
  id: 'crm' as const,

  async snapshot(brandId: string, contactId: string) {
    if (!isUuid(contactId)) return null;
    const [r] = await withBrand(brandId, (tx) => tx.select().from(crmContacts).where(and(eq(crmContacts.brandId, brandId), eq(crmContacts.id, contactId))));
    // The CRM keeps no record of a reply yet, so `replied` is false.
    return r ? { id: r.id, email: r.email, name: r.name, stage: r.stage, replied: false } : null;
  },

  consent: emailConsent,

  async audience(brandId: string, audience: { stage?: string | null }) {
    const stage = audience.stage ? stageOf(audience.stage) : null;
    if (audience.stage && !stage) return [];
    const rows = await withBrand(brandId, (tx) => tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.brandId, brandId), ...(stage ? [eq(crmContacts.stage, stage)] : []))));
    return rows.map((r) => r.id);
  },

  async triggered(brandId: string, trigger: { type: string; stage?: string; form?: string }, since: Date) {
    if (trigger.type === 'stage') {
      const stage = stageOf(trigger.stage ?? '');
      if (!stage) return [];
      const rows = await withBrand(brandId, (tx) =>
        tx.select({ contactId: crmActivity.contactId, at: crmActivity.createdAt, kind: crmActivity.kind, detail: crmActivity.detail }).from(crmActivity)
          .where(and(eq(crmActivity.brandId, brandId), gt(crmActivity.createdAt, since), inArray(crmActivity.kind, ['stage', 'created', 'converted'])))
          .orderBy(asc(crmActivity.createdAt)));
      // A stage change reads "Stage <from> to <to>"; a contact that arrives enters `new`.
      return rows.filter((r) => (r.kind === 'stage' ? r.detail.endsWith(` to ${stage}`) : stage === 'new')).map((r) => ({ contactId: r.contactId, at: r.at }));
    }
    if (trigger.type === 'form' && trigger.form) {
      const rows = await withBrand(brandId, (tx) =>
        tx.select({ contactId: crmContacts.id, at: crmContacts.createdAt }).from(crmContacts)
          .where(and(eq(crmContacts.brandId, brandId), eq(crmContacts.source, 'form'), eq(crmContacts.sourceDetail, trigger.form!), gt(crmContacts.createdAt, since)))
          .orderBy(asc(crmContacts.createdAt)));
      return rows;
    }
    return []; // the CRM holds no date fields
  },

  async optOut(brandId: string, contactId: string) {
    if (!isUuid(contactId)) return;
    await withBrand(brandId, async (tx) => {
      const [c] = await tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.brandId, brandId), eq(crmContacts.id, contactId)));
      if (!c) return;
      const actor = currentActor();
      await tx.insert(crmConsents).values({ brandId, contactId, channel: 'email', purpose: 'Marketing email', status: 'withdrawn', method: 'unsubscribe_link', proof: 'Unsubscribe link in a journey email', consentedAt: new Date(), recordedBy: actor });
      await tx.insert(crmActivity).values({ brandId, contactId, kind: 'consent', detail: 'Consent withdrawn for email', actor });
      await audit(tx, { brandId, actor, action: 'crm.consent_withdrawn', objectType: 'contact', objectId: contactId, result: 'ok' });
    });
  },
};
