import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/people.ts';
import { googleEnabled } from '../../auth/index.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { acceptInvitation, cancelInvite, invitationView, invite, listPeople, removePerson, resendInvite, setRole, whoAmI } from './index.ts';

const tags = ['people'];
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const IdParam = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' } }) });
const UserParam = z.object({ userId: z.string().openapi({ param: { name: 'userId', in: 'path' } }) });
const ok = { ok: true } as const;

/** Mounted under /api. Sign-in itself is Better Auth's, at /api/auth/*. `/people` routes are for Owners only (auth/gate.ts). */
export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: '/sign-in-options', tags, description: 'Public: what the sign-in page may offer.', responses: { 200: json(C.SignInOptions) } }),
    (c) => c.json({ google: googleEnabled() }, 200))
  .openapi(createRoute({ method: 'get', path: '/me', tags, description: 'The signed-in person, and their role on each brand they can see.', responses: { 200: json(C.Me), 401: E } }),
    async (c) => c.json({ ...(await whoAmI()), googleEnabled: googleEnabled() }, 200))
  .openapi(createRoute({ method: 'get', path: '/people', tags, responses: { 200: json(C.People), 401: E, 403: E } }), async (c) => c.json(await listPeople(), 200))
  .openapi(createRoute({ method: 'post', path: '/people/invitations', tags, request: body(C.InviteBody), responses: { 201: json(z.object({ id: z.string() })), 400: E, 404: E, 409: E } }),
    async (c) => c.json({ id: await invite(c.req.valid('json')) }, 201))
  .openapi(createRoute({ method: 'post', path: '/people/invitations/{id}/resend', tags, request: { params: IdParam }, responses: { 200: json(C.Ok), 404: E } }),
    async (c) => { await resendInvite(c.req.valid('param').id); return c.json(ok, 200); })
  .openapi(createRoute({ method: 'delete', path: '/people/invitations/{id}', tags, request: { params: IdParam }, responses: { 200: json(C.Ok), 404: E } }),
    async (c) => { await cancelInvite(c.req.valid('param').id); return c.json(ok, 200); })
  .openapi(createRoute({ method: 'put', path: '/people/{userId}/role', tags, request: { params: UserParam, ...body(C.RoleBody) }, responses: { 200: json(C.Ok), 400: E, 404: E, 409: E } }),
    async (c) => { await setRole(c.req.valid('param').userId, c.req.valid('json')); return c.json(ok, 200); })
  .openapi(createRoute({ method: 'delete', path: '/people/{userId}', tags, request: { params: UserParam }, responses: { 200: json(C.Ok), 404: E, 409: E } }),
    async (c) => { await removePerson(c.req.valid('param').userId); return c.json(ok, 200); })
  .openapi(createRoute({ method: 'get', path: '/invitations/{id}', tags, description: 'Public: what the accept-invitation page shows. The id in the emailed link is the credential.', request: { params: IdParam }, responses: { 200: json(C.InvitationView), 404: E } }),
    async (c) => c.json({ ...(await invitationView(c.req.valid('param').id)), google: googleEnabled() }, 200))
  .openapi(createRoute({ method: 'post', path: '/invitations/{id}/accept', tags, description: 'Public: makes the account (name and password) and signs the person in.', request: { params: IdParam, ...body(C.AcceptBody) }, responses: { 200: json(C.Ok), 400: E, 404: E, 409: E } }),
    async (c) => {
      const h = await acceptInvitation(c.req.valid('param').id, c.req.valid('json'));
      for (const cookie of h.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
      return c.json(ok, 200);
    });
