import { eq } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { brandMemberships, member } from '../db/schema/index.ts';
import { withBrand } from '../db/tenant.ts';
import { errorBody } from '../http/errors.ts';
import { auth, joinFromInvitations } from './index.ts';
import { atLeast, roleOn, runAs, type Principal, type Role } from './context.ts';
import { requiredRole } from './permissions.ts';

/** The signed-in person for these request headers, or null without a valid session or without an organisation to belong to. */
export async function principalFor(headers: Headers): Promise<Principal | null> {
  const s = await auth().api.getSession({ headers });
  if (!s) return null;
  let [m] = await db().select().from(member).where(eq(member.userId, s.user.id)).limit(1);
  // A known person invited again (removed earlier, or invited to a tenant after they signed in with Google) joins on their next request.
  if (!m && (await joinFromInvitations(s.user.id, s.user.email)))
    [m] = await db().select().from(member).where(eq(member.userId, s.user.id)).limit(1);
  if (!m) return null;
  const brandRoles: Record<string, Role> = {};
  if (m.role !== 'owner') {
    const rows = await db().transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${m.organizationId}, true)`);
      return tx
        .select({ brandId: brandMemberships.brandId, role: brandMemberships.role })
        .from(brandMemberships)
        .where(eq(brandMemberships.userId, s.user.id));
    });
    for (const r of rows) brandRoles[r.brandId] = r.role;
  }
  return {
    userId: s.user.id,
    name: s.user.name,
    email: s.user.email,
    tenantId: m.organizationId,
    isOwner: m.role === 'owner',
    brandRoles,
  };
}

const forbidden = (have: Role | null, need: Role) =>
  errorBody('forbidden', `Your role (${have ?? 'none'}) cannot do this. It needs ${need}.`) as ReturnType<typeof errorBody> & {
    error: { need?: Role; role?: Role | null };
  };

/** Public: the health check and Better Auth's own routes (they check the session themselves). */
const isPublic = (path: string) =>
  path === '/api/health' || path.startsWith('/api/auth/') || path === '/api/sign-in-options' || path.startsWith('/api/invitations/');

/**
 * Every /api route but the public ones: 401 without a session, 404 for a brand the person's roles do not name (audited, as for another
 * tenant's brand), 403 when the role is below the route's minimum (permissions.ts). The rest of the request runs as that person.
 */
export const gate =
  (resolve: typeof principalFor): MiddlewareHandler =>
  async (c, next) => {
    const path = c.req.path;
    if (isPublic(path) || !/^\/api\/(brands|me|people|publish)(\/|$)/.test(path)) return next();
    const p = await resolve(c.req.raw.headers);
    // A platform's redirect arrives in the browser of the person who started the login: it runs as them when the cookie came along, and is
    // otherwise checked by its own single-use state. That state names the brand, where they need the role that connects accounts.
    if (/^\/api\/publish\/(meta|connect\/[a-z]+)\/callback\/?$/.test(path)) {
      if (!p) return next();
      const have = roleOn(p, (c.req.query('state') ?? '').split('.')[0]!.toLowerCase());
      if (!atLeast(have, 'approver')) return c.json(forbidden(have, 'approver'), 403);
      return runAs(p, () => next());
    }
    if (!p) return c.json(errorBody('unauthenticated', 'Sign in to continue'), 401);
    const m = /^\/api\/brands\/([^/]+)(\/.*)?$/.exec(path);
    if (m) {
      const brandId = decodeURIComponent(m[1]!);
      const have = roleOn(p, brandId.toLowerCase());
      if (!have) await runAs(p, () => withBrand(brandId, async () => undefined)); // throws NotFoundError and leaves the denied audit event
      const need = requiredRole(c.req.method, decodeURIComponent(m[2] ?? ''));
      if (!atLeast(have, need)) {
        const body = forbidden(have, need);
        body.error.need = need;
        body.error.role = have;
        return c.json(body, 403);
      }
    } else if (/^\/api\/people(\/|$)/.test(path) && !p.isOwner) {
      return c.json(forbidden(null, 'owner'), 403);
    } else if (path === '/api/brands' && c.req.method === 'POST' && !p.isOwner) {
      return c.json(forbidden(null, 'owner'), 403);
    }
    return runAs(p, () => next());
  };
