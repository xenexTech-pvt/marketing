import { createRoute } from '@hono/zod-openapi';
import * as C from '../../contracts/roles.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandParams } from '../../http/brand.ts';
import { createRouter, errorResponse as E, json } from '../../http/router.ts';
import { listRoles, setRole } from './index.ts';

const tags = ['roles'];

export const routes = createRouter()
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/roles', tags, request: { params: BrandParams }, responses: { 200: json(C.AiRoles), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => listRoles(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'put', path: '/brands/{brandId}/roles', tags,
      request: { params: BrandParams, body: { required: true, content: { 'application/json': { schema: C.AiRoleSwitch } } } },
      responses: { 200: json(C.AiRoles), 400: E, 404: E },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { role, enabled } = c.req.valid('json');
      return c.json(await withBrand(brandId, async (tx) => (await setRole(tx, brandId, role, enabled), listRoles(tx, brandId))), 200);
    },
  );
