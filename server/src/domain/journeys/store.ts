// Journeys, their email templates, suppressions and the preview before activation. Brand data: every function runs inside withBrand.
import type { z } from '@hono/zod-openapi';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { actorUserId, currentActor, principal } from '../../auth/context.ts';
import type * as C from '../../contracts/journeys.ts';
import {
  journeyEnrolments, journeySends, journeySuppressions, journeyTemplates, journeys,
  type JourneyStep, type JourneyTrigger,
} from '../../db/schema/journeys.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { cleanCut, foldText, plainText } from '../../text/normalise.ts';
import { approveTemplate, templateHash, validTemplateApproval, type TemplateTarget } from '../approve/index.ts';
import { audit } from '../audit/index.ts';
import { getBrand } from '../brands/index.ts';
import { contactsSource } from './contacts.ts';

export type Journey = typeof journeys.$inferSelect;
export type Template = typeof journeyTemplates.$inferSelect;

/** What every send adds after the body. The link itself is made per contact at send time. */
export const FOOTER = 'You are receiving this because you agreed to hear from us. Unsubscribe: {link}';
export const emailKey = (email: string): string => foldText(email);

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const targetOf = (t: Template): TemplateTarget => ({ templateId: t.id, journeyId: t.journeyId, version: t.version, subject: t.subject, body: t.body });

// ---------- views

async function metricsOf(tx: Tx, brandId: string, journeyIds: string[]): Promise<Map<string, z.infer<typeof C.Metrics>>> {
  const out = new Map<string, z.infer<typeof C.Metrics>>(journeyIds.map((id) => [id, { enrolled: 0, active: 0, completed: 0, sent: 0, refused: 0, unknown: 0, optOuts: 0 }]));
  const enr = await tx.select({ journeyId: journeyEnrolments.journeyId, state: journeyEnrolments.state, n: sql<number>`count(*)::int` })
    .from(journeyEnrolments).where(eq(journeyEnrolments.brandId, brandId)).groupBy(journeyEnrolments.journeyId, journeyEnrolments.state);
  const snd = await tx.select({ journeyId: journeySends.journeyId, state: journeySends.state, n: sql<number>`count(*)::int` })
    .from(journeySends).where(eq(journeySends.brandId, brandId)).groupBy(journeySends.journeyId, journeySends.state);
  const sup = await tx.select({ journeyId: journeySuppressions.journeyId, n: sql<number>`count(*)::int` })
    .from(journeySuppressions).where(and(eq(journeySuppressions.brandId, brandId), eq(journeySuppressions.reason, 'unsubscribed'))).groupBy(journeySuppressions.journeyId);
  for (const r of enr) {
    const m = out.get(r.journeyId);
    if (!m) continue;
    m.enrolled += r.n;
    if (r.state === 'active') m.active += r.n;
    if (r.state === 'completed' || r.state === 'goal') m.completed += r.n;
  }
  for (const r of snd) {
    const m = out.get(r.journeyId);
    if (!m) continue;
    if (r.state === 'sent') m.sent += r.n;
    if (r.state === 'skipped') m.refused += r.n;
    if (r.state === 'unknown' || r.state === 'sending') m.unknown += r.n;
  }
  for (const r of sup) if (r.journeyId && out.has(r.journeyId)) out.get(r.journeyId)!.optOuts += r.n;
  return out;
}

const toJourney = (j: Journey, metrics: z.infer<typeof C.Metrics>): z.infer<typeof C.Journey> => ({
  id: j.id, name: j.name, state: j.state, trigger: j.trigger, audience: j.audience, goal: j.goal, steps: j.steps,
  quietStart: j.quietStart, quietEnd: j.quietEnd, capMax: j.capMax, capDays: j.capDays, maxDays: j.maxDays,
  startedBy: j.startedBy, startedAt: iso(j.startedAt), createdAt: j.createdAt.toISOString(), metrics,
});

async function toTemplate(tx: Tx, brandId: string, t: Template): Promise<z.infer<typeof C.Template>> {
  const ok = await validTemplateApproval(tx, brandId, targetOf(t));
  return {
    id: t.id, journeyId: t.journeyId, name: t.name, subject: t.subject, body: t.body, version: t.version, editedBy: t.editedBy,
    payloadHash: templateHash(targetOf(t)), approved: !!ok, approvedBy: ok?.decidedBy ?? null, approvedAt: iso(ok?.decidedAt ?? null), expiresAt: iso(ok?.expiresAt ?? null), footer: FOOTER,
  };
}

export async function getRow(tx: Tx, brandId: string, id: string): Promise<Journey> {
  const [row] = isUuid(id) ? await tx.select().from(journeys).where(and(eq(journeys.brandId, brandId), eq(journeys.id, id))) : [];
  if (!row) throw new NotFoundError('journey', id);
  return row;
}

