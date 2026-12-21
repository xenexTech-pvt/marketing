import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/settings.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { integrationList, testIntegration } from './integrations.ts';
import { setMonthlyCap } from '../controls/index.ts';
import { modelsView, setChoice } from './models.ts';
import { markRotated, secretList } from './secrets.ts';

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
      return c.json({ integrations: list.map((i) => ({ ...i, lastCheckedAt: i.lastCheckedAt?.toISOString() ?? null, expiresAt: i.expiresAt?.toISOString() ?? null })) }, 200);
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
      return c.json({ ...r, checkedAt: r.checkedAt.toISOString(), expiresAt: r.expiresAt?.toISOString() ?? null }, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'put', path: `${P}/cap`, tags, request: { params: BrandParams, ...body(C.SetCap) },
      description: "Owner only. Sets the tenant's monthly AI cap (NPR), or clears it back to AI_MONTHLY_CAP_NPR. Audited.",
      responses: { 200: json(C.ModelsView, 'The view after the change'), 400: E, 404: E },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, async (tx) => (await setMonthlyCap(tx, brandId, c.req.valid('json').capNpr), modelsView(tx, brandId))), 200);
    },
  )
  .openapi(
    createRoute({ method: 'get', path: `${P}/secrets`, tags, request: { params: BrandParams }, description: 'Names, where each is used, whether it is set and when it was last rotated. Never a value.', responses: { 200: json(C.SecretsView), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const list = await withBrand(brandId, (tx) => secretList(tx));
      return c.json({ secrets: list.map((s) => ({ ...s, lastRotatedAt: s.lastRotatedAt?.toISOString() ?? null })) }, 200);
    },
  )
  .openapi(
    createRoute({ method: 'post', path: `${P}/secrets/rotated`, tags, request: { params: BrandParams, ...body(C.SecretRotated) }, description: 'Owner only. Records that a secret was rotated on the server.', responses: { 200: json(C.SecretsView), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const list = await withBrand(brandId, (tx) => markRotated(tx, brandId, c.req.valid('json').name));
      return c.json({ secrets: list.map((s) => ({ ...s, lastRotatedAt: s.lastRotatedAt?.toISOString() ?? null })) }, 200);
    },
  );
