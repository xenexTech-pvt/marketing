// One email of one enrolment. Every send goes through here, in this order, and refuses at the first check that fails:
// consent, suppression, the approved template, quiet hours, the frequency cap. The send is claimed in the database before the mail
// leaves; a claim that was never answered is an unknown outcome and the mail is never sent again.
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { sendMail, type Mail } from '../../auth/mailer.ts';
import { journeySends, journeyTemplates, type JourneyStep } from '../../db/schema/journeys.ts';
import { currentTenantId, withBrand } from '../../db/tenant.ts';
import { logger } from '../../log.ts';
import { validTemplateApproval } from '../approve/index.ts';
import { audit } from '../audit/index.ts';
import { getBrand } from '../brands/index.ts';
import { contactsSource, type JourneyContacts } from './contacts.ts';
import { FOOTER, getRow, isSuppressed, type Journey } from './store.ts';
import { unsubscribeToken, unsubscribeUrl } from './unsubscribe.ts';

/** The mail left, or it certainly did not (nothing reached a server). Anything else a mailer throws is an unknown outcome. */
export class NotSentError extends Error {}
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EDNS']);
const certainlyNotSent = (e: unknown) => e instanceof NotSentError || NOT_SENT.has((e as { code?: string } | null)?.code ?? '');

export type Deps = { contacts: JourneyContacts; mail: (m: Mail) => Promise<void>; now: () => Date };
export const defaultDeps = (): Deps => ({ contacts: contactsSource(), mail: sendMail, now: () => new Date() });
/** Tests replace the mailer and the clock here; without it the real ones run. */
export const testDeps: { current?: Partial<Deps> } = {};
export const depsNow = (): Deps => ({ ...defaultDeps(), ...testDeps.current });

export type Outcome =
  | { kind: 'sent' }
  | { kind: 'skipped'; reason: string; ends: boolean }
  | { kind: 'defer'; until: Date }
  | { kind: 'wait'; reason: string }
  | { kind: 'unknown' }
  | { kind: 'failed'; reason: string };

const localHour = (at: Date, timezone: string): number => {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(at)) % 24;
  } catch {
    return at.getUTCHours(); // an invalid timezone reads as UTC
  }
};
const inQuiet = (hour: number, start: number, end: number) => (start < end ? hour >= start && hour < end : hour >= start || hour < end);

/** The first instant after `at` that is outside quiet hours, found in 15 minute steps. Null when it is not quiet. */
export function quietUntil(j: Pick<Journey, 'quietStart' | 'quietEnd'>, timezone: string, at: Date): Date | null {
  if (j.quietStart === null || j.quietEnd === null || !inQuiet(localHour(at, timezone), j.quietStart, j.quietEnd)) return null;
  let t = at.getTime();
  for (let i = 0; i < 96; i++) {
    t += 15 * 60_000;
    if (!inQuiet(localHour(new Date(t), timezone), j.quietStart, j.quietEnd)) return new Date(t);
  }
  return new Date(t);
}

type Claim =
  | { go: false; outcome: Outcome }
  | { go: true; sendId: string; mail: Mail };

const fill = (s: string, name: string) => s.replaceAll('{name}', name.split(/\s+/)[0] ?? name);

