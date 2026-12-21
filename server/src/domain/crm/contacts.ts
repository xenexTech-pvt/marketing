import type { z } from '@hono/zod-openapi';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { actorName, currentActor, principal, roleOn } from '../../auth/context.ts';
import type * as C from '../../contracts/crm.ts';
import { crmActivity, crmConsents, crmContacts, crmNotes, type contactStages } from '../../db/schema/crm.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { cleanCut, plainText } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { leadItem, leadItems } from '../inbox/index.ts';
import { cleanEmail, cleanPhone, emailKey, maskEmail, maskPhone, phoneKey } from './keys.ts';
import { scoreOf } from './score.ts';

type Row = typeof crmContacts.$inferSelect;
type Stage = (typeof contactStages)[number];
type Consent = typeof crmConsents.$inferSelect;

/** A lead with no owner is due its first owner two hours after it arrived. */
export const LEAD_SLA_MS = 2 * 3_600_000;
const SOON_MS = 3_600_000;
const CLOSED: Stage[] = ['customer', 'disqualified'];

/** Viewers see email and phone masked; Editors and above see them. */
const masked = (brandId: string): boolean => {
  const p = principal();
  return !!p && roleOn(p, brandId) === 'viewer';
};

const who = (name: string) => plainText(name).slice(0, 60);

export function slaOf(r: Row, now: Date): z.infer<typeof C.Sla> {
  if (r.assignee || r.assignedAt || CLOSED.includes(r.stage) || r.stage === 'nurture') return { state: 'none', dueAt: null };
  const due = r.createdAt.getTime() + LEAD_SLA_MS;
  const left = due - now.getTime();
  return { state: left < 0 ? 'breach' : left < SOON_MS ? 'due_soon' : 'on_time', dueAt: new Date(due).toISOString() };
}

/** The latest record per channel. */
export function currentConsent(rows: Consent[]): Consent[] {
  const latest = new Map<string, Consent>();
  for (const c of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))) latest.set(c.channel, c);
  return [...latest.values()];
}

const toContact = (r: Row, consents: Consent[], hide: boolean, now: Date): z.infer<typeof C.Contact> => ({
  id: r.id, name: r.name,
  email: r.email && hide ? maskEmail(r.email) : r.email, phone: r.phone && hide ? maskPhone(r.phone) : r.phone, masked: hide,
  stage: r.stage, source: r.source, sourceDetail: r.sourceDetail, campaign: r.campaign, intent: r.intent, assignee: r.assignee, nextAction: r.nextAction,
  disqualifiedReason: r.disqualifiedReason, score: r.score, scoreReasons: r.scoreReasons,
  consent: currentConsent(consents).map((c) => ({ channel: c.channel, status: c.status, purpose: c.purpose, method: c.method, at: c.consentedAt.toISOString() })),
  sla: slaOf(r, now), createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

async function log(tx: Tx, brandId: string, contactId: string, kind: (typeof crmActivity.$inferInsert)['kind'], detail: string): Promise<void> {
  await tx.insert(crmActivity).values({ brandId, contactId, kind, detail, actor: currentActor() });
}

/** Records an event on the audit chain: the contact's id only, never a name, email or phone. */
const trail = (tx: Tx, brandId: string, action: string, id: string) =>
  audit(tx, { brandId, actor: currentActor(), action, objectType: 'contact', objectId: id, result: 'ok' });

export async function findContact(tx: Tx, brandId: string, id: string): Promise<Row | null> {
  if (!isUuid(id)) return null;
  const [r] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, id), eq(crmContacts.brandId, brandId)));
  return r ?? null;
}
async function getContact(tx: Tx, brandId: string, id: string): Promise<Row> {
  const r = await findContact(tx, brandId, id);
  if (!r) throw new NotFoundError('contact', id);
  return r;
}

const consentsOf = (tx: Tx, brandId: string, ids: string[]) =>
  ids.length ? tx.select().from(crmConsents).where(and(eq(crmConsents.brandId, brandId), inArray(crmConsents.contactId, ids))) : Promise.resolve([] as Consent[]);

