// Request and response schemas of /api/brands/{brandId}/inbox/…
import { z } from '@hono/zod-openapi';
import { humanOnlyReasons, inboxCategories, inboxKinds, inboxSentiments, inboxStatuses, inboxUrgencies, replyStates } from '../db/schema/inbox.ts';
import { orNull } from './common.ts';

const iso = z.string().openapi({ example: '2026-12-01T04:15:00.000Z', description: 'ISO 8601 timestamp, UTC' });

export const Kind = z.enum(inboxKinds).openapi('InboxKind');
export const Category = z.enum(inboxCategories).openapi('InboxCategory');
export const Urgency = z.enum(inboxUrgencies).openapi('InboxUrgency');
export const Sentiment = z.enum(inboxSentiments).openapi('InboxSentiment');
export const Status = z.enum(inboxStatuses).openapi('InboxStatus');
export const HumanOnly = z.enum(humanOnlyReasons).openapi('InboxHumanOnly', { description: 'A topic no AI reply may answer: a person responds.' });
export const ReplyState = z.enum(replyStates).openapi('InboxReplyState', {
  description: 'draft: not approved. approved: approved, not sent. sending: a send is in flight. sent. unknown: the send timed out; nothing is resent until the owner says whether it posted. failed: the platform refused it (see retryable).',
});

export const Item = z
  .object({
    id: z.string(), channelId: z.string(), platform: z.string(), kind: Kind,
    postUrl: orNull(z.string()), authorName: z.string(), body: z.string().openapi({ description: 'A stranger\'s text. Show it as text, never as markup or a link.' }),
    receivedAt: iso, category: orNull(Category), urgency: orNull(Urgency), sentiment: orNull(Sentiment), humanOnly: orNull(HumanOnly),
    status: Status, assignee: orNull(z.string()), hidden: z.boolean(), platformHidden: z.boolean(), escalatedAt: orNull(iso), escalationReason: orNull(z.string()),
    slaDueAt: orNull(iso), slaBreached: z.boolean(), replyState: orNull(ReplyState),
  })
  .openapi('InboxItem');

export const Capability = z
  .object({ platform: z.string(), accountName: z.string(), comments: z.boolean(), dms: z.boolean(), reason: orNull(z.string()) })
  .openapi('InboxCapability', { description: 'What the channel\'s connection can read. `reason` says why not.' });

export const Counts = z
  .object({ open: z.number(), waiting: z.number(), done: z.number(), humanOnly: z.number(), breached: z.number(), hidden: z.number(), unclassified: z.number() })
  .openapi('InboxCounts', { description: 'open, waiting and done count visible items; humanOnly and breached count items not done; hidden counts items kept out of the queue (spam).' });

export const ListQuery = z.object({
  status: Status.optional(), category: Category.optional(), assignee: z.string().optional(),
  hidden: z.enum(['true', 'false']).optional().openapi({ description: 'true lists only the hidden items; false (the default) leaves them out.' }),
});
export const List = z.object({ items: z.array(Item), counts: Counts, capabilities: z.array(Capability), source: z.enum(['meta', 'fake']), timezone: z.string() }).openapi('InboxList');

export const ReplyFlag = z.object({ text: z.string(), reason: z.string() }).openapi('InboxReplyFlag');
export const Reply = z
  .object({
    revision: z.number(), text: z.string(), state: ReplyState, origin: z.enum(['model', 'owner']), flags: z.array(ReplyFlag),
    facts: z.array(z.object({ id: z.string(), label: z.string(), value: z.string() })),
    payloadHash: z.string().openapi({ description: 'What an approval binds to; send it back with the revision.' }),
    approved: z.boolean().openapi({ description: 'An approval of exactly this text is valid now.' }),
    approvalExpiresAt: orNull(iso), sentAt: orNull(iso), externalId: orNull(z.string()), error: orNull(z.string()), retryable: z.boolean(),
  })
  .openapi('InboxReply');
export const ItemDetail = z
  .object({ item: Item, reply: orNull(Reply), humanOnlyNote: orNull(z.string()), canReply: z.boolean(), cannotReplyBecause: orNull(z.string()) })
  .openapi('InboxItemDetail');

export const SyncResult = z
  .object({ fetched: z.number(), added: z.number(), classified: z.number(), unclassified: z.number(), errors: z.array(z.object({ channel: z.string(), message: z.string() })) })
  .openapi('InboxSyncResult');

export const Assign = z.object({ assignee: orNull(z.string().max(60)) });
export const SetStatus = z.object({ status: Status });
export const Hide = z.object({ hidden: z.boolean(), onPlatform: z.boolean().default(false).openapi({ description: 'Also hide the comment on the platform (a comment only).' }) });
export const Escalate = z.object({ reason: z.string().min(3).max(500) });
export const EditReply = z.object({ text: z.string().min(1).max(1000) });
export const ApproveReply = z.object({ revision: z.number().int(), payloadHash: z.string() });
export const ResolveUnknown = z.object({ posted: z.boolean() });
