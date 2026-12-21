import { z } from '@hono/zod-openapi';

export const BrandRole = z.enum(['approver', 'editor', 'viewer']).openapi('BrandRole');
export const TenantRole = z.enum(['owner', 'member']).openapi('TenantRole', { description: '`owner` is the tenant-wide Owner; `member` holds the per-brand roles in `grants`.' });
export const Grant = z.object({ brandId: z.string(), role: BrandRole }).openapi('Grant');
const Grants = z.array(Grant).max(100);

export const Me = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string(), twoFactorEnabled: z.boolean() }),
  isOwner: z.boolean(),
  tenantId: z.string(),
  /** The role on each brand the person may see (an Owner: `owner` on all of them). */
  brands: z.array(z.object({ id: z.string(), role: z.enum(['owner', 'approver', 'editor', 'viewer']) })),
  googleEnabled: z.boolean(),
}).openapi('Me');

export const SignInOptions = z.object({ google: z.boolean() }).openapi('SignInOptions');

export const Person = z.object({
  userId: z.string(), name: z.string(), email: z.string(), role: TenantRole,
  brands: z.array(z.object({ brandId: z.string(), brandName: z.string(), role: BrandRole })),
  twoFactorEnabled: z.boolean(), lastActive: z.string().nullable(), you: z.boolean(),
}).openapi('Person');
export const PendingInvite = z.object({
  id: z.string(), email: z.string(), role: TenantRole, grants: z.array(z.object({ brandId: z.string(), brandName: z.string(), role: BrandRole })),
  expiresAt: z.string(), expired: z.boolean(),
}).openapi('PendingInvite');
export const People = z.object({ people: z.array(Person), invitations: z.array(PendingInvite) }).openapi('People');

export const InviteBody = z.object({ email: z.string().email().max(254), role: TenantRole, grants: Grants.default([]) }).openapi('InviteBody');
export const RoleBody = z.object({ role: TenantRole, grants: Grants.default([]) }).openapi('RoleBody');

export const InvitationView = z.object({
  email: z.string(), organization: z.string(), role: TenantRole, brands: z.array(z.string()),
  status: z.enum(['pending', 'accepted', 'canceled', 'expired']), hasAccount: z.boolean(), google: z.boolean(),
}).openapi('InvitationView');
export const AcceptBody = z.object({ name: z.string().trim().min(1).max(100), password: z.string().min(12).max(128) }).openapi('AcceptBody');
export const Ok = z.object({ ok: z.literal(true) }).openapi('Ok');