/** Recomputes the score and its reasons from what is stored now. Run after anything that feeds it changes. */
async function rescore(tx: Tx, brandId: string, id: string): Promise<void> {
  const r = await getContact(tx, brandId, id);
  const granted = currentConsent(await consentsOf(tx, brandId, [id])).some((c) => c.status === 'granted');
  const { score, reasons } = scoreOf({
    source: r.source, sourceDetail: r.sourceDetail, hasEmail: !!r.emailKey, hasPhone: !!r.phoneKey, intent: r.intent, campaign: r.campaign, stage: r.stage, consentGranted: granted,
  });
  await tx.update(crmContacts).set({ score, scoreReasons: reasons, updatedAt: new Date() }).where(eq(crmContacts.id, id));
}

// ---------- reading

export async function listContacts(tx: Tx, brandId: string, f: { stage?: Stage; assignee?: string; q?: string }, tz: string): Promise<z.infer<typeof C.List>> {
  const now = new Date();
  const all = await tx.select().from(crmContacts).where(eq(crmContacts.brandId, brandId)).orderBy(desc(crmContacts.createdAt));
  const stages: Record<string, number> = {};
  for (const r of all) stages[r.stage] = (stages[r.stage] ?? 0) + 1;
  const q = f.q ? plainText(f.q).toLowerCase() : '';
  const rows = all.filter((r) =>
    (!f.stage || r.stage === f.stage) &&
    (!f.assignee || (f.assignee === 'none' ? !r.assignee : r.assignee === f.assignee)) &&
    (!q || r.name.toLowerCase().includes(q)),
  ).slice(0, 500);
  const consents = await consentsOf(tx, brandId, rows.map((r) => r.id));
  const hide = masked(brandId);
  const taken = new Set(all.map((r) => r.inboxItemId).filter((x): x is string => !!x));
  const candidates = (await leadItems(tx, brandId)).filter((i) => !taken.has(i.id)).slice(0, 20);
  return {
    contacts: rows.map((r) => toContact(r, consents.filter((c) => c.contactId === r.id), hide, now)),
    counts: {
      stages, total: all.length, breached: all.filter((r) => slaOf(r, now).state === 'breach').length,
      unassigned: all.filter((r) => !r.assignee && !CLOSED.includes(r.stage) && r.stage !== 'nurture').length,
    },
    candidates: candidates.map((i) => ({ inboxItemId: i.id, authorName: i.authorName, platform: i.platform, kind: i.kind, body: i.body, receivedAt: i.receivedAt.toISOString() })),
    masked: hide, timezone: tz,
  };
}

export async function contactDetail(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.Detail>> {
  const r = await getContact(tx, brandId, id);
  const consents = await consentsOf(tx, brandId, [id]);
  const notes = await tx.select().from(crmNotes).where(eq(crmNotes.contactId, id)).orderBy(desc(crmNotes.createdAt), desc(crmNotes.id));
  const activity = await tx.select().from(crmActivity).where(eq(crmActivity.contactId, id)).orderBy(desc(crmActivity.createdAt), desc(crmActivity.id)).limit(100);
  return {
    contact: toContact(r, consents, masked(brandId), new Date()),
    consents: [...consents].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)).map((c) => ({
      id: c.id, channel: c.channel, purpose: c.purpose, status: c.status, method: c.method, proof: c.proof, at: c.consentedAt.toISOString(), recordedBy: actorName(c.recordedBy), recordedAt: c.createdAt.toISOString(),
    })),
    notes: notes.map((n) => ({ id: n.id, body: n.body, author: actorName(n.author), createdAt: n.createdAt.toISOString() })),
    activity: activity.map((a) => ({ id: a.id, kind: a.kind, detail: a.detail, actor: actorName(a.actor), createdAt: a.createdAt.toISOString() })),
  };
}

// ---------- writing

type NewInput = {
  name: string; email?: string | null; phone?: string | null; source: Row['source']; sourceDetail?: string | null;
  campaign?: string | null; intent?: string | null; inboxItemId?: string | null;
};