export async function attemptSend(brandId: string, enrolmentId: string, journey: Journey, contactId: string, step: Extract<JourneyStep, { kind: 'message' }>, deps: Deps): Promise<Outcome> {
  const skip = async (reason: string, ends: boolean, templateId: string, version: number): Promise<Outcome> => {
    await withBrand(brandId, (tx) =>
      tx.insert(journeySends).values({ brandId, journeyId: journey.id, enrolmentId, stepId: step.id, contactId, templateId, templateVersion: version, state: 'skipped', reason }).onConflictDoNothing());
    return { kind: 'skipped', reason, ends };
  };
  // 1. Consent first, from the contacts source's own record, before anything else about the send is looked at.
  const [contact, consent] = await Promise.all([deps.contacts.snapshot(brandId, contactId), deps.contacts.consent(brandId, contactId)]);
  const tpl = await withBrand(brandId, async (tx) => (await tx.select().from(journeyTemplates).where(and(eq(journeyTemplates.brandId, brandId), eq(journeyTemplates.id, step.templateId))))[0]);
  if (!tpl) return { kind: 'wait', reason: 'the email no longer exists' };
  if (!contact || !consent.granted || !consent.evidence) return skip('no_consent', true, tpl.id, tpl.version);
  if (!contact.email) return skip('no_email', true, tpl.id, tpl.version);
  const email = contact.email;
  const tenantId = await currentTenantId();

  const claim: Claim = await withBrand(brandId, async (tx): Promise<Claim> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`journey-send:${brandId}:${contactId}`}))`); // two enrolments of one contact count each other's sends
    const [prior] = await tx.select().from(journeySends).where(and(eq(journeySends.brandId, brandId), eq(journeySends.enrolmentId, enrolmentId), eq(journeySends.stepId, step.id)));
    if (prior) {
      // Already sent: carry on. Claimed and never answered, or answered unknown: nobody knows, and it is not sent again.
      if (prior.state === 'sent') return { go: false, outcome: { kind: 'sent' } };
      if (prior.state === 'skipped') return { go: false, outcome: { kind: 'skipped', reason: prior.reason ?? 'skipped', ends: false } };
      if (prior.state === 'failed') return { go: false, outcome: { kind: 'failed', reason: prior.reason ?? 'failed' } };
      if (prior.state === 'sending') await tx.update(journeySends).set({ state: 'unknown', reason: 'the send was claimed and never answered' }).where(eq(journeySends.id, prior.id));
      return { go: false, outcome: { kind: 'unknown' } };
    }
    if (await isSuppressed(tx, brandId, email)) {
      await tx.insert(journeySends).values({ brandId, journeyId: journey.id, enrolmentId, stepId: step.id, contactId, templateId: tpl.id, templateVersion: tpl.version, state: 'skipped', reason: 'suppressed' });
      return { go: false, outcome: { kind: 'skipped', reason: 'suppressed', ends: true } };
    }
    const target = { templateId: tpl.id, journeyId: tpl.journeyId, version: tpl.version, subject: tpl.subject, body: tpl.body };
    if (!(await validTemplateApproval(tx, brandId, target))) return { go: false, outcome: { kind: 'wait', reason: 'the email is not approved at its current version' } };
    const now = deps.now();
    const until = quietUntil(journey, (await getBrand(tx, brandId)).timezone, now);
    if (until) return { go: false, outcome: { kind: 'defer', until } };
    const since = new Date(now.getTime() - journey.capDays * 86_400_000);
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(journeySends)
      .where(and(eq(journeySends.brandId, brandId), eq(journeySends.contactId, contactId), inArray(journeySends.state, ['sending', 'sent', 'unknown']), gte(journeySends.createdAt, since)));
    if (n >= journey.capMax) {
      await tx.insert(journeySends).values({ brandId, journeyId: journey.id, enrolmentId, stepId: step.id, contactId, templateId: tpl.id, templateVersion: tpl.version, state: 'skipped', reason: 'frequency_cap' });
      return { go: false, outcome: { kind: 'skipped', reason: 'frequency_cap', ends: false } };
    }
    const [row] = await tx.insert(journeySends).values({ brandId, journeyId: journey.id, enrolmentId, stepId: step.id, contactId, templateId: tpl.id, templateVersion: tpl.version, state: 'sending' }).returning();
    const link = unsubscribeUrl(unsubscribeToken({ tenantId, brandId, journeyId: journey.id, contactId }));
    return {
      go: true, sendId: row!.id,
      mail: {
        to: email, subject: fill(tpl.subject, contact.name), text: `${fill(tpl.body, contact.name)}\n\n--\n${FOOTER.replace('{link}', link)}`,
        headers: { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      },
    };
  });
  if (!claim.go) return claim.outcome;

  let state: 'sent' | 'unknown' | 'failed' = 'sent';
  let reason: string | null = null;
  try {
    await deps.mail(claim.mail);
  } catch (e) {
    state = certainlyNotSent(e) ? 'failed' : 'unknown';
    reason = state === 'failed' ? 'the mail server could not be reached' : 'the mail server did not answer: it may have gone';
    logger.error({ err: e, brandId, enrolmentId }, 'journeys: send did not complete');
  }
  await withBrand(brandId, async (tx) => {
    await tx.update(journeySends).set({ state, reason, sentAt: state === 'sent' ? deps.now() : null }).where(eq(journeySends.id, claim.sendId));
    await audit(tx, { brandId, actor: 'system', action: `journeys.email.${state}`, objectType: 'journey_send', objectId: claim.sendId, result: state === 'sent' ? 'ok' : 'failed', ...(reason ? { reason } : {}) });
  });
  return state === 'sent' ? { kind: 'sent' } : state === 'failed' ? { kind: 'failed', reason: reason! } : { kind: 'unknown' };
}

/** Used by advance to read the journey a send belongs to. */
export const journeyOf = (brandId: string, id: string) => withBrand(brandId, (tx) => getRow(tx, brandId, id));
