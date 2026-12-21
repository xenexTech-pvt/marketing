import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/inbox.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { itemDetail } from './detail.ts';
import { assignItem, escalateItem, hideItem, listInbox, setStatus, syncInbox } from './items.ts';
import { approveItemReply, draftReply, editReply, resolveUnknown, sendReply } from './reply.ts';

const tags = ['inbox'];
const P = '/brands/{brandId}/inbox';
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const item = { params: BrandItemParams };

/** The item as the screen shows it after an action. */
const detail = (brandId: string, id: string) => withBrand(brandId, (tx) => itemDetail(tx, brandId, id));

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: P, tags, request: { params: BrandParams, query: C.ListQuery }, responses: { 200: json(C.List), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => listInbox(tx, brandId, c.req.valid('query'))), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/sync`, tags, request: { params: BrandParams }, responses: { 200: json(C.SyncResult, 'What was pulled and classified. Classifying is paid: one model call per 20 new items, checked against the monthly cap; a refusal is in errors.'), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    await withBrand(brandId, async () => undefined);
    return c.json(await syncInbox(brandId), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/items/{id}`, tags, request: item, responses: { 200: json(C.ItemDetail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/assign`, tags, request: { ...item, ...body(C.Assign) }, responses: { 200: json(C.ItemDetail), 400: E, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => assignItem(tx, brandId, id, c.req.valid('json').assignee));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/status`, tags, request: { ...item, ...body(C.SetStatus) }, responses: { 200: json(C.ItemDetail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => setStatus(tx, brandId, id, c.req.valid('json').status));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/hide`, tags, request: { ...item, ...body(C.Hide) }, responses: { 200: json(C.ItemDetail), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    const b = c.req.valid('json');
    await hideItem(brandId, id, b.hidden, b.onPlatform);
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/escalate`, tags, request: { ...item, ...body(C.Escalate) }, responses: { 200: json(C.ItemDetail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => escalateItem(tx, brandId, id, c.req.valid('json').reason));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/reply/draft`, tags, request: item, responses: { 200: json(C.ItemDetail, 'The reply drafted from approved facts. One paid model call, checked against the monthly cap.'), 402: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await draftReply(brandId, id);
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/items/{id}/reply`, tags, request: { ...item, ...body(C.EditReply) }, responses: { 200: json(C.ItemDetail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => editReply(tx, brandId, id, c.req.valid('json').text));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/reply/approve`, tags, request: { ...item, ...body(C.ApproveReply) }, responses: { 200: json(C.ItemDetail), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => approveItemReply(tx, brandId, id, c.req.valid('json')));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/reply/send`, tags, request: item, responses: { 200: json(C.ItemDetail, 'Sent, failed or unknown: see the reply state'), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await sendReply(brandId, id);
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/items/{id}/reply/resolve-unknown`, tags, request: { ...item, ...body(C.ResolveUnknown) }, responses: { 200: json(C.ItemDetail), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => resolveUnknown(tx, brandId, id, c.req.valid('json').posted));
    return c.json(await detail(brandId, id), 200);
  });
