import { createRoute } from '@hono/zod-openapi';
import * as C from '../../contracts/runs.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { createRouter, errorResponse as E, json } from '../../http/router.ts';
import { cancel, getRunDetail, listRuns, retry } from './index.ts';

const tags = ['workflows'];

export const routes = createRouter()
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/runs', tags, request: { params: BrandParams, query: C.WorkflowQuery }, responses: { 200: json(C.WorkflowList), 404: E } }),
    async (c) => c.json(await listRuns(c.req.valid('param').brandId, c.req.valid('query').limit), 200),
  )
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/runs/{id}', tags, request: { params: BrandItemParams }, responses: { 200: json(C.WorkflowDetail), 404: E } }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await getRunDetail(brandId, id), 200);
    },
  )
  .openapi(
    createRoute({ method: 'post', path: '/brands/{brandId}/runs/{id}/cancel', tags, request: { params: BrandItemParams }, responses: { 200: json(C.WorkflowDetail), 404: E, 409: E } }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      await cancel(brandId, id);
      return c.json(await getRunDetail(brandId, id), 200);
    },
  )
  .openapi(
    createRoute({ method: 'post', path: '/brands/{brandId}/runs/{id}/retry', tags, request: { params: BrandItemParams }, responses: { 200: json(C.WorkflowDetail), 404: E, 409: E } }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      await retry(brandId, id);
      return c.json(await getRunDetail(brandId, id), 200);
    },
  );
