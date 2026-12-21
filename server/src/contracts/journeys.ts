// Request and response schemas of /api/brands/{brandId}/journeys/…
import { z } from '@hono/zod-openapi';
import { enrolmentStates, journeyStates, suppressionReasons } from '../db/schema/journeys.ts';
import { orNull } from './common.ts';

const iso = z.string().openapi({ example: '2026-12-01T04:15:00.000Z', description: 'ISO 8601 timestamp, UTC' });
const stage = z.string().trim().min(1).max(60);

export const Trigger = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('stage'), stage }).openapi({ description: 'A lead enters a CRM stage.' }),
    z.object({ type: z.literal('form'), form: z.string().trim().min(1).max(80) }).openapi({ description: 'A lead submits a form.' }),
    z.object({ type: z.literal('date'), field: z.string().trim().min(1).max(60) }).openapi({ description: 'A date on the contact arrives (a birthday, a renewal).' }),
  ])
  .openapi('JourneyTrigger');
export const Audience = z.object({ stage: orNull(stage).optional() }).openapi('JourneyAudience', { description: 'Only contacts in this stage enter; empty: everyone who triggers. Contacts without email consent never enter.' });
export const Goal = z
  .discriminatedUnion('type', [z.object({ type: z.literal('stage'), stage }), z.object({ type: z.literal('none') })])
  .openapi('JourneyGoal', { description: 'A contact who reaches the goal leaves the journey.' });
const Condition = z.discriminatedUnion('kind', [z.object({ kind: z.literal('replied') }), z.object({ kind: z.literal('stage'), stage })]).openapi('JourneyCondition');
const Way = z.enum(['exit', 'continue']);
export const Step = z
  .discriminatedUnion('kind', [
    z.object({ id: z.string().trim().min(1).max(40), kind: z.literal('wait'), minutes: z.number().int().min(0).max(60 * 24 * 30) }),
    z.object({ id: z.string().trim().min(1).max(40), kind: z.literal('message'), templateId: z.string() }),
    z.object({ id: z.string().trim().min(1).max(40), kind: z.literal('branch'), condition: Condition, ifTrue: Way, ifFalse: Way }),
  ])
  .openapi('JourneyStep');

export const Metrics = z
  .object({ enrolled: z.number(), active: z.number(), completed: z.number(), sent: z.number(), refused: z.number(), unknown: z.number(), optOuts: z.number() })
  .openapi('JourneyMetrics', { description: 'refused counts emails not sent for want of consent, for a suppression or for the frequency cap. unknown counts sends whose outcome nobody knows: none is sent again.' });

export const Template = z
  .object({
    id: z.string(), journeyId: z.string(), name: z.string(), subject: z.string(), body: z.string(), version: z.number(),
    editedBy: z.string(), payloadHash: z.string().openapi({ description: 'Send it back when approving: it must still match.' }),
    approved: z.boolean().openapi({ description: 'The current version is approved, the approval has not lapsed and approvals are not paused.' }),
    approvedBy: orNull(z.string()), approvedAt: orNull(iso), expiresAt: orNull(iso),
    footer: z.string().openapi({ description: 'What every send adds after the body: the unsubscribe line. It cannot be left out.' }),
  })
  .openapi('JourneyTemplate');

const Settings = {
  quietStart: orNull(z.number().int().min(0).max(23)), quietEnd: orNull(z.number().int().min(0).max(23)),
  capMax: z.number().int().min(1).max(14), capDays: z.number().int().min(1).max(30), maxDays: z.number().int().min(1).max(60),
};

export const Journey = z
  .object({
    id: z.string(), name: z.string(), state: z.enum(journeyStates), trigger: Trigger, audience: Audience, goal: Goal, steps: z.array(Step),
    ...Settings, startedBy: orNull(z.string()), startedAt: orNull(iso), createdAt: iso, metrics: Metrics,
  })
  .openapi('Journey', { description: 'A journey starts paused; only an Approver starts it.' });
export const JourneyDetail = Journey.extend({ templates: z.array(Template), timezone: z.string() }).openapi('JourneyDetail');
export const List = z.object({ journeys: z.array(Journey), suppressed: z.number() }).openapi('JourneyList');

export const Create = z
  .object({ name: z.string().trim().min(1).max(120), trigger: Trigger, from: z.enum(['blank', 'lead-welcome']).default('lead-welcome').openapi({ description: 'lead-welcome adds a welcome email (a draft that needs approval) and the steps around it.' }) })
  .openapi('JourneyCreate');
export const Update = z
  .object({ name: z.string().trim().min(1).max(120), trigger: Trigger, audience: Audience, goal: Goal, steps: z.array(Step).max(30), ...Settings })
  .partial()
  .openapi('JourneyUpdate', { description: 'Only a paused journey can be changed.' });

export const TemplateCreate = z.object({ name: z.string().trim().min(1).max(120), subject: z.string().min(1).max(200), body: z.string().min(1).max(10_000) }).openapi('JourneyTemplateCreate');
export const TemplateUpdate = z.object({ subject: z.string().min(1).max(200), body: z.string().min(1).max(10_000) }).partial().openapi('JourneyTemplateUpdate', { description: 'An edit makes a new version, which has to be approved again.' });
export const TemplateApprove = z.object({ version: z.number().int(), payloadHash: z.string() }).openapi('JourneyTemplateApprove');

export const Check = z
  .object({
    audience: z.number(), noConsent: z.number(), suppressed: z.number(), sendingTo: z.number(),
    quietHours: z.string(), frequencyCap: z.string(), blockers: z.array(z.string()),
    refused: z.array(z.object({ contactId: z.string(), reason: z.enum(['no_consent', 'suppressed', 'no_email']) })).openapi({ description: 'The first ten contacts left out, with the reason.' }),
  })
  .openapi('JourneyCheck', { description: 'The preview before activation. Nothing is sent. `blockers` lists what stops an Approver from starting the journey.' });

export const Suppression = z.object({ id: z.string(), email: z.string(), reason: z.enum(suppressionReasons), journeyId: orNull(z.string()), addedBy: z.string(), createdAt: iso }).openapi('JourneySuppression');
export const Suppressions = z.object({ suppressions: z.array(Suppression) }).openapi('JourneySuppressions');
export const SuppressionCreate = z.object({ email: z.string().trim().min(3).max(254) }).openapi('JourneySuppressionCreate');

export const EnrolmentState = z.enum(enrolmentStates).openapi('JourneyEnrolmentState');
