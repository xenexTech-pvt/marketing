import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const journeyStates = ['paused', 'active', 'ended'] as const;
export const enrolmentStates = ['active', 'completed', 'goal', 'exited', 'halted'] as const;
/** sending: claimed, not yet answered. unknown: the mail may or may not have gone; never resent. skipped: refused before sending, with the reason. */
export const sendStates = ['sending', 'sent', 'unknown', 'skipped', 'failed'] as const;
export const suppressionReasons = ['unsubscribed', 'bounced', 'complaint', 'manual'] as const;

export type JourneyTrigger =
  | { type: 'stage'; stage: string }
  | { type: 'form'; form: string }
  | { type: 'date'; field: string };
/** Which contacts may enter: everyone who triggers, or only those in a stage when they trigger. */
export type JourneyAudience = { stage?: string | null };
export type JourneyGoal = { type: 'stage'; stage: string } | { type: 'none' };
export type BranchCondition = { kind: 'replied' } | { kind: 'stage'; stage: string };
export type JourneyStep =
  | { id: string; kind: 'wait'; minutes: number }
  | { id: string; kind: 'message'; templateId: string }
  | { id: string; kind: 'branch'; condition: BranchCondition; ifTrue: 'exit' | 'continue'; ifFalse: 'exit' | 'continue' };

// A journey starts paused. Only an Approver starts it, and only while every message template is approved at its current version.
export const journeys = pgTable(
  'journeys',
  {
    id: id(),
    ...brandColumns,
    name: text('name').notNull(),
    state: text('state', { enum: journeyStates }).notNull().default('paused'),
    trigger: jsonb('trigger').$type<JourneyTrigger>().notNull(),
    audience: jsonb('audience').$type<JourneyAudience>().notNull().default({}),
    goal: jsonb('goal').$type<JourneyGoal>().notNull().default({ type: 'none' }),
    steps: jsonb('steps').$type<JourneyStep[]>().notNull().default([]),
    /** Quiet hours as local hours in the brand's timezone: nothing sends from start (inclusive) to end (exclusive). Both null: none. */
    quietStart: integer('quiet_start'),
    quietEnd: integer('quiet_end'),
    capMax: integer('cap_max').notNull().default(2),
    capDays: integer('cap_days').notNull().default(7),
    /** The longest an enrolment may run before it exits. */
    maxDays: integer('max_days').notNull().default(7),
    /** Triggers are read from here on; moves forward on every scan. */
    scannedAt: timestamptz('scanned_at'),
    startedBy: text('started_by'),
    startedAt: timestamptz('started_at'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('journeys_brand').on(t.brandId, t.state), ...brandPolicies('journeys')],
);

// One email. `version` rises on every edit, and an approval is of one version: an edited template must be approved again.
export const journeyTemplates = pgTable(
  'journey_templates',
  {
    id: id(),
    ...brandColumns,
    journeyId: uuid('journey_id').notNull(),
    name: text('name').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    version: integer('version').notNull().default(1),
    /** Who wrote this version: the person who wrote it may not approve it (Approve decides). */
    editedBy: text('edited_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('journey_templates_journey').on(t.brandId, t.journeyId), ...brandPolicies('journey_templates')],
);

// One run of a journey for one contact; a DBOS workflow drives it.
export const journeyEnrolments = pgTable(
  'journey_enrolments',
  {
    id: id(),
    ...brandColumns,
    journeyId: uuid('journey_id').notNull(),
    /** The contact's id in the contacts source (CRM). Names and addresses are read from there at send time, never copied here. */
    contactId: text('contact_id').notNull(),
    state: text('state', { enum: enrolmentStates }).notNull().default('active'),
    stepIndex: integer('step_index').notNull().default(0),
    reason: text('reason'),
    enrolledAt: timestamptz('enrolled_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('journey_enrolments_once').on(t.brandId, t.journeyId, t.contactId), index('journey_enrolments_state').on(t.brandId, t.journeyId, t.state), ...brandPolicies('journey_enrolments')],
);

// The record of every send. Claimed before the mail goes: a row that is still `sending` after a crash is an unknown outcome and is never sent again.
export const journeySends = pgTable(
  'journey_sends',
  {
    id: id(),
    ...brandColumns,
    journeyId: uuid('journey_id').notNull(),
    enrolmentId: uuid('enrolment_id').notNull(),
    stepId: text('step_id').notNull(),
    contactId: text('contact_id').notNull(),
    templateId: uuid('template_id').notNull(),
    templateVersion: integer('template_version').notNull(),
    state: text('state', { enum: sendStates }).notNull(),
    /** Why it was skipped or failed. */
    reason: text('reason'),
    createdAt: createdAt(),
    sentAt: timestamptz('sent_at'),
  },
  (t) => [uniqueIndex('journey_sends_once').on(t.brandId, t.enrolmentId, t.stepId), index('journey_sends_contact').on(t.brandId, t.contactId, t.createdAt), ...brandPolicies('journey_sends')],
);

// Addresses that get no journey email, whatever a consent record says. Added by an unsubscribe, a bounce, a complaint or by hand.
export const journeySuppressions = pgTable(
  'journey_suppressions',
  {
    id: id(),
    ...brandColumns,
    /** Lower case, folded through text/normalise. */
    email: text('email').notNull(),
    reason: text('reason', { enum: suppressionReasons }).notNull(),
    journeyId: uuid('journey_id'),
    addedBy: text('added_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('journey_suppressions_email').on(t.brandId, t.email), ...brandPolicies('journey_suppressions')],
);
