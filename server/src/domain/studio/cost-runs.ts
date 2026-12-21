// Which cost runs belong to a draft, for Results' cost per post. A run made for one draft is all its; a generate run covers
// several plan items and is shared equally among them.
import { eq, inArray } from 'drizzle-orm';
import { studioDrafts, studioRuns } from '../../db/schema/studio.ts';
import type { Tx } from '../../db/tenant.ts';

export type DraftRun = { runId: string; share: number };

export async function runsByDraft(tx: Tx, brandId: string, draftIds: string[]): Promise<Map<string, DraftRun[]>> {
  const out = new Map<string, DraftRun[]>();
  if (!draftIds.length) return out;
  const drafts = await tx.select({ id: studioDrafts.id, planItemId: studioDrafts.planItemId }).from(studioDrafts).where(inArray(studioDrafts.id, draftIds));
  const runs = await tx.select({ id: studioRuns.id, kind: studioRuns.kind, targets: studioRuns.targets }).from(studioRuns).where(eq(studioRuns.brandId, brandId));
  for (const d of drafts) {
    const mine: DraftRun[] = [{ runId: d.id, share: 1 }]; // alt-text and voice checks are costed under the draft's own id
    for (const r of runs) {
      if (r.kind === 'generate') {
        if (d.planItemId && r.targets.includes(d.planItemId)) mine.push({ runId: r.id, share: 1 / r.targets.length });
      } else if (r.targets.includes(d.id)) mine.push({ runId: r.id, share: 1 });
    }
    out.set(d.id, mine);
  }
  return out;
}
