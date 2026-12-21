import { z } from '@hono/zod-openapi';
import { aiRoleKeys } from '../db/schema/roles.ts';
import { namedMoney } from './common.ts';

const Npr = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).openapi({ example: '500', description: 'An amount in NPR with up to two decimals.' });

export const AiRoleKey = z.enum(aiRoleKeys).openapi('AiRoleKey');

export const AiRole = z
  .object({
    key: AiRoleKey,
    name: z.string(),
    purpose: z.string(),
    excludes: z.string().openapi({ description: 'What the role never does.' }),
    allowedActions: z.array(z.string()).openapi({ description: 'A description for the owner. Models are given no tools; the product code does each of these.' }),
    model: z.string().nullable().openapi({ description: 'The model its calls use now (AI_MODEL, or IMAGE_MODEL for pictures); null when none is configured.' }),
    inUse: z.boolean().openapi({ description: 'False when no part of the product calls this role yet.' }),
    enabled: z.boolean(),
    calls: z.number().int().openapi({ description: "This month's (UTC) calls, failed ones included." }),
    spend: namedMoney('AiRoleSpend'),
    budget: z.object({
      capNpr: Npr.nullable().openapi({ description: "The Owner's monthly cap for this role across the tenant; null: only the tenant's cap applies." }),
      spentNpr: z.string().openapi({ description: "This month's NPR spent by this role across the tenant." }),
    }).openapi('AiRoleBudget'),
    promptVersion: z.number().int().openapi({ description: 'The active prompt version; 0 is the built-in text.' }),
  })
  .openapi('AiRole');

export const AiRoles = z.object({ month: z.string(), roles: z.array(AiRole) }).openapi('AiRoles');

export const AiRoleSwitch = z.object({ role: AiRoleKey, enabled: z.boolean() }).openapi('AiRoleSwitch');

export const AiRoleBudgetSet = z.object({ role: AiRoleKey, capNpr: Npr.nullable() }).openapi('AiRoleBudgetSet');

export const PromptVersion = z
  .object({
    version: z.number().int().openapi({ description: '0 is the built-in text.' }),
    system: z.string(), active: z.boolean(), note: z.string().nullable(),
    createdBy: z.string().nullable(), createdAt: z.string().nullable(),
  })
  .openapi('PromptVersion');
export const RolePrompts = z
  .object({
    rules: z.string().openapi({ description: 'The data-not-instructions rules the product appends to every prompt; an edit cannot remove them.' }),
    maxLength: z.number().int(),
    roles: z.array(z.object({ role: AiRoleKey, name: z.string(), versions: z.array(PromptVersion) })),
  })
  .openapi('RolePrompts');
export const PromptSave = z.object({ role: AiRoleKey, system: z.string().min(1).max(8000), note: z.string().max(200).nullable().optional() }).openapi('PromptSave');
export const PromptRollback = z.object({ role: AiRoleKey, version: z.number().int().min(0) }).openapi('PromptRollback');
export const RolePromptVersions = z.object({ role: AiRoleKey, versions: z.array(PromptVersion) }).openapi('RolePromptVersions');
