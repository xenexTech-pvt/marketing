import { createRoute, z } from '@hono/zod-openapi';
import { runAs } from '../../auth/context.ts';
import * as C from '../../contracts/journeys.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { contactsSource } from './contacts.ts';
import {
  approveTemplateVersion, createJourney, createTemplate, journeyDetail, listJourneys, listSuppressions, pauseJourney, removeSuppression,
  sendCheck, startJourney, suppress, updateJourney, updateTemplate, emailKey, isSuppressed,
} from './store.ts';
import { readUnsubscribeToken } from './unsubscribe.ts';

const tags = ['journeys'];
const P = '/brands/{brandId}/journeys';
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const item = { params: BrandItemParams };
const TemplateParams = BrandItemParams.extend({ templateId: z.string().openapi({ param: { name: 'templateId', in: 'path' } }) });
const TokenParams = z.object({ token: z.string().openapi({ param: { name: 'token', in: 'path' } }) });
const html = { description: 'A small page', content: { 'text/html': { schema: z.string() } } };

const page = (title: string, text: string, form = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
  `<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>${form}</body></html>`;

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: P, tags, request: { params: BrandParams }, responses: { 200: json(C.List), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => listJourneys(tx, brandId)), 200);
  })
  .openapi(createRoute({ method: 'post', path: P, tags, request: { params: BrandParams, ...body(C.Create) }, responses: { 201: json(C.JourneyDetail), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => createJourney(tx, brandId, c.req.valid('json'))), 201);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/suppressions`, tags, request: { params: BrandParams }, responses: { 200: json(C.Suppressions), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => listSuppressions(tx, brandId)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/suppressions`, tags, request: { params: BrandParams, ...body(C.SuppressionCreate) }, responses: { 200: json(C.Suppressions), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, async (tx) => { await suppress(tx, brandId, c.req.valid('json').email, 'manual', null); return listSuppressions(tx, brandId); }), 200);
  })
  .openapi(createRoute({ method: 'delete', path: `${P}/suppressions/{id}`, tags, request: item, responses: { 200: json(C.Suppressions, 'Removing an address allows email to it again: Owner only.'), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, async (tx) => { await removeSuppression(tx, brandId, id); return listSuppressions(tx, brandId); }), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/{id}`, tags, request: item, responses: { 200: json(C.JourneyDetail), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => journeyDetail(tx, brandId, id)), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/{id}`, tags, request: { ...item, ...body(C.Update) }, responses: { 200: json(C.JourneyDetail), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => updateJourney(tx, brandId, id, c.req.valid('json'))), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/{id}/check`, tags, request: item, responses: { 200: json(C.Check), 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => sendCheck(tx, brandId, id)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/{id}/start`, tags, request: item, responses: { 200: json(C.JourneyDetail, 'Approver only. Refused while the check has blockers.'), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => startJourney(tx, brandId, id)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/{id}/pause`, tags, request: item, responses: { 200: json(C.JourneyDetail), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => pauseJourney(tx, brandId, id)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/{id}/templates`, tags, request: { ...item, ...body(C.TemplateCreate) }, responses: { 201: json(C.Template), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => createTemplate(tx, brandId, id, c.req.valid('json'))), 201);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/{id}/templates/{templateId}`, tags, request: { params: TemplateParams, ...body(C.TemplateUpdate) }, responses: { 200: json(C.Template), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id, templateId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => updateTemplate(tx, brandId, id, templateId, c.req.valid('json'))), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/{id}/templates/{templateId}/approve`, tags, request: { params: TemplateParams, ...body(C.TemplateApprove) }, responses: { 200: json(C.Template, 'Approver only, and not the person who wrote this version.'), 404: E, 409: E } }), async (c) => {
    const { brandId, id, templateId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => approveTemplateVersion(tx, brandId, id, templateId, c.req.valid('json'))), 200);
  })
  // The unsubscribe link in every email. Public: the signed token is the authority. A GET only shows the page, so a mail scanner that
  // opens the link unsubscribes nobody; the POST (also what mail clients send for one-click unsubscribe) does it.
  .openapi(createRoute({ method: 'get', path: '/unsubscribe/{token}', tags, request: { params: TokenParams }, responses: { 200: html, 404: html } }), async (c) => {
    const { token } = c.req.valid('param');
    if (!readUnsubscribeToken(token)) return c.html(page('This link does not work', 'It may have been cut short when it was copied. Reply to the email and ask to be taken off.'), 404);
    return c.html(page('Unsubscribe', 'Stop all emails from this sender?', `<form method="post"><button type="submit" style="font:inherit;padding:.5rem 1rem">Unsubscribe</button></form>`), 200);
  })
  .openapi(createRoute({ method: 'post', path: '/unsubscribe/{token}', tags, request: { params: TokenParams }, responses: { 200: html, 404: html } }), async (c) => {
    const claims = readUnsubscribeToken(c.req.valid('param').token);
    if (!claims) return c.html(page('This link does not work', 'It may have been cut short when it was copied. Reply to the email and ask to be taken off.'), 404);
    const as = { userId: 'unsubscribe-link', name: 'Unsubscribe link', email: 'unsubscribe-link@invalid', tenantId: claims.tenantId, isOwner: true, brandRoles: {} };
    const done = await runAs(as, async () => {
      const contacts = contactsSource();
      const contact = await contacts.snapshot(claims.brandId, claims.contactId);
      if (!contact?.email) return false;
      await withBrand(claims.brandId, async (tx) => {
        if (!(await isSuppressed(tx, claims.brandId, emailKey(contact.email!)))) await suppress(tx, claims.brandId, contact.email!, 'unsubscribed', claims.journeyId);
      });
      await contacts.optOut(claims.brandId, claims.contactId);
      return true;
    });
    return c.html(done ? page('You are unsubscribed', 'You will get no more emails from us.') : page('This link does not work', 'We could not find you. Reply to the email and ask to be taken off.'), done ? 200 : 404);
  });