export async function templatesOf(tx: Tx, brandId: string, journeyId: string): Promise<Template[]> {
  return tx.select().from(journeyTemplates).where(and(eq(journeyTemplates.brandId, brandId), eq(journeyTemplates.journeyId, journeyId))).orderBy(asc(journeyTemplates.createdAt), asc(journeyTemplates.id));
}

export async function listJourneys(tx: Tx, brandId: string): Promise<z.infer<typeof C.List>> {
  const rows = await tx.select().from(journeys).where(eq(journeys.brandId, brandId)).orderBy(desc(journeys.createdAt), desc(journeys.id));
  const m = await metricsOf(tx, brandId, rows.map((r) => r.id));
  const [s] = await tx.select({ n: sql<number>`count(*)::int` }).from(journeySuppressions).where(eq(journeySuppressions.brandId, brandId));
  return { journeys: rows.map((r) => toJourney(r, m.get(r.id)!)), suppressed: s?.n ?? 0 };
}

export async function journeyDetail(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.JourneyDetail>> {
  const j = await getRow(tx, brandId, id);
  const m = await metricsOf(tx, brandId, [j.id]);
  const templates = await Promise.all((await templatesOf(tx, brandId, id)).map((t) => toTemplate(tx, brandId, t)));
  return { ...toJourney(j, m.get(j.id)!), templates, timezone: (await getBrand(tx, brandId)).timezone };
}

// ---------- writing

const cleanName = (s: string, what: string) => {
  const n = cleanCut(s, 120);
  if (!plainText(n)) throw new ValidationError(`${what} cannot be empty`);
  return n;
};
const cleanBody = (s: string) => s.replace(/\r\n/g, '\n').trim();

function checkSteps(steps: JourneyStep[], templateIds: Set<string>): void {
  const seen = new Set<string>();
  for (const s of steps) {
    if (seen.has(s.id)) throw new ValidationError(`Two steps share the id ${s.id}`);
    seen.add(s.id);
    if (s.kind === 'message' && !templateIds.has(s.templateId)) throw new NotFoundError('journey_template', s.templateId, 'A step names an email that is not in this journey');
  }
}

function checkQuiet(start: number | null, end: number | null): void {
  if ((start === null) !== (end === null)) throw new ValidationError('Quiet hours need both a start and an end, or neither');
  if (start !== null && start === end) throw new ValidationError('Quiet hours cannot start and end at the same hour');
}

const WELCOME: { subject: string; body: string } = {
  subject: 'Thanks for getting in touch',
  body: 'Namaste {name}, thanks for asking about us. Would you like the price list and delivery dates? Just reply to this email.',
};

export async function createJourney(tx: Tx, brandId: string, input: z.infer<typeof C.Create>): Promise<z.infer<typeof C.JourneyDetail>> {
  const actor = currentActor();
  const [j] = await tx.insert(journeys).values({ brandId, name: cleanName(input.name, 'The name'), trigger: input.trigger as JourneyTrigger, createdBy: actor }).returning();
  if (input.from === 'lead-welcome') {
    const [t] = await tx.insert(journeyTemplates).values({ brandId, journeyId: j!.id, name: 'Welcome', ...WELCOME, editedBy: actor }).returning();
    await tx.update(journeys).set({
      steps: [
        { id: 'wait-1', kind: 'wait', minutes: 5 },
        { id: 'welcome', kind: 'message', templateId: t!.id },
        { id: 'wait-2', kind: 'wait', minutes: 24 * 60 },
        { id: 'replied', kind: 'branch', condition: { kind: 'replied' }, ifTrue: 'exit', ifFalse: 'continue' },
      ],
    }).where(eq(journeys.id, j!.id));
  }
  await audit(tx, { brandId, actor, action: 'journeys.created', objectType: 'journey', objectId: j!.id, result: 'ok' });
  return journeyDetail(tx, brandId, j!.id);
}

export async function updateJourney(tx: Tx, brandId: string, id: string, input: z.infer<typeof C.Update>): Promise<z.infer<typeof C.JourneyDetail>> {
  const j = await getRow(tx, brandId, id);
  if (j.state !== 'paused') throw new ConflictError('Pause the journey before changing it');
  const set: Partial<typeof journeys.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) set.name = cleanName(input.name, 'The name');
  if (input.trigger) set.trigger = input.trigger as JourneyTrigger;
  if (input.audience) set.audience = { stage: input.audience.stage ?? null };
  if (input.goal) set.goal = input.goal;
  if (input.steps) {
    checkSteps(input.steps as JourneyStep[], new Set((await templatesOf(tx, brandId, id)).map((t) => t.id)));
    set.steps = input.steps as JourneyStep[];
  }
  for (const k of ['quietStart', 'quietEnd', 'capMax', 'capDays', 'maxDays'] as const) if (input[k] !== undefined) (set as Record<string, unknown>)[k] = input[k];
  checkQuiet(set.quietStart !== undefined ? (set.quietStart as number | null) : j.quietStart, set.quietEnd !== undefined ? (set.quietEnd as number | null) : j.quietEnd);
  await tx.update(journeys).set(set).where(eq(journeys.id, id));
  await audit(tx, { brandId, actor: currentActor(), action: 'journeys.updated', objectType: 'journey', objectId: id, result: 'ok' });
  return journeyDetail(tx, brandId, id);
}

