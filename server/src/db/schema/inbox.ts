import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const inboxKinds = ['comment', 'dm'] as const;
export const inboxCategories = ['question', 'complaint', 'lead', 'spam', 'praise', 'other'] as const;
export const inboxUrgencies = ['low', 'normal', 'high'] as const;
export const inboxSentiments = ['negative', 'neutral', 'positive'] as const;
export const inboxStatuses = ['open', 'waiting', 'done'] as const;
/** Topics no AI reply may ever answer: a person responds. */
export const humanOnlyReasons = ['safety', 'legal', 'privacy', 'crisis'] as const;
/** sending: the send claimed it. unknown: the send timed out and nobody knows whether it posted. */
export const replyStates = ['draft', 'approved', 'sending', 'sent', 'unknown', 'failed'] as const;

export type ReplyFlag = { text: string; reason: string };

// A comment or message pulled from a channel. The text is untrusted: it is stored cleaned and only ever shown or given to a model inside a data block.
export const inboxItems = pgTable(
  'inbox_items',
  {
    id: id(),
    ...brandColumns,
    channelId: uuid('channel_id').notNull(),
    platform: text('platform').notNull(),
    kind: text('kind', { enum: inboxKinds }).notNull(),
    /** The platform's id for the comment or message; with the channel it makes the item unique, so a second pull stores nothing twice. */
    externalId: text('external_id').notNull(),
    postExternalId: text('post_external_id'),
    postUrl: text('post_url'),
    draftId: uuid('draft_id'),
    authorName: text('author_name').notNull(),
    authorExternalId: text('author_external_id'),
    body: text('body').notNull(),
    receivedAt: timestamptz('received_at').notNull(),
    /** null until classified. */
    category: text('category', { enum: inboxCategories }),
    urgency: text('urgency', { enum: inboxUrgencies }),
    sentiment: text('sentiment', { enum: inboxSentiments }),
    humanOnly: text('human_only', { enum: humanOnlyReasons }),
    classifiedAt: timestamptz('classified_at'),
    status: text('status', { enum: inboxStatuses }).notNull().default('open'),
    assignee: text('assignee'),
    /** Kept out of the queue (spam is hidden and counted). */
    hidden: boolean('hidden').notNull().default(false),
    /** The comment was hidden on the platform too, by the owner's action. */
    platformHidden: boolean('platform_hidden').notNull().default(false),
    escalatedAt: timestamptz('escalated_at'),
    escalationReason: text('escalation_reason'),
    slaDueAt: timestamptz('sla_due_at'),
    doneAt: timestamptz('done_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('inbox_items_external').on(t.brandId, t.channelId, t.externalId),
    index('inbox_items_queue').on(t.brandId, t.status, t.receivedAt),
    ...brandPolicies('inbox_items'),
  ],
);

// The one reply to an item. An edit or a new draft bumps `revision`, so an approval of an earlier text no longer matches.
export const inboxReplies = pgTable(
  'inbox_replies',
  {
    id: id(),
    ...brandColumns,
    itemId: uuid('item_id').notNull(),
    revision: integer('revision').notNull().default(1),
    text: text('text').notNull(),
    /** The approved facts the reply rests on. */
    factIds: jsonb('fact_ids').$type<string[]>().notNull().default([]),
    /** Statements not backed by an approved fact; the reply cannot be approved while one is still in its text. */
    flags: jsonb('flags').$type<ReplyFlag[]>().notNull().default([]),
    origin: text('origin', { enum: ['model', 'owner'] }).notNull().default('model'),
    state: text('state', { enum: replyStates }).notNull().default('draft'),
    idempotencyKey: text('idempotency_key').notNull(),
    claimedAt: timestamptz('claimed_at'),
    sentAt: timestamptz('sent_at'),
    externalId: text('external_id'),
    error: text('error'),
    retryable: boolean('retryable').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('inbox_replies_item').on(t.brandId, t.itemId), uniqueIndex('inbox_replies_key').on(t.idempotencyKey), ...brandPolicies('inbox_replies')],
);
