// Request and response schemas of /api/brands/{brandId}/settings/…
import { z } from '@hono/zod-openapi';
import { namedMoney, orNull } from './common.ts';

const SettingsMoney = namedMoney('SettingsMoney');
const iso = z.string().openapi({ example: '2026-11-27T06:00:00.000Z', description: 'ISO 8601 timestamp' });

export const Task = z.enum(['research', 'copy', 'images']).openapi('ModelTask', {
  description: 'What a model does: research (competitor and market reads), copy (captions, plans, brand drafts) or images (pictures).',
});

export const ModelInfo = z
  .object({
    id: z.string().openapi({ description: 'The registry key a choice is stored as.' }),
    kind: z.enum(['text', 'image']),
    provider: z.string(), label: z.string(),
    price: z.object({
      unit: z.enum(['1M tokens', 'picture']),
      input: SettingsMoney,
      output: orNull(SettingsMoney),
    }).openapi('ModelPrice', { description: 'The list price in the registry (USD, and NPR at USD_NPR).' }),
    licence: z.string(),
    // Null for a picture model priced per picture: output is null then.
    commercialUse: z.boolean().nullable().openapi({ description: 'True only when the terms were read and allow it; null when not reviewed.' }),
    configured: z.boolean().openapi({ description: 'Whether the provider key is set on the server. The key is never returned.' }),
    serverDefault: z.boolean().openapi({ description: "Whether it is the server's AI_MODEL or IMAGE_MODEL." }),
  })
  .openapi('ModelInfo');

export const TaskChoice = z
  .object({
    task: Task, label: z.string(), description: z.string(),
    choice: z.string().nullable().openapi({ description: "The brand's pick (a ModelInfo id); null follows the server's model." }),
    effective: z.string().nullable().openapi({ description: 'The model a call of this task uses now; null when none can run (no image model set).' }),
    usingDefault: z.boolean(),
    fallback: z.string().nullable().openapi({ description: "Why the brand's pick is not used now (its provider key is missing on the server, so the server's model runs instead); null when nothing was substituted." }),
  })
  .openapi('TaskChoice');

export const ModelsView = z
  .object({
    tasks: z.array(TaskChoice), models: z.array(ModelInfo),
    cap: z.object({
      month: z.string(), cap: SettingsMoney, spent: SettingsMoney, remaining: SettingsMoney,
      source: z.enum(['owner', 'server']).openapi({ description: "owner: set by an Owner here. server: AI_MONTHLY_CAP_NPR." }),
      serverDefault: z.string().openapi({ description: 'AI_MONTHLY_CAP_NPR in NPR: what the cap returns to when the Owner clears theirs.' }),
    }).openapi('ModelsCap', { description: "The tenant's monthly AI cap with this brand's spend this month. An Owner edits it here." }),
  })
  .openapi('ModelsView');

export const SetChoice = z.object({ task: Task, model: z.string().nullable().openapi({ description: 'A ModelInfo id of the right kind, or null for the server model.' }) }).openapi('SetModelChoice');

export const Status = z.enum(['connected', 'untested', 'needs_attention', 'not_configured', 'not_built', 'disabled']).openapi('IntegrationStatus', {
  description: 'connected: last test passed, or a channel in good standing. untested: set up, never tested. needs_attention: the last test failed or the channel needs reconnecting. not_configured: a setting or key is missing on the server. not_built: not in Prachaar yet. disabled: switched off.',
});

export const Integration = z
  .object({
    key: z.string().openapi({ description: 'channel:<id>, meta-app, meta-insights, storage, provider:<name>, planned:<name>.' }),
    group: z.enum(['publish', 'insights', 'storage', 'models', 'planned']),
    name: z.string(), detail: z.string(), status: Status,
    lastCheckedAt: iso.nullable(), lastCheckMessage: z.string().nullable(),
    canTest: z.boolean(),
    needsOauth: z.boolean().openapi({ description: 'Connecting it takes an OAuth login. Facebook and Instagram are connected on the Channels screen; the others are not built.' }),
    channelId: z.string().nullable(),
    expiresAt: iso.nullable().openapi({ description: 'When the last Meta token check said the login ends; null when Meta reports no end or it has not been checked.' }),
    scopes: z.array(z.string()).nullable().openapi({ description: 'The permissions the last Meta token check found; null until checked.' }),
  })
  .openapi('Integration');

export const IntegrationsView = z.object({ integrations: z.array(Integration) }).openapi('IntegrationsView');

export const TestBody = z.object({ key: z.string().min(1).max(200) }).openapi('TestIntegration');
export const TestResult = z.object({ key: z.string(), ok: z.boolean(), message: z.string(), checkedAt: iso, expiresAt: iso.nullable(), scopes: z.array(z.string()).nullable() }).openapi('TestResult');

export const SetCap = z.object({ capNpr: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).nullable().openapi({ description: 'The monthly cap in NPR, or null to return to the server default.' }) }).openapi('SetCap');

export const SecretInfo = z
  .object({
    name: z.string(), group: z.string(), usedBy: z.string(),
    set: z.boolean().openapi({ description: 'Whether the server has a value. The value is never returned.' }),
    lastRotatedAt: iso.nullable(), lastRotatedBy: z.string().nullable(),
  })
  .openapi('SecretInfo');
export const SecretsView = z.object({ secrets: z.array(SecretInfo) }).openapi('SecretsView');
export const SecretRotated = z.object({ name: z.string().min(1).max(100) }).openapi('SecretRotated');
