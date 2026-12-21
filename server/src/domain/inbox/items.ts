import type { z } from '@hono/zod-openapi';
import { and, desc, eq, sql } from 'drizzle-orm';
import type * as C from '../../contracts/inbox.ts';
import { inboxItems, inboxReplies } from '../../db/schema/inbox.ts';
import { isUuid, withBrand, withTenant, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { logger } from '../../log.ts';
import { cleanCut, plainText } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { getBrand, listBrands } from '../brands/index.ts';
import { ConnectorError, getChannel, listChannels, listPublished, type Channel } from '../publish/index.ts';
import { classifyPending } from './classify.ts';
import { effectiveState, type ItemRow } from './reply-state.ts';
import { sourceFor, type Capability, type Target } from './source.ts';
import { humanOnlyOf, slaDue } from './triage.ts';
import { currentActor } from '../../auth/context.ts';

export type Item = typeof inboxItems.$inferSelect;

const DAY = 86_400_000;
/** Comments are read from posts published in the last 30 days. */
const WINDOW_DAYS = 30;

export const toItem = (i: Item, replyState: string | null, now = new Date()): z.infer<typeof C.Item> => ({
  id: i.id, channelId: i.channelId, platform: i.platform, kind: i.kind, postUrl: i.postUrl, authorName: i.authorName, body: i.body,
  receivedAt: i.receivedAt.toISOString(), category: i.category, urgency: i.urgency, sentiment: i.sentiment, humanOnly: i.humanOnly,
  status: i.status, assignee: i.assignee, hidden: i.hidden, platformHidden: i.platformHidden, escalatedAt: i.escalatedAt?.toISOString() ?? null, escalationReason: i.escalationReason,
  slaDueAt: i.slaDueAt?.toISOString() ?? null, slaBreached: i.status !== 'done' && !!i.slaDueAt && i.slaDueAt.getTime() < now.getTime(),
  replyState: replyState as z.infer<typeof C.ReplyState> | null,
});

export async function findItem(tx: Tx, brandId: string, id: string): Promise<Item | null> {
  if (!isUuid(id)) return null;
  const [i] = await tx.select().from(inboxItems).where(and(eq(inboxItems.id, id), eq(inboxItems.brandId, brandId)));
  return i ?? null;
}
export async function getItem(tx: Tx, brandId: string, id: string): Promise<Item> {
  const i = await findItem(tx, brandId, id);
  if (!i) throw new NotFoundError('inbox_item', id);
  return i;
}

export const targetOf = (i: Item): Target => ({ externalId: i.externalId, kind: i.kind, postExternalId: i.postExternalId, authorExternalId: i.authorExternalId });

// ---------- the queue

const rank = sql`case ${inboxItems.status} when 'open' then 0 when 'waiting' then 1 else 2 end`;

export async function listInbox(tx: Tx, brandId: string, f: { status?: string; category?: string; assignee?: string; hidden?: string }): Promise<z.infer<typeof C.List>> {
  const now = new Date();
  const hidden = f.hidden === 'true';
  const rows = await tx.select({ item: inboxItems, reply: { state: inboxReplies.state, claimedAt: inboxReplies.claimedAt } })
    .from(inboxItems).leftJoin(inboxReplies, eq(inboxReplies.itemId, inboxItems.id))
    .where(and(
      eq(inboxItems.brandId, brandId), eq(inboxItems.hidden, hidden),
      f.status ? eq(inboxItems.status, f.status as Item['status']) : undefined,
      f.category ? eq(inboxItems.category, f.category as NonNullable<Item['category']>) : undefined,
      f.assignee ? eq(inboxItems.assignee, f.assignee) : undefined,
    ))
    // Open first, then by when the answer is due (no due time last), then newest.
    .orderBy(rank, sql`${inboxItems.slaDueAt} asc nulls last`, desc(inboxItems.receivedAt)).limit(200);
  const all = await tx.select({ status: inboxItems.status, humanOnly: inboxItems.humanOnly, hidden: inboxItems.hidden, due: inboxItems.slaDueAt, classified: inboxItems.classifiedAt })
    .from(inboxItems).where(eq(inboxItems.brandId, brandId));
  const live = all.filter((x) => !x.hidden);
  const counts = {
    open: live.filter((x) => x.status === 'open').length, waiting: live.filter((x) => x.status === 'waiting').length, done: live.filter((x) => x.status === 'done').length,
    humanOnly: live.filter((x) => x.status !== 'done' && x.humanOnly).length,
    breached: live.filter((x) => x.status !== 'done' && x.due && x.due.getTime() < now.getTime()).length,
    hidden: all.filter((x) => x.hidden).length, unclassified: all.filter((x) => !x.classified).length,
  };
  const channels = (await listChannels(tx, brandId)).filter((c) => c.status === 'connected' && (c.platform === 'facebook' || c.platform === 'instagram'));
  const capabilities: z.infer<typeof C.Capability>[] = [];
  let source: 'meta' | 'fake' = 'fake';
  for (const c of channels) {
    const s = await sourceFor(tx, brandId, c);
    source = s.source.id === 'meta' ? 'meta' : source;
    capabilities.push({ platform: c.platform, accountName: c.accountName, ...capabilityOf(s.source.capability(c.platform)) });
  }
  const brand = await getBrand(tx, brandId);
  return { items: rows.map((r) => toItem(r.item, r.reply ? effectiveState(r.reply as ItemRow, now) : null, now)), counts, capabilities, source, timezone: brand.timezone };
}
const capabilityOf = (c: Capability) => ({ comments: c.comments, dms: c.dms, reason: c.reason });

// ---------- pulling

export type SyncResult = z.infer<typeof C.SyncResult>;

/**
 * Pulls comments on the posts published in the last 30 days, and messages, from every connected Facebook and Instagram channel, and stores
 * what is new. Reads and pays nothing. A channel that fails is reported, and the others go on. A second pull stores nothing twice.
 */
export async function pullItems(brandId: string): Promise<{ fetched: number; added: number; errors: SyncResult['errors'] }> {
  const now = new Date();
  const plan = await withBrand(brandId, async (tx) => {
    const posts = await listPublished(tx, brandId, { from: new Date(now.getTime() - WINDOW_DAYS * DAY), to: new Date(now.getTime() + DAY) });
    const out: { channel: Channel; source: Awaited<ReturnType<typeof sourceFor>>; posts: typeof posts }[] = [];
    for (const c of (await listChannels(tx, brandId)).filter((c) => c.status === 'connected' && (c.platform === 'facebook' || c.platform === 'instagram')))
      try {
        out.push({ channel: c, source: await sourceFor(tx, brandId, c), posts: posts.filter((p) => p.channelId === c.id && p.externalId && !p.manual) });
      } catch (e) {
        out.push({ channel: c, source: null as never, posts: [] });
        logger.warn({ brandId, channelId: c.id, cause: e instanceof Error ? e.message : String(e) }, 'inbox: a channel login could not be opened');
      }
    return out;
  });
  let fetched = 0;
  let added = 0;
  const errors: SyncResult['errors'] = [];
  for (const p of plan) {
    if (!p.source) { errors.push({ channel: p.channel.accountName, message: 'The stored login could not be opened: reconnect the channel' }); continue; }
    const { source, channel } = p.source;
    const cap = source.capability(p.channel.platform);
    if (!cap.comments && !cap.dms) continue;
    try {
      const incoming = await source.pull(channel, p.posts.map((x) => x.externalId!), null);
      fetched += incoming.length;
      const byPost = new Map(p.posts.map((x) => [x.externalId!, x]));
      added += await withBrand(brandId, async (tx) => {
        let n = 0;
        for (const m of incoming) {
          if (m.kind === 'dm' && !cap.dms) continue;
          const post = m.postExternalId ? byPost.get(m.postExternalId) : undefined;
          const body = cleanCut(m.body, 2000);
          if (!plainText(body)) continue;
          const humanOnly = humanOnlyOf(body);
          const [row] = await tx.insert(inboxItems).values({
            brandId, channelId: p.channel.id, platform: p.channel.platform, kind: m.kind, externalId: cleanCut(m.externalId, 200), postExternalId: m.postExternalId,
            postUrl: post?.externalUrl ?? null, draftId: post?.draftId ?? null, authorName: cleanCut(m.authorName, 120) || 'Unknown', authorExternalId: m.authorExternalId,
            body, receivedAt: m.receivedAt, humanOnly, urgency: humanOnly ? 'high' : null, slaDueAt: slaDue(m.receivedAt, { category: null, urgency: humanOnly ? 'high' : null, humanOnly }),
          }).onConflictDoNothing().returning({ id: inboxItems.id });
          if (row) n++;
        }
        return n;
      });
    } catch (e) {
      // A reply is the only thing here that must never be repeated; a read can be, so every failure is just reported.
      errors.push({ channel: p.channel.accountName, message: e instanceof ConnectorError ? e.message : 'The channel could not be read' });
      logger.warn({ brandId, channelId: p.channel.id, kind: e instanceof ConnectorError ? e.kind : 'error' }, 'inbox: a pull failed');
    }
  }
  if (fetched || errors.length)
    await withBrand(brandId, (tx) => audit(tx, { brandId, actor: currentActor(), action: 'inbox.pull', objectType: 'inbox', objectId: brandId, result: errors.length ? 'failed' : 'ok', reason: `${fetched} fetched, ${added} new${errors.length ? `, ${errors.length} channel errors` : ''}` }));
  return { fetched, added, errors };
}

/** Pulls, then classifies what is waiting (one paid model call per 20 items; at most two calls). A failed classification leaves the items unclassified and is reported as an error. */
export async function syncInbox(brandId: string): Promise<SyncResult> {
  const pulled = await pullItems(brandId);
  let classified = 0;
  const errors = [...pulled.errors];
  for (let round = 0; round < 2; round++) {
    try {
      const r = await classifyPending(brandId);
      classified += r.classified;
      if (!r.remaining || !r.classified) break;
    } catch (e) {
      errors.push({ channel: 'Classification', message: e instanceof Error ? e.message : 'The items could not be classified' });
      break;
    }
  }
  const unclassified = await withBrand(brandId, async (tx) => (await tx.select({ n: sql<number>`count(*)::int` }).from(inboxItems).where(and(eq(inboxItems.brandId, brandId), sql`${inboxItems.classifiedAt} is null`)))[0]!.n);
  return { fetched: pulled.fetched, added: pulled.added, classified, unclassified, errors };
}

/** The scheduled check: reads every active brand's channels. It pays nothing, so nothing is classified until the owner syncs. One brand failing never stops the others. */
export async function pullAll(): Promise<void> {
  for (const b of (await withTenant(listBrands)).filter((b) => b.status === 'active'))
    try {
      await pullItems(b.id);
    } catch (err) {
      logger.error({ err, brandId: b.id }, 'inbox: pulling failed for one brand');
    }
}

// ---------- the owner's actions on an item

const act = async (tx: Tx, brandId: string, id: string, action: string, set: Partial<typeof inboxItems.$inferInsert>, reason?: string): Promise<Item> => {
  await getItem(tx, brandId, id);
  const [row] = await tx.update(inboxItems).set(set).where(and(eq(inboxItems.id, id), eq(inboxItems.brandId, brandId))).returning();
  await audit(tx, { brandId, actor: currentActor(), action: `inbox.${action}`, objectType: 'inbox_item', objectId: id, result: 'ok', ...(reason ? { reason } : {}) });
  return row!;
};

export async function assignItem(tx: Tx, brandId: string, id: string, assignee: string | null): Promise<Item> {
  const name = assignee === null ? null : cleanCut(assignee, 60);
  if (assignee !== null && !plainText(name ?? '')) throw new ValidationError('A name is needed to assign it; send null to clear');
  return act(tx, brandId, id, 'assign', { assignee: name }, name ?? 'unassigned');
}

export async function setStatus(tx: Tx, brandId: string, id: string, status: Item['status']): Promise<Item> {
  return act(tx, brandId, id, `status.${status}`, { status, doneAt: status === 'done' ? new Date() : null });
}

export async function escalateItem(tx: Tx, brandId: string, id: string, reason: string): Promise<Item> {
  const why = cleanCut(reason, 500);
  if (!plainText(why)) throw new ValidationError('An escalation needs a reason');
  const i = await getItem(tx, brandId, id);
  if (i.escalatedAt) throw new ConflictError('This is already escalated');
  return act(tx, brandId, id, 'escalate', { escalatedAt: new Date(), escalationReason: why, status: 'waiting', urgency: 'high' }, why);
}

/** Hides or shows the item in the queue; with onPlatform, hides the comment on the platform too (a comment only; the platform call comes first, and a refusal changes nothing). */
export async function hideItem(brandId: string, id: string, hidden: boolean, onPlatform: boolean): Promise<Item> {
  const plan = await withBrand(brandId, async (tx) => {
    const i = await getItem(tx, brandId, id);
    if (!onPlatform) return { item: i };
    if (i.kind !== 'comment') throw new ConflictError('Only a comment can be hidden on the platform');
    const channel = await getChannel(tx, brandId, i.channelId);
    return { item: i, s: await sourceFor(tx, brandId, channel) };
  });
  if (plan.s) {
    try {
      await plan.s.source.hide(plan.s.channel, targetOf(plan.item), hidden);
    } catch (e) {
      throw new ConflictError(e instanceof ConnectorError ? `The platform refused: ${e.message}` : 'The platform did not answer; nothing was changed');
    }
  }
  return withBrand(brandId, (tx) => act(tx, brandId, id, hidden ? 'hide' : 'unhide', { hidden, ...(onPlatform ? { platformHidden: hidden } : {}) }, onPlatform ? 'on the platform' : undefined));
}

// ---------- what other modules read (through index.ts)

/** An inbox item classified as a lead, as CRM reads it: who, where, what they said (cut short), and how urgent. */
export type LeadItem = { id: string; authorName: string; platform: string; kind: 'comment' | 'dm'; body: string; urgency: 'low' | 'normal' | 'high' | null; receivedAt: Date };
const toLead = (i: Item): LeadItem => ({ id: i.id, authorName: i.authorName, platform: i.platform, kind: i.kind, body: cleanCut(plainText(i.body), 300), urgency: i.urgency, receivedAt: i.receivedAt });

/** Visible items the classifier called `lead`, newest first. */
export async function leadItems(tx: Tx, brandId: string): Promise<LeadItem[]> {
  const rows = await tx.select().from(inboxItems)
    .where(and(eq(inboxItems.brandId, brandId), eq(inboxItems.category, 'lead'), eq(inboxItems.hidden, false)))
    .orderBy(desc(inboxItems.receivedAt)).limit(200);
  return rows.map(toLead);
}

/** One item if it is a visible lead of this brand, else null. */
export async function leadItem(tx: Tx, brandId: string, id: string): Promise<LeadItem | null> {
  const i = await findItem(tx, brandId, id);
  return i && i.category === 'lead' && !i.hidden ? toLead(i) : null;
}
