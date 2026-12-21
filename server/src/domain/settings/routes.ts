import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/settings.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { integrationList, testIntegration } from './integrations.ts';
import { modelsView, setChoice } from './models.ts';

const tags = ['settings'];
const P = '/brands/{brandId}/settings';
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });

export const routes = createRouter()
  .openapi(
    createRoute({ method: 'get', path: `${P}/models`, tags, request: { params: BrandParams }, responses: { 200: json(C.ModelsView), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => modelsView(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'put', path: `${P}/models`, tags, request: { params: BrandParams, ...body(C.SetChoice) },
      responses: { 200: json(C.ModelsView, 'The view after the change'), 400: E, 404: E, 409: E },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { task, model } = c.req.valid('json');
      return c.json(await withBrand(brandId, (tx) => setChoice(tx, brandId, task, model)), 200);
    },
  )
  .openapi(
    createRoute({ method: 'get', path: `${P}/integrations`, tags, request: { params: BrandParams }, responses: { 200: json(C.IntegrationsView), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const list = await withBrand(brandId, (tx) => integrationList(tx, brandId));
      return c.json({ integrations: list.map((i) => ({ ...i, lastCheckedAt: i.lastCheckedAt?.toISOString() ?? null })) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/integrations/test`, tags, request: { params: BrandParams, ...body(C.TestBody) },
      description: 'Runs a harmless check of one connection (a read or a key-present check; nothing is posted or spent) and records it.',
      responses: { 200: json(C.TestResult), 404: E },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const r = await withBrand(brandId, (tx) => testIntegration(tx, brandId, c.req.valid('json').key));
      return c.json({ ...r, checkedAt: r.checkedAt.toISOString() }, 200);
    },
  );
