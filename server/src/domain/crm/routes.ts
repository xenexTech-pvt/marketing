import { createRoute } from '@hono/zod-openapi';
import * as C from '../../contracts/crm.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { getBrand } from '../brands/index.ts';
import { addNote, assign, contactDetail, convertFromInbox, createContact, listContacts, recordConsent, setNext, setStage } from './contacts.ts';
import { exportContacts, importContacts, previewImport } from './portability.ts';

const tags = ['crm'];
const P = '/brands/{brandId}/crm';
const body = <T extends import('@hono/zod-openapi').z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const item = { params: BrandItemParams };
const detail = (brandId: string, id: string) => withBrand(brandId, (tx) => contactDetail(tx, brandId, id));

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: P, tags, request: { params: BrandParams, query: C.ListQuery }, responses: { 200: json(C.List), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const f = c.req.valid('query');
    return c.json(await withBrand(brandId, async (tx) => listContacts(tx, brandId, f, (await getBrand(tx, brandId)).timezone)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/contacts`, tags, request: { params: BrandParams, ...body(C.NewContact) }, responses: { 201: json(C.Detail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const id = await withBrand(brandId, (tx) => createContact(tx, brandId, c.req.valid('json')));
    return c.json(await detail(brandId, id), 201);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/contacts/from-inbox`, tags, request: { params: BrandParams, ...body(C.FromInbox) }, responses: { 201: json(C.Detail), 404: E, 409: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const id = await withBrand(brandId, (tx) => convertFromInbox(tx, brandId, c.req.valid('json').inboxItemId));
    return c.json(await detail(brandId, id), 201);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/contacts/{id}`, tags, request: item, responses: { 200: json(C.Detail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/contacts/{id}/stage`, tags, request: { ...item, ...body(C.SetStage) }, responses: { 200: json(C.Detail), 400: E, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    const b = c.req.valid('json');
    await withBrand(brandId, (tx) => setStage(tx, brandId, id, b.stage, b.reason));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/contacts/{id}/assign`, tags, request: { ...item, ...body(C.Assign) }, responses: { 200: json(C.Detail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => assign(tx, brandId, id, c.req.valid('json').assignee));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/contacts/{id}/next-action`, tags, request: { ...item, ...body(C.SetNext) }, responses: { 200: json(C.Detail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => setNext(tx, brandId, id, c.req.valid('json').nextAction));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/contacts/{id}/notes`, tags, request: { ...item, ...body(C.NewNote) }, responses: { 200: json(C.Detail), 400: E, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => addNote(tx, brandId, id, c.req.valid('json').body));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/contacts/{id}/consents`, tags, request: { ...item, ...body(C.NewConsent) }, responses: { 200: json(C.Detail, 'A new consent record; earlier ones stay.'), 400: E, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => recordConsent(tx, brandId, id, c.req.valid('json')));
    return c.json(await detail(brandId, id), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/import/preview`, tags, request: { params: BrandParams, ...body(C.ImportPreviewBody) }, responses: { 200: json(C.ImportPreview), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    await withBrand(brandId, async () => undefined);
    return c.json(previewImport(c.req.valid('json').csv), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/import`, tags, request: { params: BrandParams, ...body(C.ImportBody) }, responses: { 200: json(C.ImportResult, 'With dryRun nothing is written; the counts are what an import would do.'), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => importContacts(tx, brandId, c.req.valid('json'))), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/export`, tags, request: { params: BrandParams }, responses: { 200: json(C.Export, 'Every contact as CSV. Owner only; the export is recorded on the audit trail with a count.'), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => exportContacts(tx, brandId)), 200);
  });
