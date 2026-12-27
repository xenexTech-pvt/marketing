// Connecting TikTok, LinkedIn, YouTube, X and Threads accounts. Mounted by ../routes.ts.
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import * as C from '../../../contracts/publish.ts';
import { withBrand } from '../../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../../http/brand.ts';
import { ValidationError } from '../../../http/errors.ts';
import { errorResponse as E, createRouter, json } from '../../../http/router.ts';
import { toChannel } from '../channels.ts';
import { providerOf } from '../connectors/index.ts';
import { addAccounts, finishLogin, loginAccounts, missingSettings, startLogin } from './flow.ts';
import { PROVIDERS, type ProviderId } from './types.ts';

const tags = ['publish'];
const P = '/brands/{brandId}/publish';
const ProviderParam = z.object({ provider: C.Provider.openapi({ param: { name: 'provider', in: 'path' } }) });

const done = async (c: Context, provider: ProviderId, q: { code?: string; state?: string; error?: string }) => {
  try {
    return c.redirect(await finishLogin(provider, q), 302);
  } catch (e) {
    if (e instanceof ValidationError) return c.text(e.message, 400);
    throw e;
  }
};

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: `${P}/connect`, tags, request: { params: BrandParams }, responses: { 200: json(z.array(C.ProviderState), 'The platforms whose accounts can be connected through their own sign-in'), 404: E } }), async (c) => {
    await withBrand(c.req.valid('param').brandId, async () => undefined);
    return c.json(PROVIDERS.map((id) => ({ provider: id, name: providerOf(id).name, ready: !missingSettings(providerOf(id)).length })), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/connect/{provider}`, tags, request: { params: BrandParams.extend(ProviderParam.shape) }, responses: { 200: json(C.MetaConnect), 404: E, 503: E } }), async (c) => {
    const { brandId, provider } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => startLogin(tx, brandId, provider)), 200);
  })
  .openapi(createRoute({
    method: 'get', path: '/publish/connect/{provider}/callback', tags, request: { params: ProviderParam, query: C.MetaCallbackQuery },
    description: 'The platform\'s redirect after its consent page, outside /brands/{brandId} since a platform needs one fixed redirect URI. The brand comes from state.',
    responses: {
      302: { description: 'To the Channels screen: ?login=<login id>, else ?connect_error=<reason>', headers: { Location: { schema: { type: 'string' } } } },
      400: { description: 'A state that is not one of ours', content: { 'text/plain': { schema: z.string() } } }, 503: E,
    },
  }), async (c) => {
    return (await done(c, c.req.valid('param').provider, c.req.valid('query'))) as never;
  })
  .openapi(createRoute({ method: 'get', path: `${P}/sign-ins/{id}`, tags, request: { params: BrandItemParams }, responses: { 200: json(C.PlatformLogin), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => loginAccounts(tx, brandId, id)), 200);
  })
  .openapi(createRoute({
    method: 'post', path: `${P}/sign-ins/{id}/channels`, tags,
    request: { params: BrandItemParams, body: { required: true, content: { 'application/json': { schema: C.PlatformPick } } } },
    responses: { 200: json(z.array(C.Channel), 'The channels made or reconnected'), 400: E, 404: E, 409: E },
  }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json((await withBrand(brandId, (tx) => addAccounts(tx, brandId, id, c.req.valid('json').ids))).map(toChannel), 200);
  });

// The same callback with a slash at the end: TikTok registers no other kind.
routes.get('/publish/connect/tiktok/callback/', (c) => done(c, 'tiktok', { code: c.req.query('code'), state: c.req.query('state'), error: c.req.query('error') }));
