import { randomUUID } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { organization, twoFactor } from 'better-auth/plugins';
import { config } from '../config.ts';
import { db } from '../db/client.ts';
import * as schema from '../db/schema/index.ts';
import { invitation, invitationGrants, member, organization as orgTable, user as userTable } from '../db/schema/index.ts';
import { logger } from '../log.ts';

import { sendMail } from './mailer.ts';

export const INVITE_DAYS = 7;
const base = () => (config.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const prod = process.env.NODE_ENV === 'production';

/** The address a person types, as stored: trimmed and lower-cased. Compare emails only through this. */
export const normEmail = (e: string): string => e.trim().toLowerCase();

export const googleEnabled = (): boolean => !!(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);

/** Pending, unexpired invitations for an email. Better Auth has no list by email, so this reads the table. */
export async function pendingInvitations(email: string) {
  const e = normEmail(email);
  const rows = await db()
    .select()
    .from(invitation)
    .where(and(eq(invitation.status, 'pending'), gt(invitation.expiresAt, new Date())));
  return rows.filter((r) => normEmail(r.email) === e);
}

/**
 * Turns every pending invitation for this person into membership: the organisation (tenant) and, for a non-Owner, the brand roles
 * the invitation granted. Called when an invited person has an account, by the accept page, or by the Google first sign-in.
 */
export async function joinFromInvitations(userId: string, email: string): Promise<number> {
  const pending = await pendingInvitations(email);
  for (const inv of pending) {
    await db().transaction(async (tx) => {
      const [claimed] = await tx
        .update(invitation)
        .set({ status: 'accepted' })
        .where(and(eq(invitation.id, inv.id), eq(invitation.status, 'pending'), gt(invitation.expiresAt, new Date())))
        .returning();
      if (!claimed) return;
      await tx
        .insert(member)
        .values({ id: randomUUID(), organizationId: inv.organizationId, userId, role: inv.role === 'owner' ? 'owner' : 'member' })
        .onConflictDoUpdate({
          target: [member.organizationId, member.userId],
          set: { role: inv.role === 'owner' ? 'owner' : 'member' },
        });
      const [g] = await tx.select().from(invitationGrants).where(eq(invitationGrants.invitationId, inv.id));
      if (inv.role !== 'owner') {
        await tx.execute(sql`select set_config('app.tenant_id', ${inv.organizationId}, true)`);
        for (const x of g?.grants ?? [])
          await tx
            .insert(schema.brandMemberships)
            .values({ brandId: x.brandId, userId, role: x.role, tenantId: inv.organizationId })
            .onConflictDoUpdate({ target: [schema.brandMemberships.brandId, schema.brandMemberships.userId], set: { role: x.role } });
      }
    });
  }
  return pending.length;
}

function build() {
  const google = googleEnabled();
  return betterAuth({
    appName: 'Prachaar',
    baseURL: base(),
    secret: config.BETTER_AUTH_SECRET ?? 'development-only-secret-not-for-production-0000',
    trustedOrigins: [base()],
    database: drizzleAdapter(db(), { provider: 'pg', schema: { ...schema, rateLimit: schema.rateLimit } }),
    // The ids stay Better Auth's own; our uuid columns are elsewhere.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // invite only: an account is made by accepting an invitation or by `pnpm owner:create`
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendMail({
          to: user.email,
          subject: 'Set or reset your Prachaar password',
          text: `Open this link to choose a password. It works once and expires in one hour.\n\n${url}\n\nIf you did not ask for this, ignore this email.`,
        });
      },
    },
    socialProviders: google
      ? { google: { clientId: config.GOOGLE_CLIENT_ID!, clientSecret: config.GOOGLE_CLIENT_SECRET!, disableImplicitSignUp: false } }
      : {},
    account: { accountLinking: { enabled: true, trustedProviders: ['google'] } },
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60, freshAge: 60 * 15 },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 15 * 60, max: 10 },
        '/two-factor/verify-totp': { window: 15 * 60, max: 10 },
        '/two-factor/verify-backup-code': { window: 15 * 60, max: 10 },
        '/request-password-reset': { window: 15 * 60, max: 5 },
        '/reset-password': { window: 15 * 60, max: 10 },
      },
    },
    advanced: {
      useSecureCookies: prod,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure: prod },
      // Only x-real-ip: nginx sets it to $remote_addr. The first x-forwarded-for value is whatever the client sent, so trusting it would let
      // a spoofed header dodge the sign-in rate limits.
      ipAddress: { ipAddressHeaders: ['x-real-ip'] },
    },
    databaseHooks: {
      user: {
        create: {
          // Invite only. A new account needs a pending invitation for its email (the Google first sign-in, the accept page) or the owner:create command.
          before: async (u) => {
            if (bootstrapping.getStore()) return { data: { ...u, email: normEmail(u.email) } };
            if (!u.emailVerified || !(await pendingInvitations(u.email)).length)
              throw new APIError('FORBIDDEN', { message: 'This email has no account and no invitation. Ask an Owner to invite you.' });
            return { data: { ...u, email: normEmail(u.email) } };
          },
          after: async (u) => {
            if (!bootstrapping.getStore()) await joinFromInvitations(u.id, u.email);
          },
        },
      },
    },
    plugins: [
      organization({
        allowUserToCreateOrganization: false,
        invitationExpiresIn: INVITE_DAYS * 24 * 3600,
        cancelPendingInvitationsOnReInvite: true,
        sendInvitationEmail: async (d) => {
          await sendMail({
            to: d.email,
            subject: `You are invited to ${d.organization.name} on Prachaar`,
            text: `${d.inviter.user.name} invited you to ${d.organization.name} on Prachaar.\n\nAccept the invitation: ${base()}/accept-invitation/${d.id}\n\nIt expires in ${INVITE_DAYS} days. If you were not expecting this, ignore this email.`,
          });
        },
      }),
      twoFactor({ issuer: 'Prachaar', backupCodeOptions: { amount: 10 } }),
    ],
    logger: {
      level: 'warn',
      log: (level) => logger[level === 'error' ? 'error' : 'warn']('Authentication provider reported a problem'),
    },
  });
}

import { AsyncLocalStorage } from 'node:async_hooks';
/** True inside the owner:create command, which makes the first account without an invitation. */
export const bootstrapping = new AsyncLocalStorage<boolean>();

let instance: ReturnType<typeof build> | undefined;
export const auth = () => (instance ??= build());
/** Forgets the instance, which holds the app database. Tests only, after the database changes. */
export const resetAuth = () => {
  instance = undefined;
};
export { orgTable, userTable };
