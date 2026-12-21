import { createRoute } from '@hono/zod-openapi';
import * as C from '../../contracts/runs.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { createRouter, errorResponse as E, json } from '../../http/router.ts';
import { withBrand } from '../../db/tenant.ts';
import { setEmergency } from '../controls/index.ts';
import { cancel, deadLetters, getRunDetail, listRuns, retry } from './index.ts';
import { runNow, schedulesOf, setSchedule } from './schedules.ts';

const tags = ['workflows'];
const body = <T extends import('@hono/zod-openapi').z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });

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
  )
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/workflows/dead-letter', tags, request: { params: BrandParams, query: C.WorkflowQuery }, responses: { 200: json(C.WorkflowList), 404: E } }),
    async (c) => c.json(await deadLetters(c.req.valid('param').brandId, c.req.valid('query').limit), 200),
  )
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/workflows/schedules', tags, request: { params: BrandParams }, responses: { 200: json(C.Schedules), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => schedulesOf(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({ method: 'put', path: '/brands/{brandId}/workflows/schedules', tags, request: { params: BrandParams, ...body(C.ScheduleSet) }, responses: { 200: json(C.Schedules), 400: E, 404: E, 409: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const b = c.req.valid('json');
      return c.json(await withBrand(brandId, async (tx) => (await setSchedule(tx, brandId, b), schedulesOf(tx, brandId))), 200);
    },
  )
  .openapi(
    createRoute({ method: 'post', path: '/brands/{brandId}/workflows/schedules/run', tags, request: { params: BrandParams, ...body(C.ScheduleRunNow) }, responses: { 200: json(C.RunNowResult), 404: E, 409: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const r = await runNow(brandId, c.req.valid('json').job);
      return c.json({ ...r, schedules: await withBrand(brandId, (tx) => schedulesOf(tx, brandId)) }, 200);
    },
  )
  .openapi(
    createRoute({ method: 'put', path: '/brands/{brandId}/workflows/emergency', tags, request: { params: BrandParams, ...body(C.EmergencySet) }, description: 'Owner only. Stops every model call, search, picture and send for the whole tenant until resumed.', responses: { 200: json(C.Schedules), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, async (tx) => (await setEmergency(tx, brandId, c.req.valid('json').paused), schedulesOf(tx, brandId))), 200);
    },
  );
