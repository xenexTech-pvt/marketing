import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { ApprovedFact } from '../../contracts/common.ts';
import { approvals, approvalViews } from '../../db/schema/approve.ts';
import { isUuid, currentTenantId, type Tx } from '../../db/tenant.ts';
import { ConflictError, HttpError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { brandPrefix, underPrefix } from '../../storage/index.ts';
import { audit } from '../audit/index.ts';
import { usableAssets } from '../knowledge/index.ts';
import { getSettings as getPlanSettings, weekStartOf } from '../plan/index.ts';
import { instantOf, payloadHash, payloadOf, type Destination } from './hash.ts';
import { plain, riskOf, textOf } from './risk.ts';
import { getSettings, type ApproveSettings } from './settings.ts';
import { approvalState, expiryOf, MIN_NOTE, noteLength, type Approval } from './state.ts';
import { draftOf, studioReads, type ReadyDraft, type StudioReads } from './studio.ts';
import { currentActor, actorUserId, principal } from '../../auth/context.ts';

const CHANGED = 'changed since you opened it';
/** A 409; its code is `changed` when the payload changed since the screen showed it, so screens need not match the message. */
const refused = (why: string, message = why) => (why === CHANGED ? new HttpError(409, 'changed', message) : new ConflictError(message));

/** Everything the rules read besides the draft and its decisions, as of one instant. */
export type RuleContext = {
  now: Date; settings: ApproveSettings; facts: ApprovedFact[]; approvedFactIds: Set<string>;
  factExpiry: Map<string, Date | null>;
  /** Assets with a licence recorded and not past their rights expiry, with that expiry. */
  rights: Map<string, Date | null>;
  industry: string | null;
  /** The only key prefix this brand's renders may live under. */
  keyPrefix: string;
};

export async function ruleContext(tx: Tx, brandId: string, facts: ApprovedFact[]): Promise<RuleContext> {
  const now = new Date();
  // A fact past its expiry is not approved today, whatever list the caller passed.
  const live = facts.filter((f) => !f.expiresAt || Date.parse(f.expiresAt) > now.getTime());
  const rights = await usableAssets(tx, brandId, now);
  const industry = live
    .filter((f) => f.section === 'identity' && (f.field === 'industry' || f.field === 'sub_industry'))
    .map((f) => (typeof f.value === 'string' ? f.value : JSON.stringify(f.value)))
    .join(' ');
  return {
    now, settings: await getSettings(tx, brandId), facts: live, approvedFactIds: new Set(live.map((f) => f.id)),
    factExpiry: new Map(live.map((f) => [f.id, f.expiresAt ? new Date(f.expiresAt) : null])), rights, industry: industry || null,
    keyPrefix: brandPrefix(await currentTenantId(), brandId),
  };
}

export const stateOf = (ctx: RuleContext, latest: Approval | null, draft: ReadyDraft | null) =>
  approvalState({
    latest, draft, now: ctx.now, paused: ctx.settings.paused, approvedFactIds: ctx.approvedFactIds, assetsWithRights: new Set(ctx.rights.keys()),
    highRisk: !!draft && riskOfDraft(ctx, draft).risk === 'high',
  });

export const riskOfDraft = (ctx: RuleContext, d: ReadyDraft) => riskOf({ text: textOf(d.content), pillar: d.pillar, industry: ctx.industry });

/** The expiry an approval of this draft given now would get. */
export const expiryFor = (ctx: RuleContext, d: ReadyDraft) =>
  expiryOf({
    decidedAt: ctx.now, maxAgeDays: ctx.settings.maxAgeDays,
    factExpiries: d.factIds.map((id) => ctx.factExpiry.get(id) ?? null), rightsExpiries: d.assetIds.map((id) => ctx.rights.get(id) ?? null),
  });

/** The draft's renders that are not stored under the brand's own prefix. */
export const foreignRenders = (ctx: RuleContext, d: ReadyDraft) => d.renders.filter((r) => !underPrefix(ctx.keyPrefix, r.key));

/** Why a decision on this draft would be refused now, or null. Without sentHash the current payload is assumed (for the screens). */
export function refusal(ctx: RuleContext, d: ReadyDraft, kind: 'approve' | 'reject' | 'changes', sentHash?: string): string | null {
  const payload = payloadOf(d);
  if (!payload) return 'not ready';
  if (sentHash !== undefined && payloadHash(payload) !== sentHash) return CHANGED;
  if (kind !== 'approve') return null;
  const who=principal();
  if(who && actorUserId(d.author)===who.userId && !(who.isOwner && ctx.settings.ownerSelfApprove)) return 'Another person must approve this version';
  const blocking = d.findings.find((f) => f.blocking);
  if (blocking) return `blocked: ${blocking.message}`;
  if (foreignRenders(ctx, d).length) return 'a render is not stored under this brand';
  if (d.factIds.some((id) => !ctx.approvedFactIds.has(id))) return 'a cited fact is not approved';
  if (d.assetIds.some((id) => !ctx.rights.has(id))) return 'a used asset has no rights';
  return null;
}

/**
 * Why the latest decision on the draft's current version rules out a new one, or null. An approval that expired or
 * became invalid can be renewed, an approval can be withdrawn with a reject, and a rejected version approved after all.
 */
export function alreadyDecided(ctx: RuleContext, d: ReadyDraft, latest: Approval | null, kind: 'approve' | 'reject' | 'changes'): string | null {
  if (!latest || latest.objectVersion !== d.currentVersion) return null;
  if (latest.decision === 'rejected') return kind === 'approve' ? null : 'this version is already rejected';
  // The draft went back to Studio: once it is ready again it can be decided afresh.
  if (latest.decision === 'changes_requested') return null;
  if (kind !== 'approve') return null;
  const { state } = stateOf(ctx, latest, d);
  return state === 'expired' || state === 'invalid' ? null : 'this version is already approved';
}

/** The seq a new decision on the draft's current version takes. */
const nextSeq = (d: ReadyDraft, latest: Approval | null) => (latest?.objectVersion === d.currentVersion ? latest.seq + 1 : 1);

const latestOf = async (tx: Tx, brandId: string, draftId: string) => (await history(tx, brandId, draftId))[0] ?? null;

async function mustDraft(studio: StudioReads, tx: Tx, brandId: string, draftId: string, ctx: RuleContext): Promise<ReadyDraft> {
  const d = await draftOf(studio, tx, brandId, draftId, ctx.facts);
  if (!d) throw new NotFoundError('studio_draft', draftId);
  return d;
}

type NewDecision = typeof approvals.$inferInsert & { brandId: string; objectId: string; objectVersion: number; payloadHash: string };

// The unique index decides a race: of two inserts of one seq for one version, the second stores nothing.
async function store(tx: Tx, v: NewDecision): Promise<Approval> {
  const [row] = await tx.insert(approvals).values(v).onConflictDoNothing().returning();
  if (!row) throw new ConflictError('this version was decided at the same moment: reload it');
  await audit(tx, {
    brandId: v.brandId, actor: currentActor(), action: `approve.${v.decision}`, objectType: 'studio_draft', objectId: v.objectId,
    objectVersion: v.objectVersion, result: 'ok', reason: `payload ${v.payloadHash}${v.reason ? `: ${v.reason}` : ''}`,
  });
  return row;
}

/**
 * The one place Approve reads a Publish channel, to know the account an approval names is the brand's own. Tests swap it, as with routeStudio.
 * platform null means the reader does not know it.
 */
export const destinations: { channelOf(tx: Tx, brandId: string, channelId: string): Promise<{ platform: string | null; status: string } | null> } = {
  async channelOf(tx, brandId, channelId) {
    const { getChannel } = await import('../publish/index.ts');
    try {
      return await getChannel(tx, brandId, channelId);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  },
};

/** The destination an approval binds to, checked: the brand's own connected accounts for the draft's channels, and an instant that the approval outlasts. */
async function destinationOf(tx: Tx, brandId: string, ctx: RuleContext, d: ReadyDraft, i: { channelId: string; alsoChannelIds?: string[]; scheduledAt: string }): Promise<Destination> {
  const ids = [...new Set([i.channelId, ...(i.alsoChannelIds ?? [])].map((c) => c.toLowerCase()))];
  if (!ids.every(isUuid)) throw new ValidationError('The destination account is not a channel id');
  const at = new Date(i.scheduledAt);
  if (Number.isNaN(at.getTime())) throw new ValidationError('The scheduled time is not a date and time');
  for (const id of ids) {
    const channel = await destinations.channelOf(tx, brandId, id);
    if (!channel) throw new NotFoundError('channel', id);
    if (channel.platform !== null && !(d.channels ?? [d.channel]).includes(channel.platform))
      throw new ConflictError(`That account is on ${channel.platform}; this draft is for ${(d.channels ?? [d.channel]).join(' and ')}`);
    if (channel.status !== 'connected') throw new ConflictError('That account is not connected');
  }
  if (at.getTime() > expiryFor(ctx, d).getTime()) throw new ConflictError('This approval would expire before that time: pick an earlier time, or renew the fact or rights that expire first');
  return { channelId: ids[0]!, alsoChannelIds: ids.slice(1), scheduledAt: at };
}

/** The hash an approval stores: the draft's payload with its destination. */
const boundHash = (d: ReadyDraft, dest: Destination) => payloadHash(payloadOf(d, dest)!);

function approvalOf(ctx: RuleContext, brandId: string, d: ReadyDraft, dest: Destination, note: string | undefined, bulkId: string | null, seq: number): NewDecision {
  return {
    brandId, objectType: 'studio_draft', objectId: d.id, objectVersion: d.currentVersion, seq, payloadHash: boundHash(d, dest), channelId: dest.channelId, alsoChannelIds: dest.alsoChannelIds ?? [],
    scheduledAt: new Date(instantOf(dest.scheduledAt)), decision: 'approved',
    risk: riskOfDraft(ctx, d).risk, reviewNote: note?.trim() || null, decidedBy: currentActor(), decidedAt: ctx.now, expiresAt: expiryFor(ctx, d), bulkId,
  };
}

export async function recordView(tx: Tx, brandId: string, draftId: string, version: number, payloadHash: string): Promise<void> {
  await tx.insert(approvalViews).values({ brandId, objectType: 'studio_draft', objectId: draftId, objectVersion: version, payloadHash }).onConflictDoNothing();
}

export async function approve(
  tx: Tx, brandId: string, i: { draftId: string; payloadHash: string; channelId: string; alsoChannelIds?: string[]; scheduledAt: string; reviewNote?: string }, facts: ApprovedFact[], studio?: StudioReads,
): Promise<Approval> {
  studio ??= await studioReads();
  const ctx = await ruleContext(tx, brandId, facts);
  const d = await mustDraft(studio, tx, brandId, i.draftId, ctx);
  const dest = await destinationOf(tx, brandId, ctx, d, i);
  const latest = await latestOf(tx, brandId, d.id);
  const why = refusal(ctx, d, 'approve', i.payloadHash) ?? alreadyDecided(ctx, d, latest, 'approve');
  if (why) throw refused(why);
  if (riskOfDraft(ctx, d).risk === 'high' && noteLength(i.reviewNote) < MIN_NOTE)
    throw new ConflictError(`high risk: a review note of at least ${MIN_NOTE} characters is needed`);
  return store(tx, approvalOf(ctx, brandId, d, dest, i.reviewNote, null, nextSeq(d, latest)));
}

/**
 * Not a rejection: the draft is fine to work on. It goes back to draft in Studio at the same version with the reviewer's note on record,
 * and comes back to the queue when it is marked ready again or edited.
 */
export async function requestChanges(
  tx: Tx, brandId: string, i: { draftId: string; payloadHash: string; note: string }, facts: ApprovedFact[], studio?: StudioReads,
): Promise<Approval> {
  const note = (i.note ?? '').trim();
  if (!plain(note)) throw new ValidationError('A change request needs a note');
  studio ??= await studioReads();
  const ctx = await ruleContext(tx, brandId, facts);
  const d = await mustDraft(studio, tx, brandId, i.draftId, ctx);
  const latest = await latestOf(tx, brandId, d.id);
  const why = refusal(ctx, d, 'changes', i.payloadHash) ?? alreadyDecided(ctx, d, latest, 'changes');
  if (why) throw refused(why);
  const row = await store(tx, {
    brandId, objectType: 'studio_draft', objectId: d.id, objectVersion: d.currentVersion, seq: nextSeq(d, latest), payloadHash: i.payloadHash, decision: 'changes_requested',
    reason: note, risk: riskOfDraft(ctx, d).risk, decidedBy: currentActor(), decidedAt: ctx.now, expiresAt: null, bulkId: null,
  });
  await studio.sendBack(tx, brandId, d.id, `changes requested: ${note}`);
  return row;
}

export async function reject(
  tx: Tx, brandId: string, i: { draftId: string; payloadHash: string; reason: string }, facts: ApprovedFact[], studio?: StudioReads,
): Promise<Approval> {
  const reason = (i.reason ?? '').trim();
  if (!plain(reason)) throw new ValidationError('A rejection needs a reason');
  studio ??= await studioReads();
  const ctx = await ruleContext(tx, brandId, facts);
  const d = await mustDraft(studio, tx, brandId, i.draftId, ctx);
  const latest = await latestOf(tx, brandId, d.id);
  const why = refusal(ctx, d, 'reject', i.payloadHash) ?? alreadyDecided(ctx, d, latest, 'reject');
  if (why) throw refused(why);
  return store(tx, {
    brandId, objectType: 'studio_draft', objectId: d.id, objectVersion: d.currentVersion, seq: nextSeq(d, latest), payloadHash: i.payloadHash, decision: 'rejected',
    reason, risk: riskOfDraft(ctx, d).risk, decidedBy: currentActor(), decidedAt: ctx.now, expiresAt: null, bulkId: null,
  });
}

/**
 * Approves every item or none (design section 3): one channel, one risk, one plan week, nothing high risk, each
 * previewed at the exact payload it approves, and each hash checked like a single approval.
 */
export async function bulkApprove(
  tx: Tx, brandId: string, items: { draftId: string; payloadHash: string; channelId: string; scheduledAt: string }[], facts: ApprovedFact[], studio?: StudioReads,
): Promise<Approval[]> {
  if (!items.length) throw new ValidationError('Nothing to approve');
  studio ??= await studioReads();
  const ctx = await ruleContext(tx, brandId, facts);
  const loaded: { d: ReadyDraft; hash: string; latest: Approval | null; dest: Destination }[] = [];
  for (const it of items) {
    const d = await mustDraft(studio, tx, brandId, it.draftId, ctx);
    loaded.push({ d, hash: it.payloadHash, latest: await latestOf(tx, brandId, d.id), dest: await destinationOf(tx, brandId, ctx, d, it) });
  }
  if (new Set(loaded.map((x) => x.d.id)).size !== loaded.length) throw new ValidationError('A draft is listed twice');

  const ids = loaded.map((x) => x.d.id);
  const seen = new Set(
    (await tx.select().from(approvalViews).where(and(eq(approvalViews.brandId, brandId), inArray(approvalViews.objectId, ids))))
      .map((v) => `${v.objectId}:${v.objectVersion}:${v.payloadHash}`),
  );
  for (const { d, hash, latest } of loaded) {
    const why = refusal(ctx, d, 'approve', hash)
      ?? alreadyDecided(ctx, d, latest, 'approve')
      ?? (riskOfDraft(ctx, d).risk === 'high' ? 'high risk: approve it on its own with a review note' : null)
      ?? (seen.has(`${d.id}:${d.currentVersion}:${hash}`) ? null : 'open its preview first');
    if (why) throw refused(why, `${d.id}: ${why}`);
  }
  const weekStarts = (await getPlanSettings(tx, brandId)).weekStarts;
  if (new Set(loaded.map((x) => x.d.channel)).size > 1) throw new ConflictError('A bulk approval needs one channel');
  if (new Set(loaded.map((x) => riskOfDraft(ctx, x.d).risk)).size > 1) throw new ConflictError('A bulk approval needs one risk');
  if (new Set(loaded.map((x) => weekStartOf(x.d.day, weekStarts))).size > 1) throw new ConflictError('A bulk approval needs one week');

  const bulkId = randomUUID();
  const out: Approval[] = [];
  for (const { d, latest, dest } of loaded) out.push(await store(tx, approvalOf(ctx, brandId, d, dest, undefined, bulkId, nextSeq(d, latest))));
  return out;
}

/** Every decision on a draft, newest first: by version, then seq within it. */
export async function history(tx: Tx, brandId: string, draftId: string): Promise<Approval[]> {
  if (!isUuid(draftId)) return [];
  return tx.select().from(approvals)
    .where(and(eq(approvals.brandId, brandId), eq(approvals.objectType, 'studio_draft'), eq(approvals.objectId, draftId)))
    .orderBy(desc(approvals.objectVersion), desc(approvals.seq));
}

/**
 * The gate: the draft's latest decision (highest version, then highest seq) when it is an approval that is valid right now, else null.
 * With a destination (what Publish is about to send to), the approval must have been given for that account (or name it among several) and that exact instant:
 * a job moved to another time or another account is not covered, and an approval that stored no destination covers none.
 */
export async function validApproval(
  tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[], studio?: StudioReads, destination?: Destination,
): Promise<Approval | null> {
  const [latest] = await history(tx, brandId, draftId);
  if (latest?.decision !== 'approved') return null;
  if (destination && (![latest.channelId, ...latest.alsoChannelIds].some((c) => c?.toLowerCase() === destination.channelId.toLowerCase()) || latest.scheduledAt?.getTime() !== new Date(destination.scheduledAt).getTime())) return null;
  studio ??= await studioReads();
  const ctx = await ruleContext(tx, brandId, facts);
  const d = await draftOf(studio, tx, brandId, draftId, ctx.facts);
  return stateOf(ctx, latest, d).state === 'approved' ? latest : null;
}
