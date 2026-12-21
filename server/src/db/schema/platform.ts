// Platform controls: the tenant's emergency pause and monthly AI cap, the versioned role prompts, per-role budgets, the
// last rotation of each server secret (never its value) and the per-brand switches of the recurring jobs.
import { sql } from 'drizzle-orm';
import { boolean, integer, numeric, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies, tenants } from './core.ts';
import { aiRoleKeys } from './roles.ts';

const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;
const tenantOnly = (name: string) => pgPolicy(name, { as: 'permissive', for: 'all', to: 'marketing_app', using: sql`tenant_id = ${currentTenant}`, withCheck: sql`tenant_id = ${currentTenant}` });
const tenantId = () => uuid('tenant_id').notNull().default(currentTenant).references(() => tenants.id);
const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const stamp = (name: string) => timestamp(name, { withTimezone: true });

/** One row per tenant, made on first use. A missing row means: not paused, the server's cap (AI_MONTHLY_CAP_NPR). */
export const tenantControls = pgTable(
  'tenant_controls',
  {
    tenantId: tenantId().primaryKey(),
    emergencyPaused: boolean('emergency_paused').notNull().default(false),
    pausedAt: stamp('paused_at'),
    pausedBy: text('paused_by'),
    monthlyCapNpr: numeric('monthly_cap_npr', { precision: 14, scale: 2 }),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  () => [tenantOnly('tenant_controls_tenant_isolation')],
);

/** The system prompt of a role, one row per version. No row for a role means the built-in text. */
export const aiRolePrompts = pgTable(
  'ai_role_prompts',
  {
    id: id(),
    tenantId: tenantId(),
    role: text('role', { enum: aiRoleKeys }).notNull(),
    version: integer('version').notNull(),
    system: text('system').notNull(),
    active: boolean('active').notNull().default(false),
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ai_role_prompts_version').on(t.tenantId, t.role, t.version),
    uniqueIndex('ai_role_prompts_active').on(t.tenantId, t.role).where(sql`active`),
    tenantOnly('ai_role_prompts_tenant_isolation'),
  ],
);

/** A role's monthly cap in NPR across the tenant. No row: the role is limited only by the tenant's cap. */
export const aiRoleBudgets = pgTable(
  'ai_role_budgets',
  {
    id: id(),
    tenantId: tenantId(),
    role: text('role', { enum: aiRoleKeys }).notNull(),
    monthlyCapNpr: numeric('monthly_cap_npr', { precision: 14, scale: 2 }).notNull(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('ai_role_budgets_role').on(t.tenantId, t.role), tenantOnly('ai_role_budgets_tenant_isolation')],
);

/** When the Owner last rotated a server secret, by its name. The value is never stored. */
export const secretRotations = pgTable(
  'secret_rotations',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    rotatedAt: stamp('rotated_at').notNull().defaultNow(),
    rotatedBy: text('rotated_by').notNull(),
  },
  (t) => [uniqueIndex('secret_rotations_name').on(t.tenantId, t.name), tenantOnly('secret_rotations_tenant_isolation')],
);

/** A brand's switches on one recurring job (domain/runs/schedules.ts lists the jobs). No row: running, nothing skipped. */
export const scheduleControls = pgTable(
  'schedule_controls',
  {
    id: id(),
    ...brandColumns,
    job: text('job').notNull(),
    paused: boolean('paused').notNull().default(false),
    skipNext: boolean('skip_next').notNull().default(false),
    lastRunAt: stamp('last_run_at'),
    lastOk: boolean('last_ok'),
    lastMessage: text('last_message'),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('schedule_controls_job').on(t.brandId, t.job), ...brandPolicies('schedule_controls')],
);
