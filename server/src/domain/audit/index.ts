import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gte, ilike, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { auditEvents } from '../../db/schema/core.ts';
import type { Tx } from '../../db/tenant.ts';
import { currentActor } from '../../auth/context.ts';

type AuditInput = {
  brandId?: string;
  actor: string;
  action: string;
  objectType: string;
  objectId: string;
  objectVersion?: number;
  result: 'ok' | 'denied' | 'failed';
  reason?: string;
};

type AuditRow = {
  id: string;
  tenantId: string;
  brandId: string | null;
  actor: string;
  action: string;
  objectType: string;
  objectId: string;
  objectVersion: number | null;
  result: string;
  reason: string | null;
  traceId: string | null;
  prevHash: string | null;
  createdAt: Date;
};

/** The SHA-256 of a row's fields and the previous row's hash. */
function auditHash(r: AuditRow): string {
  const fields = [
    r.id, r.tenantId, r.brandId, r.actor, r.action, r.objectType, r.objectId, r.objectVersion,
    r.result, r.reason, r.traceId, r.createdAt.toISOString(), r.prevHash,
  ];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

/** True when every row's hash matches its fields and links to the row before it. Rows of one chain, in seq order. */
export function verifyAuditChain(rows: (AuditRow & { hash: string })[]): boolean {
  return firstBrokenRow(rows) === null;
}

/** The first row whose hash or link does not match, or null. */
function firstBrokenRow(rows: (AuditRow & { hash: string })[]): AuditRow | null {
  return rows.find((r, i) => r.prevHash !== (i === 0 ? null : rows[i - 1]!.hash) || r.hash !== auditHash(r)) ?? null;
}

/** Checks the whole of one brand's own chain (not only the rows a list shows). */
export async function verifyBrandChain(tx: Tx, brandId: string) {
  const rows = await tx.select().from(auditEvents).where(eq(auditEvents.brandId, brandId)).orderBy(asc(auditEvents.seq));
  const broken = firstBrokenRow(rows);
  return { ok: broken === null, checked: rows.length, brokenAt: broken?.id ?? null };
}

/**
 * Appends an audit event to its chain: the brand's when brandId is set (the transaction must be
 * scoped to that brand), else the tenant's. actor is currentActor() until login exists.
 */
export async function audit(tx: Tx, e: AuditInput): Promise<void> {
  const brandId = e.brandId ?? null;
  const [ctx] = (
    await tx.execute<{ id: string; tenant_id: string }>(
      sql`select uuidv7() as id, current_setting('app.tenant_id') as tenant_id`,
    )
  ).rows;
  // One writer per chain at a time, so two events never share a previous hash.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`audit:${ctx!.tenant_id}:${brandId ?? ''}`}, 0))`);
  const [prev] = await tx
    .select({ hash: auditEvents.hash })
    .from(auditEvents)
    .where(brandId ? eq(auditEvents.brandId, brandId) : isNull(auditEvents.brandId))
    .orderBy(desc(auditEvents.seq))
    .limit(1);
  const row: AuditRow = {
    id: ctx!.id,
    tenantId: ctx!.tenant_id,
    brandId,
    actor: e.actor,
    action: e.action,
    objectType: e.objectType,
    objectId: e.objectId,
    objectVersion: e.objectVersion ?? null,
    result: e.result,
    reason: e.reason ?? null,
    traceId: null,
    prevHash: prev?.hash ?? null,
    createdAt: new Date(),
  };
  await tx.insert(auditEvents).values({ ...row, result: e.result, hash: auditHash(row) });
}


export type AuditFilter = { actor?: string; action?: string; result?: 'ok' | 'denied' | 'failed'; from?: string; to?: string };

/** A brand's audit trail, newest first: its own events and the tenant-level events about it (creation, denials). */
export async function listAudit(tx: Tx, brandId: string, limit = 200, f: AuditFilter = {}) {
  const day = (d: string, plus: number) => new Date(Date.parse(`${d}T00:00:00Z`) + plus * 86_400_000);
  const where: (SQL | undefined)[] = [
    or(
      eq(auditEvents.brandId, brandId),
      and(isNull(auditEvents.brandId), eq(auditEvents.objectType, 'brand'), eq(auditEvents.objectId, brandId)),
    ),
    f.actor ? eq(auditEvents.actor, f.actor) : undefined,
    // The action is matched as text: % and _ in it are escaped.
    f.action ? ilike(auditEvents.action, `%${f.action.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
    f.result ? eq(auditEvents.result, f.result) : undefined,
    f.from ? gte(auditEvents.createdAt, day(f.from, 0)) : undefined,
    f.to ? lt(auditEvents.createdAt, day(f.to, 1)) : undefined,
  ];
  return tx
    .select({
      id: auditEvents.id, actor: auditEvents.actor, action: auditEvents.action, objectType: auditEvents.objectType,
      objectId: auditEvents.objectId, objectVersion: auditEvents.objectVersion, result: auditEvents.result,
      reason: auditEvents.reason, createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(and(...where))
    .orderBy(desc(auditEvents.seq))
    .limit(limit);
}

/** The last creation or edit of a reply on this item, before approval. */
export async function replyAuthor(tx:Tx,brandId:string,itemId:string){
 const [event]=await tx.select({actor:auditEvents.actor}).from(auditEvents).where(and(
 eq(auditEvents.brandId,brandId),eq(auditEvents.objectId,itemId),
 or(eq(auditEvents.action,'inbox.reply.draft'),eq(auditEvents.action,'inbox.reply.edit'))
 )).orderBy(desc(auditEvents.seq)).limit(1);
 return event?.actor;
}
