// Where a fact is used: the drafts whose current version cites it, with their approval state today.
import { and, desc, eq } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/approve.ts';
import type { ApprovedFact } from '../../contracts/common.ts';
import { approvals } from '../../db/schema/approve.ts';
import type { Tx } from '../../db/tenant.ts';
import { factHistory } from '../knowledge/index.ts';
import { ruleContext, stateOf } from './decisions.ts';
import { payloadOf } from './hash.ts';
import type { StudioReads } from './studio.ts';

function excerptOf(content: unknown): string {
  const copies = (content as { copies?: { sentences?: { text?: unknown }[] }[] } | null)?.copies;
  const text = (Array.isArray(copies) && Array.isArray(copies[0]?.sentences) ? copies[0].sentences : [])
    .map((s) => (typeof s?.text === 'string' ? s.text : '')).join(' ').trim();
  const chars = [...text];
  return chars.length > 100 ? `${chars.slice(0, 99).join('')}…` : text;
}

export async function factUsage(tx: Tx, brandId: string, factId: string, facts: ApprovedFact[], studio: StudioReads): Promise<z.infer<typeof C.FactUsage>> {
  const ctx = await ruleContext(tx, brandId, facts);
  // A draft cites the version it was written against, so every version of the fact counts.
  const ids = new Set((await factHistory(tx, brandId, factId)).map((f) => f.id.toLowerCase()).concat(factId.toLowerCase()));
  const drafts = (await studio.listDrafts(tx, brandId, ctx.facts)).filter((d) => d.factIds.some((id) => ids.has(id.toLowerCase())));
  const out: z.infer<typeof C.FactUsage>['drafts'] = [];
  for (const d of drafts) {
    const [latest] = await tx.select().from(approvals)
      .where(and(eq(approvals.brandId, brandId), eq(approvals.objectType, 'studio_draft'), eq(approvals.objectId, d.id)))
      .orderBy(desc(approvals.objectVersion), desc(approvals.seq)).limit(1);
    const s = stateOf(ctx, latest ?? null, d);
    out.push({
      draftId: d.id, kind: d.kind as z.infer<typeof C.FactUsage>['drafts'][number]['kind'], channel: d.channel, day: d.day, status: d.status,
      excerpt: excerptOf(d.content), state: latest || payloadOf(d) ? s.state : null, stateReason: s.reason ?? null,
    });
  }
  return { factId, drafts: out.sort((a, b) => a.day.localeCompare(b.day) || a.draftId.localeCompare(b.draftId)) };
}
