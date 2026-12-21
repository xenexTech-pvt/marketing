// Per-brand switches for the AI roles (domain/roles). A role with no row is on.
import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

export const aiRoleKeys = ['researcher', 'strategist', 'copywriter', 'designer', 'community_manager', 'analyst'] as const;

export const aiRoleSettings = pgTable(
  'ai_role_settings',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    ...brandColumns,
    role: text('role', { enum: aiRoleKeys }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('ai_role_settings_brand_role').on(t.brandId, t.role), ...brandPolicies('ai_role_settings')],
);
