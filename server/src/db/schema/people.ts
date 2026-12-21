// Who may do what on which brand. The tenant-wide Owner is the organisation member with role `owner` (auth.ts); everyone else
// holds a role per brand here. A person with no row for a brand cannot see it.
import { sql } from 'drizzle-orm';
import { index, jsonb, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brands, tenants } from './core.ts';
import { invitation, user } from './auth.ts';

export const brandRoleKeys = ['approver', 'editor', 'viewer'] as const;
const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;
const tenantOnly = (name: string) => pgPolicy(name, { as: 'permissive', for: 'all', to: 'marketing_app', using: sql`tenant_id = ${currentTenant}`, withCheck: sql`tenant_id = ${currentTenant}` });

export const brandMemberships = pgTable(
  'brand_memberships',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id').notNull().default(currentTenant).references(() => tenants.id),
    brandId: uuid('brand_id').notNull().references(() => brands.id),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: brandRoleKeys }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('brand_memberships_brand_user').on(t.brandId, t.userId), index('brand_memberships_user').on(t.userId), tenantOnly('brand_memberships_tenant_isolation')],
);

/** The brands and roles an invitation grants once accepted. Empty for an invited Owner. */
export const invitationGrants = pgTable('invitation_grants', {
  invitationId: text('invitation_id').primaryKey().references(() => invitation.id, { onDelete: 'cascade' }),
  grants: jsonb('grants').$type<{ brandId: string; role: (typeof brandRoleKeys)[number] }[]>().notNull().default([]),
});