/** Which existing contact an email or phone belongs to, by normalised key. */
export async function findDuplicate(tx: Tx, brandId: string, eKey: string | null, pKey: string | null): Promise<string | null> {
  for (const [col, key] of [[crmContacts.emailKey, eKey], [crmContacts.phoneKey, pKey]] as const) {
    if (!key) continue;
    const [r] = await tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.brandId, brandId), eq(col, key)));
    if (r) return r.id;
  }
  return null;
}

/** Parses and cleans one email and phone; throws ValidationError with a message that does not echo the value. */
export function checkReach(email: string | null | undefined, phone: string | null | undefined) {
  const e = email?.trim() ? email : null;
  const p = phone?.trim() ? phone : null;
  const eKey = e ? emailKey(e) : null;
  const pKey = p ? phoneKey(p) : null;
  if (e && !eKey) throw new ValidationError('That is not a valid email address');
  if (p && !pKey) throw new ValidationError('That is not a valid phone number (7 to 15 digits)');
  return { email: e ? cleanEmail(e) : null, emailKey: eKey, phone: p ? cleanPhone(p) : null, phoneKey: pKey };
}

/** Inserts a contact (duplicates already ruled out), with its first timeline entry and score. */
export async function insertContact(tx: Tx, brandId: string, i: NewInput, activity: { kind: 'created' | 'converted' | 'imported'; detail: string }): Promise<string> {
  const reach = checkReach(i.email, i.phone);
  const name = cleanCut(plainText(i.name), 120) || (reach.email ?? 'Unnamed');
  const [row] = await tx.insert(crmContacts).values({
    brandId, name, ...reach, source: i.source, sourceDetail: i.sourceDetail ? cleanCut(i.sourceDetail, 120) : null,
    campaign: i.campaign ? cleanCut(i.campaign, 120) : null, intent: i.intent ? cleanCut(i.intent, 300) : null, inboxItemId: i.inboxItemId ?? null, createdBy: currentActor(),
  }).returning({ id: crmContacts.id });
  await log(tx, brandId, row!.id, activity.kind, activity.detail);
  await rescore(tx, brandId, row!.id);
  return row!.id;
}

export async function createContact(tx: Tx, brandId: string, i: z.infer<typeof C.NewContact>): Promise<string> {
  const reach = checkReach(i.email, i.phone);
  const dup = await findDuplicate(tx, brandId, reach.emailKey, reach.phoneKey);
  if (dup) throw new ConflictError(`This email or phone already belongs to a contact (${dup})`);
  const id = await insertContact(tx, brandId, { ...i, source: i.source }, { kind: 'created', detail: i.source === 'form' ? 'Added from a form' : 'Added by hand' });
  await trail(tx, brandId, 'crm.contact_created', id);
  return id;
}

/** Turns an Inbox lead into a contact. One contact per item: converting twice is a conflict, not a second contact. */
export async function convertFromInbox(tx: Tx, brandId: string, inboxItemId: string): Promise<string> {
  const item = isUuid(inboxItemId) ? await leadItem(tx, brandId, inboxItemId) : null;
  if (!item) throw new NotFoundError('inbox_item', inboxItemId, 'That inbox item is not a lead of this brand');
  const [have] = await tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.brandId, brandId), eq(crmContacts.inboxItemId, item.id)));
  if (have) throw new ConflictError('This inbox item is already a contact');
  const id = await insertContact(tx, brandId, {
    name: item.authorName, source: 'inbox', sourceDetail: item.kind === 'dm' ? `${item.platform} message` : `${item.platform} comment`, intent: item.body, inboxItemId: item.id,
  }, { kind: 'converted', detail: `Converted from an inbox ${item.kind === 'dm' ? 'message' : 'comment'} on ${item.platform}` });
  await trail(tx, brandId, 'crm.contact_converted', id);
  return id;
}

export async function setStage(tx: Tx, brandId: string, id: string, stage: Stage, reason?: string): Promise<void> {
  const r = await getContact(tx, brandId, id);
  if (stage === 'disqualified' && !reason?.trim()) throw new ValidationError('Say why the lead is disqualified');
  if (r.stage === stage) return;
  await tx.update(crmContacts).set({ stage, disqualifiedReason: stage === 'disqualified' ? cleanCut(reason!, 300) : null, updatedAt: new Date() }).where(eq(crmContacts.id, id));
  await log(tx, brandId, id, 'stage', `Stage ${r.stage} to ${stage}`);
  await rescore(tx, brandId, id);
  await trail(tx, brandId, 'crm.stage_changed', id);
}

