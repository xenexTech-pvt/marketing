// The one place Paid reads Studio and Approve: a creative is a ready Studio draft with a valid approval. Tests replace it.
import type { ApprovedFact } from '../../contracts/common.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { NotFoundError } from '../../http/errors.ts';
import { validApproval } from '../approve/index.ts';
import { getDraft, listDrafts } from '../studio/index.ts';

export type CreativeDraft = {
  id: string; title: string; channel: string; status: string; currentVersion: number;
  renders: { ratio: string; sha256: string; index?: number }[];
};
export type Reads = {
  getDraft(tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[]): Promise<CreativeDraft | null>;
  listReady(tx: Tx, brandId: string, facts: ApprovedFact[]): Promise<CreativeDraft[]>;
  /** The draft's post approval is valid now. */
  approved(tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[]): Promise<boolean>;
};

export const testReads: { current?: Reads } = {};

const headline = (c: unknown): string => {
  const o = c as { slides?: { headline?: string }[]; copies?: { sentences?: { text?: string }[] }[] } | null;
  return o?.slides?.[0]?.headline || o?.copies?.[0]?.sentences?.[0]?.text || 'Untitled draft';
};
const view = (d: Awaited<ReturnType<typeof getDraft>>): CreativeDraft => ({
  id: d.id, title: d.planItem?.idea || headline(d.content), channel: d.channel, status: d.status, currentVersion: d.currentVersion,
  renders: d.renders.map((r) => ({ ratio: r.ratio, sha256: r.sha256, index: r.index })),
});

export const liveReads: Reads = {
  async getDraft(tx, brandId, draftId, facts) {
    if (!isUuid(draftId)) return null;
    try {
      return view(await getDraft(tx, brandId, draftId, facts));
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  },
  async listReady(tx, brandId, facts) {
    return (await listDrafts(tx, brandId, facts, { status: 'ready' })).map(view);
  },
  async approved(tx, brandId, draftId, facts) {
    return !!(await validApproval(tx, brandId, draftId, facts));
  },
};

export const reads = (): Reads => testReads.current ?? liveReads;
