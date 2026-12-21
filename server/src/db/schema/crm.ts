import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const contactStages = ['new', 'contacted', 'engaged', 'qualified', 'opportunity', 'customer', 'nurture', 'disqualified'] as const;
export const contactSources = ['inbox', 'form', 'manual', 'import'] as const;
export const consentChannels = ['email', 'whatsapp', 'sms', 'phone'] as const;
export const consentStatuses = ['granted', 'withdrawn'] as const;
export const consentMethods = ['form', 'whatsapp_click', 'inbox_message', 'verbal', 'written', 'import', 'unsubscribe_link', 'other'] as const;
export const activityKinds = ['created', 'stage', 'assigned', 'note', 'consent', 'converted', 'imported'] as const;

export type ScoreReason = { label: string; points: number };

// A person who showed interest. Email and phone are personal data: they are kept as written for the people who may see them and as
// normalised keys for the duplicate check, and they never go into a log line or an audit row (those carry the contact's id).
export const crmContacts = pgTable(
  'crm_contacts',
  {
    id: id(),
    ...brandColumns,
    name: text('name').notNull(),
    email: text('email'),
    emailKey: text('email_key'),
    phone: text('phone'),
    phoneKey: text('phone_key'),
    stage: text('stage', { enum: contactStages }).notNull().default('new'),
    source: text('source', { enum: contactSources }).notNull(),
    /** Which form, or which post; free text the person who added it wrote, or the inbox platform. */
    sourceDetail: text('source_detail'),
    campaign: text('campaign'),
    intent: text('intent'),
    assignee: text('assignee'),
    assignedAt: timestamptz('assigned_at'),
    nextAction: text('next_action'),
    disqualifiedReason: text('disqualified_reason'),
    score: integer('score').notNull().default(0),
    scoreReasons: jsonb('score_reasons').$type<ScoreReason[]>().notNull().default([]),
    /** The inbox item this lead was converted from; one contact per item. */
    inboxItemId: uuid('inbox_item_id'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_contacts_email').on(t.brandId, t.emailKey).where(sql`email_key is not null`),
    uniqueIndex('crm_contacts_phone').on(t.brandId, t.phoneKey).where(sql`phone_key is not null`),
    uniqueIndex('crm_contacts_inbox_item').on(t.brandId, t.inboxItemId).where(sql`inbox_item_id is not null`),
    index('crm_contacts_stage').on(t.brandId, t.stage, t.createdAt),
    ...brandPolicies('crm_contacts'),
  ],
);

// Append only: a withdrawal is a new row, never an edit. The latest row per contact and channel is what holds now.
export const crmConsents = pgTable(
  'crm_consents',
  {
    id: id(),
    ...brandColumns,
    contactId: uuid('contact_id').notNull().references(() => crmContacts.id),
    channel: text('channel', { enum: consentChannels }).notNull(),
    /** What was consented to, in words: "Marketing messages about new teas". */
    purpose: text('purpose').notNull(),
    status: text('status', { enum: consentStatuses }).notNull(),
    method: text('method', { enum: consentMethods }).notNull(),
    /** Where the proof is kept: a form submission id, a message log reference, a note of the call. */
    proof: text('proof').notNull(),
    /** When the person consented (or withdrew), which may be before it was recorded. */
    consentedAt: timestamptz('consented_at').notNull(),
    recordedBy: text('recorded_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('crm_consents_contact').on(t.contactId, t.channel, t.createdAt), ...brandPolicies('crm_consents')],
);

export const crmNotes = pgTable(
  'crm_notes',
  {
    id: id(),
    ...brandColumns,
    contactId: uuid('contact_id').notNull().references(() => crmContacts.id),
    body: text('body').notNull(),
    author: text('author').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('crm_notes_contact').on(t.contactId, t.createdAt), ...brandPolicies('crm_notes')],
);

// The timeline. `detail` is plain words about what changed and never carries an email or phone.
export const crmActivity = pgTable(
  'crm_activity',
  {
    id: id(),
    ...brandColumns,
    contactId: uuid('contact_id').notNull().references(() => crmContacts.id),
    kind: text('kind', { enum: activityKinds }).notNull(),
    detail: text('detail').notNull(),
    actor: text('actor').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('crm_activity_contact').on(t.contactId, t.createdAt), ...brandPolicies('crm_activity')],
);
