import { z } from '@hono/zod-openapi';
import { aiRoleKeys } from '../db/schema/roles.ts';
import { namedMoney } from './common.ts';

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
  })
  .openapi('AiRole');

export const AiRoles = z.object({ month: z.string(), roles: z.array(AiRole) }).openapi('AiRoles');

export const AiRoleSwitch = z.object({ role: AiRoleKey, enabled: z.boolean() }).openapi('AiRoleSwitch');
