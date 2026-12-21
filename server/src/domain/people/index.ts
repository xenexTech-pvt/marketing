// People and roles: who is in the tenant, what each person may do on which brand, and invitations. The Owner is an organisation
// member with role `owner`; everyone else holds a role per brand (brand_memberships). Better Auth's tables hold the accounts.
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, max, ne, sql } from 'drizzle-orm';
import { auth, INVITE_DAYS, normEmail } from '../../auth/index.ts';
import { config } from '../../config.ts';
import { sendMail } from '../../auth/mailer.ts';
import { currentActor, principal } from '../../auth/context.ts';
import { db } from '../../db/client.ts';
import { brandMemberships, brands, invitation, invitationGrants, member, organization, session, user } from '../../db/schema/index.ts';
import { withTenant, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';

export type Grant = { brandId: string; role: 'approver' | 'editor' | 'viewer' };
type TenantRole = 'owner' | 'member';
const me = () => principal()!;

const brandNames = async (tx: Tx): Promise<Map<string, string>> => new Map((await tx.select({ id: brands.id, name: brands.name }).from(brands)).map((b) => [b.id, b.name]));

/** Checks the grants name brands of this tenant, once each, and a member has at least one. */
async function checkGrants(tx: Tx, role: TenantRole, grants: Grant[]): Promise<Grant[]> {
  if (role === 'owner') return [];
  if (!grants.length) throw new ValidationError('Give the person a role on at least one brand, or make them an Owner');
  const names = await brandNames(tx);
  const seen = new Set<string>();
  for (const g of grants) {
    if (!names.has(g.brandId)) throw new NotFoundError('brand', g.brandId);
    if (seen.has(g.brandId)) throw new ValidationError('A brand appears twice in the roles');
    seen.add(g.brandId);
  }
  return grants;
}

export async function listPeople() {
  const p = me();
  const names = await withTenant(brandNames);
  const grants = await withTenant((tx) => tx.select().from(brandMemberships));
  const rows = await db().select({ m: member, u: user }).from(member).innerJoin(user, eq(user.id, member.userId)).where(eq(member.organizationId, p.tenantId));
  const active = new Map((await db().select({ userId: session.userId, at: max(session.updatedAt) }).from(session).groupBy(session.userId)).map((r) => [r.userId, r.at]));
  const people = rows.map(({ m, u }) => ({
    userId: u.id, name: u.name, email: u.email, role: (m.role === 'owner' ? 'owner' : 'member') as TenantRole,
    brands: grants.filter((g) => g.userId === u.id).map((g) => ({ brandId: g.brandId, brandName: names.get(g.brandId) ?? '', role: g.role })),
    twoFactorEnabled: !!u.twoFactorEnabled, lastActive: active.get(u.id)?.toISOString() ?? null, you: u.id === p.userId,
  }));
  const inv = await db().select().from(invitation).where(and(eq(invitation.organizationId, p.tenantId), eq(invitation.status, 'pending'))).orderBy(desc(invitation.createdAt));
  const gs = new Map((await db().select().from(invitationGrants).where(inArray(invitationGrants.invitationId, inv.map((i) => i.id).concat('-')))).map((g) => [g.invitationId, g.grants]));
  return {
    people,
    invitations: inv.map((i) => ({
      id: i.id, email: i.email, role: (i.role === 'owner' ? 'owner' : 'member') as TenantRole,
      grants: (gs.get(i.id) ?? []).map((g) => ({ ...g, brandName: names.get(g.brandId) ?? '' })),
      expiresAt: i.expiresAt.toISOString(), expired: i.expiresAt.getTime() < Date.now(),
    })),
  };
}

async function mailInvite(id: string, email: string) {
  const p = me();
  const [org] = await db().select({ name: organization.name }).from(organization).where(eq(organization.id, p.tenantId));
  const base = (config.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  await sendMail({
    to: email, subject: `You are invited to ${org?.name ?? 'Prachaar'} on Prachaar`,
    text: `${p.name} invited you to ${org?.name ?? 'Prachaar'} on Prachaar.\n\nAccept the invitation: ${base}/accept-invitation/${id}\n\nIt expires in ${INVITE_DAYS} days. If you were not expecting this, ignore this email.`,
  });
}

export async function invite(i: { email: string; role: TenantRole; grants: Grant[] }) {
  const p = me();
  const email = normEmail(i.email);
  const grants = await withTenant((tx) => checkGrants(tx, i.role, i.grants));
  const [existing] = await db().select({ id: user.id }).from(user).innerJoin(member, and(eq(member.userId, user.id), eq(member.organizationId, p.tenantId))).where(eq(user.email, email));
  if (existing) throw new ConflictError('That person already has access: change their role instead');
  const id = randomBytes(24).toString('base64url');
  await db().transaction(async (tx) => {
    // One live invitation per email: a new one replaces the old.
    const old = (await tx.select({ id: invitation.id, email: invitation.email }).from(invitation).where(and(eq(invitation.organizationId, p.tenantId), eq(invitation.status, 'pending')))).filter((o) => normEmail(o.email) === email);
    if (old.length) await tx.update(invitation).set({ status: 'canceled' }).where(inArray(invitation.id, old.map((o) => o.id)));
    await tx.insert(invitation).values({ id, organizationId: p.tenantId, email, role: i.role, status: 'pending', inviterId: p.userId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) });
    await tx.insert(invitationGrants).values({ invitationId: id, grants });
  });
  await withTenant((tx) => audit(tx, { actor: currentActor(), action: 'people.invite', objectType: 'invitation', objectId: id, result: 'ok', reason: i.role === 'owner' ? 'owner' : `${grants.length} brand role(s)` }));
  await mailInvite(id, email);
  return id;
}

async function mine(id: string) {
  const [inv] = await db().select().from(invitation).where(and(eq(invitation.id, id), eq(invitation.organizationId, me().tenantId), eq(invitation.status, 'pending')));
  if (!inv) throw new NotFoundError('invitation', id);
  return inv;
}

export async function resendInvite(id: string): Promise<void> {
  const inv = await mine(id);
  await db().update(invitation).set({ expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) }).where(eq(invitation.id, id));
  await withTenant((tx) => audit(tx, { actor: currentActor(), action: 'people.invite.resend', objectType: 'invitation', objectId: id, result: 'ok' }));
  await mailInvite(id, inv.email);
}

