import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/inbox.ts';
import type { Tx } from '../../db/tenant.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { getItem, toItem } from './items.ts';
import { cannotReply, findReply, replyView } from './reply.ts';
import { effectiveState } from './reply-state.ts';
import { HUMAN_ONLY_LABEL } from './triage.ts';

export async function itemDetail(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.ItemDetail>> {
  const item = await getItem(tx, brandId, id);
  const r = await findReply(tx, brandId, id);
  const why = cannotReply(item);
  return {
    item: toItem(item, r ? effectiveState(r, new Date()) : null), reply: await replyView(tx, brandId, item, r, await approvedFacts(tx, brandId)),
    humanOnlyNote: item.humanOnly ? HUMAN_ONLY_LABEL[item.humanOnly] : null, canReply: !why, cannotReplyBecause: why,
  };
}
