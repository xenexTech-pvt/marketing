// The gate for a journey's message template (Journeys). The same append-only approvals table, with the object type `journey_template`
// and the template's version as the object version: Approve stores and checks the decision and never reads journeys. The caller works
// out the hash of exactly what would go out (subject and body), so an edit, which bumps the version, no longer matches.
import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { approvals } from '../../db/schema/approve.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { getSettings } from './settings.ts';
import type { Approval } from './state.ts';
import { actorUserId, currentActor, principal } from '../../auth/context.ts';

/** A template approval lasts a month: a journey runs for days, and an old approval should not outlive the offer it carried. */
export const TEMPLATE_APPROVAL_DAYS = 30;

export type TemplateTarget = { templateId: string; journeyId: string; version: number; subject: string; body: string };

/** Hex SHA-256 of exactly what a template sends. Hashed as written: a different code point is a different template. */
export const templateHash = (t: TemplateTarget): string =>
  createHash('sha256').update(JSON.stringify(['journey_template', t.templateId, t.journeyId, t.version, t.subject, t.body])).digest('hex');

const latest = async (tx: Tx, brandId: string, templateId: string, version: number): Promise<Approval | null> => {
  if (!isUuid(templateId)) return null;
  const [row] = await tx.select().from(approvals)
    .where(and(eq(approvals.brandId, brandId), eq(approvals.objectType, 'journey_template'), eq(approvals.objectId, templateId), eq(approvals.objectVersion, version)))
    .orderBy(desc(approvals.seq)).limit(1);
  return row ?? null;
};

/** Records the approval of this version of a template. Refused while approvals are paused, and for the person who wrote this version. */
export async function approveTemplate(tx: Tx, brandId: string, t: TemplateTarget, sentHash: string, author?: string): Promise<Approval> {
  const settings = await getSettings(tx, brandId);
  const who = principal();
  if (who && actorUserId(author) === who.userId && !(who.isOwner && settings.ownerSelfApprove)) throw new ConflictError('Another person must approve this email');
  if (settings.paused) throw new ConflictError('Approvals are paused for this brand');
  const hash = templateHash(t);
  if (hash !== sentHash) throw new ConflictError('The email changed since you opened it: reload it');
  const before = await latest(tx, brandId, t.templateId, t.version);
  const now = new Date();
  const [row] = await tx.insert(approvals).values({
    brandId, objectType: 'journey_template', objectId: t.templateId, objectVersion: t.version, seq: (before?.seq ?? 0) + 1, payloadHash: hash,
    decision: 'approved', risk: 'medium', decidedBy: currentActor(), decidedAt: now, expiresAt: new Date(now.getTime() + TEMPLATE_APPROVAL_DAYS * 86_400_000),
  }).onConflictDoNothing().returning();
  if (!row) throw new ConflictError('This email was decided at the same moment: reload it');
  await audit(tx, { brandId, actor: currentActor(), action: 'approve.approved', objectType: 'journey_template', objectId: t.templateId, objectVersion: t.version, result: 'ok', reason: `payload ${hash}` });
  return row;
}

/** The gate for a template: its latest decision when it approves exactly this version and text, has not lapsed and approvals are not paused, else null. */
export async function validTemplateApproval(tx: Tx, brandId: string, t: TemplateTarget): Promise<Approval | null> {
  const a = await latest(tx, brandId, t.templateId, t.version);
  if (a?.decision !== 'approved' || a.payloadHash !== templateHash(t)) return null;
  if (!a.expiresAt || a.expiresAt.getTime() <= Date.now()) return null;
  if ((await getSettings(tx, brandId)).paused) return null;
  return a;
}
