// Connecting a brand's Facebook Pages and Instagram accounts with Facebook Login. Mounted by ../routes.ts.
import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../../contracts/publish.ts';
import { withBrand } from '../../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../../http/brand.ts';
import { ValidationError } from '../../../http/errors.ts';
import { errorResponse as E, createRouter, json } from '../../../http/router.ts';
import { toChannel } from '../channels.ts';
import { addMetaChannels, finishLogin, loginPages, startLogin } from './login.ts';

const tags = ['publish'];
const P = '/brands/{brandId}/publish/meta';

export const routes = createRouter()
  .openapi(createRoute({ method: 'post', path: `${P}/connect`, tags, request: { params: BrandParams }, responses: { 200: json(C.MetaConnect), 404: E, 503: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => startLogin(tx, brandId)), 200);
  })
  .openapi(createRoute({
    method: 'get', path: '/publish/meta/callback', tags, request: { query: C.MetaCallbackQuery },
    description: 'Meta\'s redirect after its login dialog: the one route outside /brands/{brandId}, since Meta needs one fixed redirect URI. The brand comes from state.',
    responses: {
      302: { description: 'To the Channels screen: ?meta=<login id> when Facebook granted access, else ?meta_error=<reason>', headers: { Location: { schema: { type: 'string' } } } },
      400: { description: 'A state that is not one of ours', content: { 'text/plain': { schema: z.string() } } },
    },
  }), async (c) => {
    try {
      return c.redirect(await finishLogin(c.req.valid('query')), 302);
    } catch (e) {
      if (e instanceof ValidationError) return c.text(e.message, 400);
      throw e;
    }
  })
  .openapi(createRoute({ method: 'get', path: `${P}/logins/{id}`, tags, request: { params: BrandItemParams }, responses: { 200: json(C.MetaLogin), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => loginPages(tx, brandId, id)), 200);
  })
  .openapi(createRoute({
    method: 'post', path: `${P}/logins/{id}/channels`, tags,
    request: { params: BrandItemParams, body: { required: true, content: { 'application/json': { schema: C.MetaPick } } } },
    responses: { 200: json(z.array(C.Channel), 'The channels made or reconnected'), 400: E, 404: E, 409: E },
  }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json((await withBrand(brandId, (tx) => addMetaChannels(tx, brandId, id, c.req.valid('json')))).map(toChannel), 200);
  });