export async function getTemplate(tx: Tx, brandId: string, journeyId: string, templateId: string): Promise<Template> {
  const [t] = isUuid(templateId) && isUuid(journeyId)
    ? await tx.select().from(journeyTemplates).where(and(eq(journeyTemplates.brandId, brandId), eq(journeyTemplates.journeyId, journeyId), eq(journeyTemplates.id, templateId)))
    : [];
  if (!t) throw new NotFoundError('journey_template', templateId, 'Email not found');
  return t;
}

export async function createTemplate(tx: Tx, brandId: string, journeyId: string, input: z.infer<typeof C.TemplateCreate>): Promise<z.infer<typeof C.Template>> {
  const j = await getRow(tx, brandId, journeyId);
  if (j.state !== 'paused') throw new ConflictError('Pause the journey before changing it');
  const [t] = await tx.insert(journeyTemplates).values({ brandId, journeyId, name: cleanName(input.name, 'The name'), subject: cleanName(input.subject, 'The subject'), body: cleanBody(input.body), editedBy: currentActor() }).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'journeys.template.created', objectType: 'journey_template', objectId: t!.id, objectVersion: 1, result: 'ok' });
  return toTemplate(tx, brandId, t!);
}

export async function updateTemplate(tx: Tx, brandId: string, journeyId: string, templateId: string, input: z.infer<typeof C.TemplateUpdate>): Promise<z.infer<typeof C.Template>> {
  const j = await getRow(tx, brandId, journeyId);
  if (j.state !== 'paused') throw new ConflictError('Pause the journey before changing it');
  const t = await getTemplate(tx, brandId, journeyId, templateId);
  const subject = input.subject !== undefined ? cleanName(input.subject, 'The subject') : t.subject;
  const body = input.body !== undefined ? cleanBody(input.body) : t.body;
  if (subject === t.subject && body === t.body) return toTemplate(tx, brandId, t);
  const [row] = await tx.update(journeyTemplates).set({ subject, body, version: t.version + 1, editedBy: currentActor(), updatedAt: new Date() }).where(eq(journeyTemplates.id, t.id)).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'journeys.template.edited', objectType: 'journey_template', objectId: t.id, objectVersion: row!.version, result: 'ok' });
  return toTemplate(tx, brandId, row!);
}

/** Approves the template's current version, through Approve's gate. The hash the screen holds must still match. */
export async function approveTemplateVersion(tx: Tx, brandId: string, journeyId: string, templateId: string, input: z.infer<typeof C.TemplateApprove>): Promise<z.infer<typeof C.Template>> {
  const t = await getTemplate(tx, brandId, journeyId, templateId);
  if (input.version !== t.version) throw new ConflictError('The email changed since you opened it: reload it');
  await approveTemplate(tx, brandId, targetOf(t), input.payloadHash, t.editedBy);
  return toTemplate(tx, brandId, t);
}

// ---------- suppressions

export async function listSuppressions(tx: Tx, brandId: string): Promise<z.infer<typeof C.Suppressions>> {
  const rows = await tx.select().from(journeySuppressions).where(eq(journeySuppressions.brandId, brandId)).orderBy(desc(journeySuppressions.createdAt), desc(journeySuppressions.id)).limit(500);
  return { suppressions: rows.map((r) => ({ id: r.id, email: r.email, reason: r.reason, journeyId: r.journeyId, addedBy: r.addedBy, createdAt: r.createdAt.toISOString() })) };
}

export async function suppress(tx: Tx, brandId: string, email: string, reason: 'unsubscribed' | 'bounced' | 'complaint' | 'manual', journeyId: string | null): Promise<void> {
  const key = emailKey(email);
  if (!/^[^\s@]+@[^\s@]+$/.test(key)) throw new ValidationError('That is not an email address');
  await tx.insert(journeySuppressions).values({ brandId, email: key, reason, journeyId, addedBy: currentActor() }).onConflictDoNothing();
  await audit(tx, { brandId, actor: currentActor(), action: `journeys.suppressed.${reason}`, objectType: 'journey_suppression', objectId: key, result: 'ok' });
}