export async function cancelInvite(id: string): Promise<void> {
  await mine(id);
  await db().update(invitation).set({ status: 'canceled' }).where(eq(invitation.id, id));
  await withTenant((tx) => audit(tx, { actor: currentActor(), action: 'people.invite.cancel', objectType: 'invitation', objectId: id, result: 'ok' }));
}

// Serialize membership changes so concurrent demotions cannot remove the final Owner.
async function target(tx: Tx, userId: string, losingOwnership: boolean) {
  const tenant = me().tenantId;
  await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, tenant)).for('update');
  const [m] = await tx.select().from(member).where(and(eq(member.userId, userId), eq(member.organizationId, tenant)));
  if (!m) throw new NotFoundError('person', userId);
  if (losingOwnership && m.role === 'owner') {
    const [other] = await tx.select({ id: member.id }).from(member)
      .where(and(eq(member.organizationId, tenant), eq(member.role, 'owner'), ne(member.userId, userId))).limit(1);
    if (!other) throw new ConflictError('There must be at least one Owner');
  }
  return m;
}

export async function setRole(userId: string, i: { role: TenantRole; grants: Grant[] }): Promise<void> {
  await withTenant(async (tx) => {
    const m = await target(tx, userId, i.role !== 'owner');
    const grants = await checkGrants(tx, i.role, i.grants);
    await tx.update(member).set({ role: i.role }).where(eq(member.id, m.id));
    await tx.delete(brandMemberships).where(eq(brandMemberships.userId, userId));
    if (grants.length) await tx.insert(brandMemberships).values(grants.map((g) => ({ brandId: g.brandId, userId, role: g.role })));
    await audit(tx, { actor: currentActor(), action: 'people.role', objectType: 'person', objectId: userId, result: 'ok', reason: i.role === 'owner' ? 'owner' : `${grants.length} brand role(s)` });
  });
}