export async function assign(tx: Tx, brandId: string, id: string, assignee: string | null): Promise<void> {
  const r = await getContact(tx, brandId, id);
  const name = assignee ? who(assignee) : null;
  await tx.update(crmContacts).set({ assignee: name || null, assignedAt: name ? new Date() : null, updatedAt: new Date() }).where(eq(crmContacts.id, id));
  await log(tx, brandId, id, 'assigned', name ? `Assigned to ${name}` : 'Owner removed');
  if (name && r.stage === 'new') await tx.update(crmContacts).set({ stage: 'contacted' }).where(eq(crmContacts.id, id)).then(() => log(tx, brandId, id, 'stage', 'Stage new to contacted'));
  await trail(tx, brandId, 'crm.assigned', id);
}

export async function setNext(tx: Tx, brandId: string, id: string, nextAction: string | null): Promise<void> {
  await getContact(tx, brandId, id);
  await tx.update(crmContacts).set({ nextAction: nextAction?.trim() ? cleanCut(nextAction, 160) : null, updatedAt: new Date() }).where(eq(crmContacts.id, id));
}

export async function addNote(tx: Tx, brandId: string, id: string, body: string): Promise<void> {
  await getContact(tx, brandId, id);
  const text = cleanCut(body, 2000);
  if (!text) throw new ValidationError('The note is empty');
  await tx.insert(crmNotes).values({ brandId, contactId: id, body: text, author: currentActor() });
  await log(tx, brandId, id, 'note', 'Note added');
}

/**
 * Records consent, or its withdrawal, as a new row. A consent needs what it was for, how it was given and proof; the time cannot be
 * in the future. Withdrawal needs no proof beyond a note of how it came.
 */
export async function recordConsent(tx: Tx, brandId: string, id: string, c: z.infer<typeof C.NewConsent>): Promise<void> {
  await getContact(tx, brandId, id);
  const at = c.at ? new Date(c.at) : new Date();
  if (Number.isNaN(at.getTime())) throw new ValidationError('The consent time is not a valid time');
  if (at.getTime() > Date.now() + 60_000) throw new ValidationError('The consent time cannot be in the future');
  await tx.insert(crmConsents).values({ brandId, contactId: id, channel: c.channel, purpose: cleanCut(c.purpose, 200), status: c.status, method: c.method, proof: cleanCut(c.proof, 500), consentedAt: at, recordedBy: currentActor() });
  await log(tx, brandId, id, 'consent', `${c.status === 'granted' ? 'Consent recorded' : 'Consent withdrawn'} for ${c.channel}`);
  await rescore(tx, brandId, id);
  await trail(tx, brandId, c.status === 'granted' ? 'crm.consent_recorded' : 'crm.consent_withdrawn', id);
}

// ---------- what other modules read (through index.ts)

/**
 * Whether a message or journey step may reach this contact on this channel: only when the latest consent record for the channel is
 * `granted`. Journeys and any sender must ask this before every send; no record means no.
 */
export async function hasConsent(tx: Tx, brandId: string, contactId: string, channel: (typeof crmConsents.$inferSelect)['channel']): Promise<boolean> {
  if (!isUuid(contactId)) return false;
  const rows = await tx.select().from(crmConsents).where(and(eq(crmConsents.brandId, brandId), eq(crmConsents.contactId, contactId), eq(crmConsents.channel, channel)));
  return currentConsent(rows).some((c) => c.status === 'granted');
}

/** For Today's leads tile: leads still new, all open leads, and those past the first-owner SLA. */
export async function leadsSummary(tx: Tx, brandId: string, now = new Date()): Promise<{ newLeads: number; open: number; breached: number }> {
  const rows = await tx.select().from(crmContacts).where(eq(crmContacts.brandId, brandId));
  const open = rows.filter((r) => !CLOSED.includes(r.stage));
  return { newLeads: rows.filter((r) => r.stage === 'new').length, open: open.length, breached: rows.filter((r) => slaOf(r, now).state === 'breach').length };
}
