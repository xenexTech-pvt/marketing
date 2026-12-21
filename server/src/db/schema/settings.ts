import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const modelTasks = ['research', 'copy', 'images'] as const;
export type ModelTask = (typeof modelTasks)[number];

/** The model a brand picked for a task. No row means the server's model. The value is a registry key, never a secret. */
export const modelChoices = pgTable(
  'model_choices',
  {
    id: id(),
    ...brandColumns,
    task: text('task', { enum: modelTasks }).notNull(),
    model: text('model').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('model_choices_task').on(t.brandId, t.task), ...brandPolicies('model_choices')],
);

/** The last "Test connection" of an integration. `key` names the connection (channel:<id>, storage, provider:<name>). */
export const integrationChecks = pgTable(
  'integration_checks',
  {
    id: id(),
    ...brandColumns,
    key: text('key').notNull(),
    ok: boolean('ok').notNull(),
    message: text('message').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
    /** What a Meta token check reported: when the login ends (null: Meta reports no end) and the permissions it holds. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    scopes: text('scopes').array(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('integration_checks_key').on(t.brandId, t.key), ...brandPolicies('integration_checks')],
);
