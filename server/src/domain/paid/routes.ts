import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/paid.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { approveCampaign, createCampaign, getCampaign, launchCampaign, pauseCampaign, resumeCampaign, updateCampaign } from './campaigns.ts';
import { setLimits } from './limits.ts';
import { recordResults, syncResults } from './results.ts';
import { detail, overview } from './view.ts';

const tags = ['paid'];
const P = '/brands/{brandId}/paid';
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const item = { params: BrandItemParams };
const view = (brandId: string, id: string) => withBrand(brandId, async (tx) => detail(tx, brandId, await getCampaign(tx, brandId, id)));

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: P, tags, request: { params: BrandParams }, responses: { 200: json(C.Overview), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => overview(tx, brandId)), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/settings`, tags, request: { params: BrandParams, ...body(C.LimitsInput) }, responses: { 200: json(C.Limits, 'Owner only. Every change is audited.'), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => setLimits(tx, brandId, c.req.valid('json'))), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/campaigns`, tags, request: { params: BrandParams, ...body(C.CampaignInput) }, responses: { 200: json(C.Detail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const row = await withBrand(brandId, (tx) => createCampaign(tx, brandId, c.req.valid('json')));
    return c.json(await view(brandId, row.id), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/campaigns/{id}`, tags, request: item, responses: { 200: json(C.Detail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'patch', path: `${P}/campaigns/{id}`, tags, request: { ...item, ...body(C.CampaignPatch) }, responses: { 200: json(C.Detail, 'A new revision: an earlier approval no longer matches.'), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => updateCampaign(tx, brandId, id, c.req.valid('json')));
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/campaigns/{id}/approve`, tags, request: { ...item, ...body(C.ApproveBody) }, responses: { 200: json(C.Detail), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => approveCampaign(tx, brandId, id, c.req.valid('json').payloadHash));
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/campaigns/{id}/launch`, tags, request: { ...item, ...body(C.LaunchBody) }, responses: { 200: json(C.Detail, 'Records the launch of an approved plan. Needs the platform campaign id while no platform is connected.'), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => launchCampaign(tx, brandId, id, c.req.valid('json').platformCampaignId));
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/campaigns/{id}/pause`, tags, request: { ...item, ...body(C.ReasonBody) }, responses: { 200: json(C.Detail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => pauseCampaign(tx, brandId, id, c.req.valid('json').reason));
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/campaigns/{id}/resume`, tags, request: item, responses: { 200: json(C.Detail), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => resumeCampaign(tx, brandId, id));
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/campaigns/{id}/results`, tags, request: { ...item, ...body(C.ResultsBody) }, responses: { 200: json(C.Detail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => recordResults(tx, brandId, id, c.req.valid('json')));
    return c.json(await view(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/sync`, tags, request: { params: BrandParams }, responses: { 200: json(C.SyncResult), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => syncResults(tx, brandId)), 200);
  });
