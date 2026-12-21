import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/seo.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { createRouter, errorResponse as E, json } from '../../http/router.ts';
import { cancelAudit, createAudit, getAudit, retryAudit } from './audit.ts';
import { generateBrief, getBrief, sendToStudio } from './briefs.ts';
import { deleteAnswer, logAnswer, runGeoCheck } from './geo.ts';
import { overview, toAnswer, toAudit, toTopic } from './overview.ts';
import { generateTopics, setTopicStatus } from './topics.ts';

const tags = ['seo'];
const P = '/brands/{brandId}/seo';
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const item = { params: BrandItemParams };
const iso = (d: Date) => d.toISOString();

const audit = (brandId: string, id: string) => withBrand(brandId, async (tx) => toAudit(await getAudit(tx, brandId, id)));
const briefOut = (b: Awaited<ReturnType<typeof getBrief>>): z.infer<typeof C.Brief> => ({ ...b, createdAt: iso(b.createdAt) });

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: P, tags, request: { params: BrandParams }, responses: { 200: json(C.Overview, 'The latest audit, the topic plan and the GEO view'), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => overview(tx, brandId)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/audits`, tags, request: { params: BrandParams }, responses: { 201: json(C.Audit, 'Running. Free: no model is called; at most 25 pages and 30 links are read.'), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await audit(brandId, await createAudit(brandId)), 201);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/audits/{id}`, tags, request: item, responses: { 200: json(C.Audit), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await audit(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/audits/{id}/cancel`, tags, request: item, responses: { 200: json(C.Audit), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await cancelAudit(brandId, id);
    return c.json(await audit(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/audits/{id}/retry`, tags, request: item, responses: { 200: json(C.Audit), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await retryAudit(brandId, id);
    return c.json(await audit(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/topics/generate`, tags, request: { params: BrandParams }, responses: { 200: json(z.array(C.Topic), 'The new topics. Paid: one model call, checked against the monthly cap.'), 400: E, 402: E, 404: E, 409: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json((await generateTopics(brandId)).map((t) => toTopic(t, null)), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/topics/{id}/status`, tags, request: { ...item, ...body(C.TopicSet) }, responses: { 200: json(C.Topic), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    const t = await withBrand(brandId, (tx) => setTopicStatus(tx, brandId, id, c.req.valid('json').status));
    return c.json(toTopic(t, null), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/topics/{id}/brief`, tags, request: item, responses: { 201: json(C.Brief, 'Paid: one model call, written from the approved facts the topic cites'), 400: E, 402: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(briefOut(await generateBrief(brandId, id)), 201);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/briefs/{id}/studio`, tags, request: item, responses: { 200: json(C.StudioHandoff, 'A Studio draft on the website channel'), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    const { brief, draftId } = await withBrand(brandId, (tx) => sendToStudio(tx, brandId, id));
    return c.json({ brief: briefOut(brief), draftId }, 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/geo/check`, tags, request: { params: BrandParams }, responses: { 200: json(C.GeoCheck, 'Paid: one model call over up to 5 pages of the brand site'), 400: E, 402: E, 404: E, 409: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const g = await runGeoCheck(brandId);
    return c.json({ id: g.id, createdAt: iso(g.createdAt), pages: g.pages, items: g.items, cost: g.cost }, 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/answers`, tags, request: { params: BrandParams, ...body(C.AnswerCreate) }, responses: { 201: json(C.Answer, 'Logged. Nothing is sent to any engine.'), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(toAnswer(await withBrand(brandId, (tx) => logAnswer(tx, brandId, c.req.valid('json')))), 201);
  })
  .openapi(createRoute({ method: 'delete', path: `${P}/answers/{id}`, tags, request: item, responses: { 204: { description: 'Removed' }, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => deleteAnswer(tx, brandId, id));
    return c.body(null, 204);
  });
