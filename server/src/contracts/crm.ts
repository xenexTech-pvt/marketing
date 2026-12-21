// Request and response schemas of /api/brands/{brandId}/crm/…
import { z } from '@hono/zod-openapi';
import { consentChannels, consentMethods, consentStatuses, contactSources, contactStages } from '../db/schema/crm.ts';
import { orNull } from './common.ts';

const iso = z.string().openapi({ example: '2026-12-01T04:15:00.000Z', description: 'ISO 8601 timestamp, UTC' });

export const Stage = z.enum(contactStages).openapi('CrmStage');
export const Source = z.enum(contactSources).openapi('CrmSource');
export const Channel = z.enum(consentChannels).openapi('CrmConsentChannel');
export const ConsentStatus = z.enum(consentStatuses).openapi('CrmConsentStatus');
export const ConsentMethod = z.enum(consentMethods).openapi('CrmConsentMethod');

export const Sla = z
  .object({ state: z.enum(['none', 'on_time', 'due_soon', 'breach']), dueAt: orNull(iso) })
  .openapi('CrmSla', { description: 'The first-owner SLA: a lead with no owner is due two hours after it arrived. none once it has an owner, or is closed.' });

export const ConsentNow = z
  .object({ channel: Channel, status: ConsentStatus, purpose: z.string(), method: ConsentMethod, at: iso })
  .openapi('CrmConsentNow', { description: 'The latest consent record for one channel. A channel with no record has no consent.' });

export const Contact = z
  .object({
    id: z.string(), name: z.string(),
    email: orNull(z.string()).openapi({ description: 'Masked for a Viewer (see `masked`).' }), phone: orNull(z.string()),
    masked: z.boolean().openapi({ description: 'True when email and phone are masked because the role is Viewer.' }),
    stage: Stage, source: Source, sourceDetail: orNull(z.string()), campaign: orNull(z.string()), intent: orNull(z.string()),
    assignee: orNull(z.string()), nextAction: orNull(z.string()), disqualifiedReason: orNull(z.string()),
    score: z.number().int(), scoreReasons: z.array(z.object({ label: z.string(), points: z.number().int() })),
    consent: z.array(ConsentNow), sla: Sla, createdAt: iso, updatedAt: iso,
  })
  .openapi('CrmContact');

export const Candidate = z
  .object({ inboxItemId: z.string(), authorName: z.string(), platform: z.string(), kind: z.enum(['comment', 'dm']), body: z.string().openapi({ description: 'A stranger\'s text. Show it as text.' }), receivedAt: iso })
  .openapi('CrmCandidate', { description: 'An Inbox item classified as a lead that is not a contact yet.' });

export const Counts = z
  .object({ stages: z.record(z.string(), z.number().int()), total: z.number().int(), breached: z.number().int(), unassigned: z.number().int() })
  .openapi('CrmCounts');

export const ListQuery = z.object({ stage: Stage.optional(), assignee: z.string().optional().openapi({ description: '`none` lists the contacts with no owner.' }), q: z.string().max(80).optional() });
export const List = z.object({ contacts: z.array(Contact), counts: Counts, candidates: z.array(Candidate), masked: z.boolean(), timezone: z.string() }).openapi('CrmList');

export const ConsentRecord = z
  .object({ id: z.string(), channel: Channel, purpose: z.string(), status: ConsentStatus, method: ConsentMethod, proof: z.string(), at: iso, recordedBy: z.string(), recordedAt: iso })
  .openapi('CrmConsentRecord');
export const Note = z.object({ id: z.string(), body: z.string(), author: z.string(), createdAt: iso }).openapi('CrmNote');
export const Activity = z.object({ id: z.string(), kind: z.string(), detail: z.string(), actor: z.string(), createdAt: iso }).openapi('CrmActivity');
export const Detail = z
  .object({ contact: Contact, consents: z.array(ConsentRecord), notes: z.array(Note), activity: z.array(Activity) })
  .openapi('CrmContactDetail', { description: 'Consent records are listed newest first. A journey or message may reach this person on a channel only when its latest record is `granted`.' });

const text = (max: number) => z.string().trim().max(max);
export const NewContact = z
  .object({
    name: text(120).min(1), email: orNull(text(254)).optional(), phone: orNull(text(32)).optional(),
    source: z.enum(['manual', 'form']).default('manual'), sourceDetail: orNull(text(120)).optional(), campaign: orNull(text(120)).optional(), intent: orNull(text(300)).optional(),
  })
  .openapi('CrmNewContact');
export const FromInbox = z.object({ inboxItemId: z.string() });
export const SetStage = z.object({ stage: Stage, reason: text(300).optional() });
export const Assign = z.object({ assignee: orNull(text(60)) });
export const NewNote = z.object({ body: text(2000).min(1) });
export const SetNext = z.object({ nextAction: orNull(text(160)) });
export const NewConsent = z
  .object({
    channel: Channel, purpose: text(200).min(3), status: ConsentStatus.default('granted'), method: ConsentMethod,
    proof: text(500).min(3).openapi({ description: 'Where the proof is kept. Required: a consent without proof is not recorded.' }),
    at: iso.optional().openapi({ description: 'When the person consented. Defaults to now; cannot be in the future.' }),
  })
  .openapi('CrmNewConsent');

const Csv = z.string().min(1).max(1_000_000);
export const ImportPreviewBody = z.object({ csv: Csv });
export const ImportPreview = z
  .object({ headers: z.array(z.string()), rowCount: z.number().int(), sample: z.array(z.array(z.string())), guess: z.record(z.string(), z.string()) })
  .openapi('CrmImportPreview', { description: '`guess` maps a field to the header that looks like it.' });
export const ImportBody = z
  .object({
    csv: Csv,
    mapping: z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), campaign: z.string().optional(), intent: z.string().optional() }),
    sourceDetail: text(120).optional(), dryRun: z.boolean().default(false),
  })
  .openapi('CrmImportBody');
export const ImportResult = z
  .object({
    dryRun: z.boolean(), rows: z.number().int(), created: z.number().int(), duplicates: z.number().int(), invalid: z.number().int(),
    problems: z.array(z.object({ row: z.number().int(), reason: z.string() })).openapi({ description: 'Row numbers and reasons only: the values are not echoed.' }),
  })
  .openapi('CrmImportResult');

export const Export = z.object({ filename: z.string(), csv: z.string(), rows: z.number().int() }).openapi('CrmExport');
