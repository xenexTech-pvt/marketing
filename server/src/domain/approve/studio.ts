// The one place Approve reads Studio. Every caller takes a StudioReads argument that tests replace.
import type { ApprovedFact } from '../../contracts/common.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { NotFoundError } from '../../http/errors.ts';
import { getDraft, listDrafts, previousVersion, sendBack } from '../studio/index.ts';

export type ReadyDraft = {
  author?:string|null; id: string; planItemId: string | null; kind: string; status: 'draft' | 'ready';
  currentVersion: number; readyVersion: number | null; channel: string; day: string; // YYYY-MM-DD
  /** The platforms the draft may go to: its channel, or an own post's picks. Absent from a reader that has only one. */
  channels?: string[];
  pillar: string | null; campaignId: string | null; content: unknown; leftOut: unknown[];
  findings: { check: string; blocking: boolean; where: string; message: string }[];
  // index and type are optional extras Studio sends, for showing slides in order and a video as a video.
  renders: { ratio: string; key: string; width: number; height: number; overflow: boolean; sha256: string; index?: number; type?: 'image' | 'video'; seconds?: number }[];
  factIds: string[]; assetIds: string[];
};

/** An earlier version of a draft: its copy and the ids of the facts it cites. */
export type PastVersion = { version: number; content: unknown; factIds: string[] };

export type StudioReads = {
  getDraft(tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[]): Promise<ReadyDraft | null>;
  listDrafts(tx: Tx, brandId: string, facts: ApprovedFact[], filter?: { status?: 'draft' | 'ready' }): Promise<ReadyDraft[]>;
  /** The newest version below `before`, or null. */
  previousVersion(tx: Tx, brandId: string, draftId: string, before: number): Promise<PastVersion | null>;
  /** Puts a ready draft back to draft (the one thing Approve writes to Studio). */
  sendBack(tx: Tx, brandId: string, draftId: string, reason: string): Promise<void>;
};

/** Studio's getDraft and listDrafts. */
export const studioReads = async (): Promise<StudioReads> => ({ getDraft, listDrafts, previousVersion, sendBack });


/** The brand's draft by id, or null when Studio has none (Studio's getDraft may answer null or throw NotFoundError). */
export async function draftOf(studio: StudioReads, tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[]): Promise<ReadyDraft | null> {
  if (!isUuid(draftId)) return null;
  try {
    const d = await studio.getDraft(tx, brandId, draftId, facts);
    return d && d.id.toLowerCase() === draftId.toLowerCase() ? d : null;
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
}
