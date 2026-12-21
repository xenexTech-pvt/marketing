// What Journeys needs to know about people, and nothing more. The CRM module is built on another branch: it implements this
// interface at merge (docs/status.md). Until then a server without a contacts source has no audience, so nothing starts and nothing sends.
import type { JourneyAudience, JourneyTrigger } from '../../db/schema/journeys.ts';

export type ContactSnapshot = { id: string; email: string | null; name: string; stage: string | null; replied: boolean };
/** The contact's consent to marketing email: `granted` only with evidence (where and when it was given) and not withdrawn. */
export type Consent = { granted: boolean; evidence: string | null };

export interface JourneyContacts {
  readonly id: 'crm' | 'fake' | 'none';
  /** The contact as it is now, or null when it no longer exists. */
  snapshot(brandId: string, contactId: string): Promise<ContactSnapshot | null>;
  /** The contact's consent record for marketing email. No record is `granted: false`. */
  consent(brandId: string, contactId: string): Promise<Consent>;
  /** Everyone the audience would take today, by contact id. */
  audience(brandId: string, audience: JourneyAudience): Promise<string[]>;
  /** Contacts that met the trigger after `since` (a stage entered, a form submitted, a date arrived), oldest first. */
  triggered(brandId: string, trigger: JourneyTrigger, since: Date): Promise<{ contactId: string; at: Date }[]>;
  /** The contact opted out through an unsubscribe link: withdraw the email consent in the record. */
  optOut(brandId: string, contactId: string): Promise<void>;
}

class NoContacts implements JourneyContacts {
  readonly id = 'none' as const;
  async snapshot() { return null; }
  async consent(): Promise<Consent> { return { granted: false, evidence: null }; }
  async audience() { return []; }
  async triggered() { return []; }
  async optOut() {}
}

type FakeContact = ContactSnapshot & { consent: Consent; events: { trigger: JourneyTrigger; at: Date }[] };

/** An in-memory contacts source for tests. */
export class FakeContacts implements JourneyContacts {
  readonly id = 'fake' as const;
  contacts = new Map<string, FakeContact>();
  optedOut: string[] = [];
  add(c: { id: string; email?: string | null; name?: string; stage?: string | null; replied?: boolean; consent?: boolean; evidence?: string | null }): FakeContact {
    const row: FakeContact = {
      id: c.id, email: c.email === undefined ? `${c.id}@example.test` : c.email, name: c.name ?? `Contact ${c.id}`, stage: c.stage ?? null, replied: c.replied ?? false,
      consent: { granted: c.consent ?? true, evidence: c.evidence === undefined ? 'web form 2026-12-01' : c.evidence }, events: [],
    };
    this.contacts.set(c.id, row);
    return row;
  }
  trigger(id: string, trigger: JourneyTrigger, at = new Date()) { this.contacts.get(id)!.events.push({ trigger, at }); }
  async snapshot(_b: string, id: string) {
    const c = this.contacts.get(id);
    return c ? { id: c.id, email: c.email, name: c.name, stage: c.stage, replied: c.replied } : null;
  }
  async consent(_b: string, id: string): Promise<Consent> { return this.contacts.get(id)?.consent ?? { granted: false, evidence: null }; }
  async audience(_b: string, a: JourneyAudience) { return [...this.contacts.values()].filter((c) => !a.stage || c.stage === a.stage).map((c) => c.id); }
  async triggered(_b: string, t: JourneyTrigger, since: Date) {
    const same = (x: JourneyTrigger) => JSON.stringify(x) === JSON.stringify(t);
    return [...this.contacts.values()].flatMap((c) => c.events.filter((e) => same(e.trigger) && e.at > since).map((e) => ({ contactId: c.id, at: e.at })));
  }
  async optOut(_b: string, id: string) {
    const c = this.contacts.get(id);
    if (c) c.consent = { granted: false, evidence: c.consent.evidence };
    this.optedOut.push(id);
  }
}

/** Tests set `current`; without it the source is the CRM's once it is wired, and for now none. */
export const testContacts: { current?: JourneyContacts } = {};
const none = new NoContacts();
export const contactsSource = (): JourneyContacts => testContacts.current ?? none;
