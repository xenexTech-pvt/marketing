// The gate for a public reply to a comment or message (Inbox). The same append-only approvals table, with the object type
// `inbox_reply`: Approve stores and checks the decision, and never reads the inbox. The caller works out the hash of exactly what
// would go out (text, target and account), so an edit, or a different target, no longer matches.
import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { approvals } from '../../db/schema/approve.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { getSettings } from './settings.ts';
import type { Approval } from './state.ts';
import { currentActor, actorUserId, principal } from '../../auth/context.ts';

/** A reply approval lapses quickly: the thread it answers moves on. */
export const REPLY_APPROVAL_HOURS = 48;

export type ReplyTarget = { replyId: string; revision: number; channelId: string; targetExternalId: string; kind: string; text: string };

/** Hex SHA-256 of exactly what a reply sends. The text is hashed as written: a different code point is a different reply. */
export const replyHash = (t: ReplyTarget): string =>
  createHash('sha256').update(JSON.stringify(['inbox_reply', t.replyId, t.revision, t.channelId.toLowerCase(), t.kind, t.targetExternalId, t.text])).digest('hex');

const latest = async (tx: Tx, brandId: string, replyId: string, revision: number): Promise<Approval | null> => {
  if (!isUuid(replyId)) return null;
  const [row] = await tx.select().from(approvals)
    .where(and(eq(approvals.brandId, brandId), eq(approvals.objectType, 'inbox_reply'), eq(approvals.objectId, replyId), eq(approvals.objectVersion, revision)))
    .orderBy(desc(approvals.seq)).limit(1);
  return row ?? null;
};

/** Records the owner's approval of this reply text for this target. Refused while approvals are paused. */
export async function approveReply(tx: Tx, brandId: string, t: ReplyTarget, sentHash: string, author?:string): Promise<Approval> {
  const settings=await getSettings(tx,brandId);
  const who=principal();
  if(who && actorUserId(author)===who.userId && !(who.isOwner && settings.ownerSelfApprove)) throw new ConflictError('Another person must approve this reply');
  if (settings.paused) throw new ConflictError('Approvals are paused for this brand');
  const hash = replyHash(t);
  if (hash !== sentHash) throw new ConflictError('The reply changed since you opened it: reload it');
  const before = await latest(tx, brandId, t.replyId, t.revision);
  const now = new Date();
  const [row] = await tx.insert(approvals).values({
    brandId, objectType: 'inbox_reply', objectId: t.replyId, objectVersion: t.revision, seq: (before?.seq ?? 0) + 1, payloadHash: hash,
    channelId: t.channelId, decision: 'approved', risk: 'medium', decidedBy: currentActor(), decidedAt: now, expiresAt: new Date(now.getTime() + REPLY_APPROVAL_HOURS * 3_600_000),
  }).onConflictDoNothing().returning();
  if (!row) throw new ConflictError('This reply was decided at the same moment: reload it');
  await audit(tx, { brandId, actor: currentActor(), action: 'approve.approved', objectType: 'inbox_reply', objectId: t.replyId, objectVersion: t.revision, result: 'ok', reason: `payload ${hash}` });
  return row;
}

/** The gate for a reply: its latest decision when it is an approval of exactly this text for this target that has not lapsed and is not paused, else null. */
export async function validReplyApproval(tx: Tx, brandId: string, t: ReplyTarget): Promise<Approval | null> {
  const a = await latest(tx, brandId, t.replyId, t.revision);
  if (a?.decision !== 'approved' || a.payloadHash !== replyHash(t) || a.channelId?.toLowerCase() !== t.channelId.toLowerCase()) return null;
  if (!a.expiresAt || a.expiresAt.getTime() <= Date.now()) return null;
  if ((await getSettings(tx, brandId)).paused) return null;
  return a;
}
