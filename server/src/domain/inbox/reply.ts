// The reply to an item: draft (model, from approved facts only), edit, approve, send, and what to do when the outcome is unknown.
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/inbox.ts';
import type { ApprovedFact } from '../../contracts/common.ts';
import { inboxItems, inboxReplies, type ReplyFlag } from '../../db/schema/inbox.ts';
import { withBrand, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { logger } from '../../log.ts';
import { cleanCut, plainText } from '../../text/normalise.ts';
import { approveReply, replyHash, validReplyApproval, type ReplyTarget } from '../approve/index.ts';
import { audit, replyAuthor } from '../audit/index.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { ConnectorError, getChannel } from '../publish/index.ts';
import { composeReply, reflag, REPLY_MAX } from './draft.ts';
import { getItem, targetOf, type Item } from './items.ts';
import { effectiveState } from './reply-state.ts';
import { sourceFor } from './source.ts';
import { HUMAN_ONLY_LABEL } from './triage.ts';
import { currentActor } from '../../auth/context.ts';

export type Reply = typeof inboxReplies.$inferSelect;

export async function findReply(tx: Tx, brandId: string, itemId: string): Promise<Reply | null> {
  const [r] = await tx.select().from(inboxReplies).where(and(eq(inboxReplies.itemId, itemId), eq(inboxReplies.brandId, brandId)));
  return r ?? null;
}

export const targetFor = (i: Item, r: Reply): ReplyTarget => ({ replyId: r.id, revision: r.revision, channelId: i.channelId, targetExternalId: i.externalId, kind: i.kind, text: r.text });

/** Why no reply may be written or sent for the item, or null. */
export function cannotReply(i: Item): string | null {
  if (i.humanOnly) return HUMAN_ONLY_LABEL[i.humanOnly];
  if (i.category === 'spam') return 'This is spam. Hide it instead of answering it.';
  return null;
}
const mustBeAnswerable = (i: Item) => {
  const why = cannotReply(i);
  if (why) throw new ConflictError(why);
};

const factsOf = (facts: ApprovedFact[], ids: string[]) => facts.filter((f) => ids.includes(f.id));
const label = (f: ApprovedFact) => [f.subjectName, f.field].filter(Boolean).join(' · ') || f.field;

export async function replyView(tx: Tx, brandId: string, i: Item, r: Reply | null, facts: ApprovedFact[]): Promise<z.infer<typeof C.Reply> | null> {
  if (!r) return null;
  const now = new Date();
  const approval = await validReplyApproval(tx, brandId, targetFor(i, r));
  return {
    revision: r.revision, text: r.text, state: effectiveState(r, now) as z.infer<typeof C.ReplyState>, origin: r.origin, flags: r.flags,
    facts: factsOf(facts, r.factIds).map((f) => ({ id: f.id, label: label(f), value: `${typeof f.value === 'string' ? f.value : JSON.stringify(f.value)}${f.unit ? ` ${f.unit}` : ''}` })),
    payloadHash: replyHash(targetFor(i, r)), approved: !!approval && (r.state === 'approved' || r.state === 'failed'), approvalExpiresAt: approval?.expiresAt?.toISOString() ?? null,
    sentAt: r.sentAt?.toISOString() ?? null, externalId: r.externalId, error: r.error, retryable: r.retryable,
  };
}

const LOCKED = ['sending', 'sent', 'unknown'];
const editable = (r: Reply | null) => {
  if (r && LOCKED.includes(r.state)) throw new ConflictError(r.state === 'sent' ? 'This reply was already sent' : 'This reply is being sent, or its outcome is not known yet');
};

/** Drafts a reply with one model call (paid, capped). The model sees the customer's words as data and the brand's approved facts as its only knowledge. Replaces an unsent draft. */
export async function draftReply(brandId: string, itemId: string): Promise<void> {
  const { item, facts } = await withBrand(brandId, async (tx) => {
    const item = await getItem(tx, brandId, itemId);
    mustBeAnswerable(item);
    editable(await findReply(tx, brandId, itemId));
    return { item, facts: await approvedFacts(tx, brandId) };
  });
  const draft = await composeReply({ brandId, authorName: item.authorName, body: item.body, kind: item.kind, facts });
  if (!plainText(draft.text)) throw new ConflictError('The model gave no reply: write one yourself');
  await withBrand(brandId, async (tx) => {
    const again = await getItem(tx, brandId, itemId);
    mustBeAnswerable(again);
    const before = await findReply(tx, brandId, itemId);
    editable(before);
    const v = { text: draft.text, factIds: draft.factIds, flags: draft.flags, origin: 'model' as const, state: 'draft' as const, error: null, retryable: false, updatedAt: new Date() };
    if (before) await tx.update(inboxReplies).set({ ...v, revision: before.revision + 1 }).where(eq(inboxReplies.id, before.id));
    else await tx.insert(inboxReplies).values({ brandId, itemId, idempotencyKey: randomUUID(), ...v });
    await audit(tx, { brandId, actor: currentActor(), action: 'inbox.reply.draft', objectType: 'inbox_item', objectId: itemId, result: 'ok', reason: `${draft.flags.length} flagged` });
  });
}

/** The owner's own text. Whatever flag still applies to a sentence still in it stays; every number is checked again. A failed reply goes back to draft. */
export async function editReply(tx: Tx, brandId: string, itemId: string, text: string): Promise<Reply> {
  const item = await getItem(tx, brandId, itemId);
  mustBeAnswerable(item);
  const clean = cleanCut(text, REPLY_MAX);
  if (!plainText(clean)) throw new ValidationError('A reply needs some text');
  const before = await findReply(tx, brandId, itemId);
  editable(before);
  const facts = await approvedFacts(tx, brandId);
  const factIds = (before?.factIds ?? []).filter((id) => facts.some((f) => f.id === id));
  const flags = reflag(clean, before?.flags ?? [], factsOf(facts, factIds), item.body);
  const v = { text: clean, factIds, flags, origin: 'owner' as const, state: 'draft' as const, error: null, retryable: false, updatedAt: new Date() };
  let row: Reply;
  if (before) [row] = await tx.update(inboxReplies).set({ ...v, revision: before.revision + 1 }).where(eq(inboxReplies.id, before.id)).returning();
  else [row] = await tx.insert(inboxReplies).values({ brandId, itemId, idempotencyKey: randomUUID(), ...v }).returning();
  await audit(tx, { brandId, actor: currentActor(), action: 'inbox.reply.edit', objectType: 'inbox_item', objectId: itemId, result: 'ok' });
  return row!;
}

/** The facts the reply cites that are not approved today. */
const lapsedFacts = (r: Reply, facts: ApprovedFact[]) => r.factIds.filter((id) => !facts.some((f) => f.id === id));

export async function approveItemReply(tx: Tx, brandId: string, itemId: string, i: { revision: number; payloadHash: string }): Promise<Reply> {
  const item = await getItem(tx, brandId, itemId);
  mustBeAnswerable(item);
  const r = await findReply(tx, brandId, itemId);
  if (!r) throw new NotFoundError('inbox_reply', itemId);
  if (r.revision !== i.revision) throw new ConflictError('The reply changed since you opened it: reload it');
  if (r.state !== 'draft') throw new ConflictError(r.state === 'approved' ? 'This reply is already approved' : 'This reply cannot be approved now');
  if (r.flags.length) throw new ConflictError(`Not backed by an approved fact: ${r.flags.map((f) => `"${f.text}"`).join(', ')}. Reword or remove it, or approve the fact in Brand first.`);
  if (lapsedFacts(r, await approvedFacts(tx, brandId)).length) throw new ConflictError('A fact this reply cites is no longer approved');
  await approveReply(tx, brandId, targetFor(item, r), i.payloadHash,await replyAuthor(tx,brandId,itemId));
  const [row] = await tx.update(inboxReplies).set({ state: 'approved', updatedAt: new Date() }).where(and(eq(inboxReplies.id, r.id), eq(inboxReplies.state, 'draft'))).returning();
  if (!row) throw new ConflictError('This reply was changed at the same moment: reload it');
  return row;
}

type Claimed = { item: Item; reply: Reply; s: Awaited<ReturnType<typeof sourceFor>> };

/**
 * Sends the approved reply. In one transaction it asks the gate (validApproval's reply form) for exactly this text, target and account, checks the
 * cited facts are still approved, and claims the reply (approved or retryable failed, to sending). The platform is called after that, once: a typed refusal
 * (login, scope, rate limit) is a failure that can be retried; anything else, a timeout above all, is an unknown outcome that is never sent again until
 * the owner says whether it posted.
 */
export async function sendReply(brandId: string, itemId: string): Promise<Reply> {
  const claim: Claimed = await withBrand(brandId, async (tx) => {
    const item = await getItem(tx, brandId, itemId);
    mustBeAnswerable(item);
    const r = await findReply(tx, brandId, itemId);
    if (!r) throw new NotFoundError('inbox_reply', itemId);
    if (!(r.state === 'approved' || (r.state === 'failed' && r.retryable))) throw new ConflictError(r.state === 'draft' ? 'Approve the reply first' : `This reply cannot be sent: it is ${effectiveState(r, new Date())}`);
    if (r.flags.length) throw new ConflictError('The reply still has a statement no approved fact backs');
    if (!(await validReplyApproval(tx, brandId, targetFor(item, r)))) throw new ConflictError('There is no valid approval of this reply: approve it again');
    if (lapsedFacts(r, await approvedFacts(tx, brandId)).length) throw new ConflictError('A fact this reply cites is no longer approved');
    const channel = await getChannel(tx, brandId, item.channelId);
    if (channel.status !== 'connected') throw new ConflictError('The channel is not connected');
    const s = await sourceFor(tx, brandId, channel);
    const cap = s.source.capability(channel.platform);
    if (item.kind === 'dm' ? !cap.dms : !cap.comments) throw new ConflictError(cap.reason ?? 'This channel cannot send this reply');
    const [claimed] = await tx.update(inboxReplies).set({ state: 'sending', claimedAt: new Date(), error: null, updatedAt: new Date() })
      .where(and(eq(inboxReplies.id, r.id), eq(inboxReplies.revision, r.revision), inArray(inboxReplies.state, ['approved', 'failed']))).returning();
    if (!claimed) throw new ConflictError('This reply is already being sent');
    await audit(tx, { brandId, actor: currentActor(), action: 'inbox.reply.send', objectType: 'inbox_item', objectId: itemId, result: 'ok', reason: `claimed revision ${r.revision}` });
    return { item, reply: claimed, s };
  });

  const { item, reply, s } = claim;
  const settle = (set: Partial<typeof inboxReplies.$inferInsert>, action: string, result: 'ok' | 'failed', reason?: string, done = false) =>
    withBrand(brandId, async (tx) => {
      const [row] = await tx.update(inboxReplies).set({ ...set, updatedAt: new Date() }).where(and(eq(inboxReplies.id, reply.id), eq(inboxReplies.state, 'sending'))).returning();
      if (done) await tx.update(inboxItems).set({ status: 'done', doneAt: new Date() }).where(and(eq(inboxItems.id, item.id), eq(inboxItems.brandId, brandId)));
      await audit(tx, { brandId, actor: currentActor(), action, objectType: 'inbox_item', objectId: itemId, result, ...(reason ? { reason } : {}) });
      return row ?? reply;
    });
  try {
    const out = await s.source.reply(s.channel, targetOf(item), reply.text, reply.idempotencyKey);
    return await settle({ state: 'sent', sentAt: new Date(), externalId: cleanCut(out.externalId, 200), error: null }, 'inbox.reply.sent', 'ok', undefined, true);
  } catch (e) {
    if (e instanceof ConnectorError && ['auth', 'scope', 'rate_limited', 'unsupported'].includes(e.kind)) {
      const message = cleanCut(e.message, 300);
      return settle({ state: 'failed', error: message, retryable: e.kind === 'rate_limited' }, 'inbox.reply.failed', 'failed', `${e.kind}: ${message}`);
    }
    logger.warn({ brandId, itemId, cause: e instanceof Error ? e.message : String(e) }, 'inbox: a reply has an unknown outcome');
    return settle({ state: 'unknown', error: 'The platform did not answer. The reply may or may not have been posted: check the thread.' }, 'inbox.reply.unknown', 'failed', 'unknown outcome; not retried');
  }
}

/** The owner checked the thread: the reply was posted (sent, and the item done) or it was not (it can be sent again, under its approval if it has not lapsed). */
export async function resolveUnknown(tx: Tx, brandId: string, itemId: string, posted: boolean): Promise<Reply> {
  await getItem(tx, brandId, itemId);
  const r = await findReply(tx, brandId, itemId);
  if (!r) throw new NotFoundError('inbox_reply', itemId);
  if (effectiveState(r, new Date()) !== 'unknown') throw new ConflictError('This reply has no unknown outcome to resolve');
  const set = posted ? { state: 'sent' as const, sentAt: new Date(), error: null } : { state: 'failed' as const, retryable: true, error: 'Confirmed not posted' };
  const [row] = await tx.update(inboxReplies).set({ ...set, updatedAt: new Date() }).where(and(eq(inboxReplies.id, r.id), inArray(inboxReplies.state, ['unknown', 'sending']))).returning();
  if (!row) throw new ConflictError('This reply changed at the same moment: reload it');
  if (posted) await tx.update(inboxItems).set({ status: 'done', doneAt: new Date() }).where(and(eq(inboxItems.id, itemId), eq(inboxItems.brandId, brandId)));
  await audit(tx, { brandId, actor: currentActor(), action: posted ? 'inbox.reply.confirmed_posted' : 'inbox.reply.confirmed_not_posted', objectType: 'inbox_item', objectId: itemId, result: 'ok' });
  return row;
}

export type { ReplyFlag };