export async function removeSuppression(tx: Tx, brandId: string, id: string): Promise<void> {
  const [row] = isUuid(id) ? await tx.delete(journeySuppressions).where(and(eq(journeySuppressions.brandId, brandId), eq(journeySuppressions.id, id))).returning() : [];
  if (!row) throw new NotFoundError('journey_suppression', id);
  await audit(tx, { brandId, actor: currentActor(), action: 'journeys.suppression.removed', objectType: 'journey_suppression', objectId: row.email, result: 'ok' });
}

export const isSuppressed = async (tx: Tx, brandId: string, email: string): Promise<boolean> =>
  !!(await tx.select({ id: journeySuppressions.id }).from(journeySuppressions).where(and(eq(journeySuppressions.brandId, brandId), eq(journeySuppressions.email, emailKey(email)))).limit(1))[0];

// ---------- the check before activation

const hh = (n: number) => `${String(n).padStart(2, '0')}:00`;

/** The preview an Approver reads before starting: who would be sent to, who is left out and why, and what stops the start. Sends nothing. */
export async function sendCheck(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.Check>> {
  const j = await getRow(tx, brandId, id);
  const contacts = contactsSource();
  const ids = await contacts.audience(brandId, j.audience);
  const refused: z.infer<typeof C.Check>['refused'] = [];
  let noConsent = 0;
  let suppressed = 0;
  let sendingTo = 0;
  for (const cid of ids) {
    const [c, consent] = await Promise.all([contacts.snapshot(brandId, cid), contacts.consent(brandId, cid)]);
    const why = !c || !consent.granted || !consent.evidence ? 'no_consent' : !c.email ? 'no_email' : (await isSuppressed(tx, brandId, c.email)) ? 'suppressed' : null;
    if (why === null) sendingTo++;
    else {
      if (why === 'suppressed') suppressed++;
      else noConsent++;
      if (refused.length < 10) refused.push({ contactId: cid, reason: why });
    }
  }
  const blockers: string[] = [];
  const messages = j.steps.filter((s): s is Extract<JourneyStep, { kind: 'message' }> => s.kind === 'message');
  if (!messages.length) blockers.push('The journey has no email step');
  const templates = new Map((await templatesOf(tx, brandId, id)).map((t) => [t.id, t]));
  for (const s of messages) {
    const t = templates.get(s.templateId);
    if (!t) blockers.push('A step names an email that no longer exists');
    else if (!(await validTemplateApproval(tx, brandId, targetOf(t)))) blockers.push(`The email "${t.name}" is not approved at its current version`);
  }
  if (contacts.id === 'none') blockers.push('No contacts source is connected: there is no consent record to check');
  else if (sendingTo === 0) blockers.push('No contact in the audience has consent evidence');
  return {
    audience: ids.length, noConsent, suppressed, sendingTo,
    quietHours: j.quietStart === null || j.quietEnd === null ? 'None' : `No email from ${hh(j.quietStart)} to ${hh(j.quietEnd)}`,
    frequencyCap: `Max ${j.capMax} per ${j.capDays === 7 ? 'week' : `${j.capDays} days`} per contact`,
    blockers: [...new Set(blockers)], refused,
  };
}

// ---------- state

export async function startJourney(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.JourneyDetail>> {
  const j = await getRow(tx, brandId, id);
  if (j.state === 'active') return journeyDetail(tx, brandId, id);
  if (j.state === 'ended') throw new ConflictError('An ended journey cannot start again');
  const who = principal();
  const check = await sendCheck(tx, brandId, id);
  if (check.blockers.length) throw new ConflictError(`The journey cannot start: ${check.blockers.join('; ')}`);
  const now = new Date();
  await tx.update(journeys).set({ state: 'active', startedBy: currentActor(), startedAt: now, scannedAt: now, updatedAt: now }).where(eq(journeys.id, id));
  await audit(tx, { brandId, actor: currentActor(), action: 'journeys.started', objectType: 'journey', objectId: id, result: 'ok', reason: who ? `by ${actorUserId(currentActor()) ?? 'person'}` : undefined });
  return journeyDetail(tx, brandId, id);
}

export async function pauseJourney(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.JourneyDetail>> {
  const j = await getRow(tx, brandId, id);
  if (j.state === 'ended') throw new ConflictError('The journey has ended');
  if (j.state === 'active') {
    await tx.update(journeys).set({ state: 'paused', updatedAt: new Date() }).where(eq(journeys.id, id));
    await audit(tx, { brandId, actor: currentActor(), action: 'journeys.paused', objectType: 'journey', objectId: id, result: 'ok' });
  }
  return journeyDetail(tx, brandId, id);
}