export async function removePerson(userId: string): Promise<void> {
  if (userId === me().userId) throw new ConflictError('You cannot remove yourself');
  await withTenant(async (tx) => {
    const m = await target(tx, userId, true);
    await tx.delete(member).where(eq(member.id, m.id));
    await tx.delete(session).where(eq(session.userId, userId));
    await tx.delete(brandMemberships).where(eq(brandMemberships.userId, userId));
    await audit(tx, { actor: currentActor(), action: 'people.remove', objectType: 'person', objectId: userId, result: 'ok' });
  });
}

/** The signed-in person's own view: who they are and the role they hold on each brand they can see. */
export async function whoAmI() {
  const p = me();
  const [u] = await db().select().from(user).where(eq(user.id, p.userId));
  const all = await withTenant((tx) => tx.select({ id: brands.id }).from(brands));
  const roles = p.isOwner ? all.map((b) => ({ id: b.id, role: 'owner' as const })) : all.filter((b) => p.brandRoles[b.id]).map((b) => ({ id: b.id, role: p.brandRoles[b.id]! }));
  return { user: { id: p.userId, name: p.name, email: p.email, twoFactorEnabled: !!u?.twoFactorEnabled }, isOwner: p.isOwner, tenantId: p.tenantId, brands: roles };
}

// ── The public side of an invitation ─────────────────────────────────────────

export async function invitationView(id: string) {
  const [inv] = await db().select().from(invitation).where(eq(invitation.id, id));
  if (!inv) throw new NotFoundError('invitation', id);
  const [org] = await db().select({ name: organization.name }).from(organization).where(eq(organization.id, inv.organizationId));
  const [g] = await db().select().from(invitationGrants).where(eq(invitationGrants.invitationId, id));
  const names = await db().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${inv.organizationId}, true)`);
    return new Map((await tx.select({ id: brands.id, name: brands.name }).from(brands)).map((b) => [b.id, b.name]));
  });
  const [acct] = await db().select({ id: user.id }).from(user).where(eq(user.email, normEmail(inv.email)));
  const status: 'pending' | 'accepted' | 'canceled' | 'expired' = inv.status === 'pending' && inv.expiresAt.getTime() < Date.now() ? 'expired' : (inv.status as 'pending' | 'accepted' | 'canceled');
  return {
    email: inv.email, organization: org?.name ?? '', role: (inv.role === 'owner' ? 'owner' : 'member') as TenantRole,
    brands: (g?.grants ?? []).map((x) => names.get(x.brandId) ?? ''), status, hasAccount: !!acct,
  };
}

/** Accepts an invitation by making the account: the email on it, the name and password given. Returns the Set-Cookie headers of the new session. */
export async function acceptInvitation(id: string, i: { name: string; password: string }): Promise<Headers> {
  const v = await invitationView(id);
  if (v.status !== 'pending') throw new ConflictError(v.status === 'expired' ? 'This invitation has expired: ask an Owner to send a new one' : 'This invitation is no longer open');
  if (v.hasAccount) throw new ConflictError('That email already has an account: sign in instead');
  const ctx = await auth().$context;
  const u = await ctx.internalAdapter.createUser({ email: normEmail(v.email), name: i.name, emailVerified: true }, { method: 'email-password' });
  await ctx.internalAdapter.linkAccount({ userId: u.id, providerId: 'credential', accountId: u.id, password: await ctx.password.hash(i.password) });
  const res = await auth().api.signInEmail({ body: { email: normEmail(v.email), password: i.password }, asResponse: true });
  return res.headers;
}

export { routes } from './routes.ts';
