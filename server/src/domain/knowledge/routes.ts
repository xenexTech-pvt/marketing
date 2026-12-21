import { createRoute, z } from '@hono/zod-openapi';
import {
  ApproveBatch, Asset, AssetCreate, AssetLibrary, AssetLibraryQuery, AssetProofAttach, AssetUpdate, BrandBook, BrandTemplate, ConflictResolve, Draft, DraftCreate, Fact, FactCreate, FactList, FactPatch,
  FactChange, FactCounts, PriceSet, ProductCreate, ProductRow, SegmentList, FactExpire, FactReverify, FactQuery, FactReject, ImportCreate, ImportRun, Palette, PaletteUpdate, Readiness, SectionDef, Subject, SubjectCreate,
  SubjectQuery,
} from '../../contracts/knowledge.ts';
import { withBrand } from '../../db/tenant.ts';
import { NotFoundError } from '../../http/errors.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { createRouter, errorResponse, json } from '../../http/router.ts';
import { cancelImport, confirmImport, getImport, listImports, retryImport, startImport } from '../../workflows/brand-import.ts';
import { attachProof, createAsset, libraryAssets, listAssets, setArchived, updateAsset } from './assets.ts';
import { brandBook } from './book.ts';
import { CATALOGUE } from './catalogue.ts';
import { draftField } from './drafts.ts';
import {
  approveBatch, approveFact, editFact, enterFact, expireFact, factChanges, factCounts, factHistory, reverifyFact, findOrCreateSubject, listFacts, listSubjects, rejectFact,
  resolveConflict,
} from './facts/index.ts';
import { getPalette, setPalette } from './palette/index.ts';
import { createProduct, audienceSegments, productTable, setPrice } from './products.ts';
import { readiness } from './readiness.ts';
import { TEMPLATE } from './template.ts';

const P = '/brands/{brandId}/knowledge';
// The model's draft instruction stays on the server; the web only learns that a field can be drafted.
const SHOWN = CATALOGUE.map((s) => ({ ...s, fields: s.fields.map(({ draft, ...f }) => (draft ? { ...f, draftable: true } : f)) }));
const RunParams = BrandParams.extend({ runId: z.string().openapi({ param: { name: 'runId', in: 'path' } }) });

const body = <T extends z.ZodType>(schema: T, required = true) => ({
  body: { required, content: { 'application/json': { schema } } },
});

export const routes = createRouter()
  // Catalogue
  .openapi(
    createRoute({
      method: 'get', path: `${P}/catalogue`, tags: ['knowledge'], request: { params: BrandParams },
      responses: { 200: json(z.array(SectionDef)), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, async () => SHOWN), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/template`, tags: ['knowledge'], request: { params: BrandParams },
      description: 'The brand template to fill in and upload as a source, served as a download. Built from the catalogue.',
      responses: { 200: json(BrandTemplate, 'prachaar-brand-template.json, as an attachment'), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const body = await withBrand(brandId, async () => TEMPLATE);
      return c.json(body, 200, { 'Content-Disposition': 'attachment; filename="prachaar-brand-template.json"' });
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/drafts`, tags: ['knowledge'], request: { params: BrandParams, ...body(DraftCreate) },
      description: 'A first draft of a field the catalogue marks draftable, from approved facts and the website text. One model call; nothing is saved.',
      responses: { 200: json(Draft), 400: errorResponse, 402: errorResponse, 404: errorResponse, 502: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { section, field } = c.req.valid('json');
      return c.json(await draftField(brandId, section, field), 200);
    },
  )
  // Imports
  .openapi(
    createRoute({
      method: 'get', path: `${P}/imports`, tags: ['imports'], request: { params: BrandParams },
      responses: { 200: json(z.array(ImportRun), 'The 20 newest runs, newest first'), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => listImports(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/imports`, tags: ['imports'], request: { params: BrandParams, ...body(ImportCreate) },
      responses: { 201: json(ImportRun, 'Created: the run fetches, estimates, then waits at awaiting_approval'), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { websiteUrl, sourceIds } = c.req.valid('json');
      const { runId } = await startImport(brandId, { websiteUrl, sourceIds: sourceIds ?? [] });
      return c.json(await withBrand(brandId, (tx) => getImport(tx, brandId, runId)), 201);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/imports/{runId}`, tags: ['imports'], request: { params: RunParams },
      responses: { 200: json(ImportRun), 404: errorResponse },
    }),
    async (c) => {
      const { brandId, runId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => getImport(tx, brandId, runId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/imports/{runId}/confirm`, tags: ['imports'], request: { params: RunParams },
      description: 'Starts the paid extraction. 402 when the estimate exceeds what is left of the monthly cap; 409 unless awaiting approval.',
      responses: { 200: json(ImportRun), 402: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, runId } = c.req.valid('param');
      await confirmImport(brandId, runId);
      return c.json(await withBrand(brandId, (tx) => getImport(tx, brandId, runId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/imports/{runId}/cancel`, tags: ['imports'], request: { params: RunParams },
      responses: { 200: json(ImportRun), 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, runId } = c.req.valid('param');
      await cancelImport(brandId, runId);
      return c.json(await withBrand(brandId, (tx) => getImport(tx, brandId, runId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/imports/{runId}/retry`, tags: ['imports'], request: { params: RunParams },
      description: 'Resumes a failed_retryable run from the step that failed; finished model calls are not repeated.',
      responses: { 200: json(ImportRun), 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, runId } = c.req.valid('param');
      await retryImport(brandId, runId);
      return c.json(await withBrand(brandId, (tx) => getImport(tx, brandId, runId)), 200);
    },
  )
  // Facts
  .openapi(
    createRoute({
      method: 'get', path: `${P}/facts`, tags: ['facts'], request: { params: BrandParams, query: FactQuery },
      description: 'Current versions only, oldest first.',
      responses: { 200: json(FactList), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const query = c.req.valid('query');
      return c.json(await withBrand(brandId, (tx) => listFacts(tx, brandId, { ...query, expiring: query.expiring === 'true' })), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/facts`, tags: ['facts'], request: { params: BrandParams, ...body(FactCreate) },
      description: 'For a single-valued field that already has a current fact, this edits it (a new version); 409 while it is conflicting.',
      responses: { 201: json(Fact, 'Created'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => enterFact(tx, brandId, c.req.valid('json'))), 201);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/facts/approve-batch`, tags: ['facts'], request: { params: BrandParams, ...body(ApproveBatch) },
      responses: { 200: json(z.array(Fact), 'The approved versions, in the order given'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => approveBatch(tx, brandId, c.req.valid('json').ids)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'patch', path: `${P}/facts/{id}`, tags: ['facts'], request: { params: BrandItemParams, ...body(FactPatch) },
      responses: { 200: json(Fact, 'The new, approved version'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => editFact(tx, brandId, id, c.req.valid('json'))), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/facts/{id}/approve`, tags: ['facts'], request: { params: BrandItemParams },
      description: '409 for a conflicting fact (resolve it) or an older version.',
      responses: { 200: json(Fact, 'The new, approved version'), 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => approveFact(tx, brandId, id)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/facts/{id}/reject`, tags: ['facts'], request: { params: BrandItemParams, ...body(FactReject, false) },
      description: '409 for a conflicting fact (resolve it) or an older version.',
      responses: { 200: json(Fact, 'The new, rejected version'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      const reason = (c.req.valid('json') as { reason?: string } | undefined)?.reason;
      return c.json(await withBrand(brandId, (tx) => rejectFact(tx, brandId, id, reason)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/facts/counts`, tags: ['facts'], request: { params: BrandParams },
      responses: { 200: json(FactCounts), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => factCounts(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/facts/changes`, tags: ['facts'], request: { params: BrandParams },
      description: 'The last 100 changes to any fact, newest first, from the audit log.',
      responses: { 200: json(z.array(FactChange)), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => factChanges(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/facts/{id}/expire`, tags: ['facts'], request: { params: BrandItemParams, ...body(FactExpire, false) },
      description: 'Ends an approved fact now. Drafts that cite it lose their approval.',
      responses: { 200: json(Fact, 'The new version, expired'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      const reason = (c.req.valid('json') as { reason?: string } | undefined)?.reason;
      return c.json(await withBrand(brandId, (tx) => expireFact(tx, brandId, id, reason)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/facts/{id}/reverify`, tags: ['facts'], request: { params: BrandItemParams, ...body(FactReverify) },
      description: 'The verifier confirms the source is still true and the fact gets a new end date. Works on an expired fact too.',
      responses: { 200: json(Fact, 'The new version'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      const { verifier, expiresAt } = c.req.valid('json');
      return c.json(await withBrand(brandId, (tx) => reverifyFact(tx, brandId, id, { verifier, expiresAt })), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/facts/{id}/history`, tags: ['facts'], request: { params: BrandItemParams },
      responses: { 200: json(z.array(Fact), 'Every version of the fact, oldest first'), 404: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => factHistory(tx, brandId, id)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/conflicts/resolve`, tags: ['facts'], request: { params: BrandParams, ...body(ConflictResolve) },
      responses: { 200: json(Fact, 'The approved fact'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => resolveConflict(tx, brandId, c.req.valid('json'))), 200);
    },
  )
  // Subjects
  .openapi(
    createRoute({
      method: 'get', path: `${P}/subjects`, tags: ['subjects'], request: { params: BrandParams, query: SubjectQuery },
      responses: { 200: json(z.array(Subject)), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { type } = c.req.valid('query');
      return c.json(await withBrand(brandId, (tx) => listSubjects(tx, brandId, type)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/subjects`, tags: ['subjects'], request: { params: BrandParams, ...body(SubjectCreate) },
      responses: { 201: json(Subject, 'Created, or the existing subject of that type and name'), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { type, name } = c.req.valid('json');
      return c.json(await withBrand(brandId, (tx) => findOrCreateSubject(tx, brandId, type, name)), 201);
    },
  )
  // Products and segments
  .openapi(
    createRoute({
      method: 'get', path: `${P}/products`, tags: ['products'], request: { params: BrandParams },
      description: 'Every product with the one price a draft may quote, or why it has none.',
      responses: { 200: json(z.array(ProductRow)), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => productTable(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/products`, tags: ['products'], request: { params: BrandParams, ...body(ProductCreate) },
      responses: { 201: json(ProductRow, 'Created, or the existing product of that name'), 400: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => createProduct(tx, brandId, c.req.valid('json'))), 201);
    },
  )
  .openapi(
    createRoute({
      method: 'put', path: `${P}/products/{id}/price`, tags: ['products'], request: { params: BrandItemParams, ...body(PriceSet) },
      description: 'Approver or Owner. The price is an approved fact, so drafts may quote it until `expiresAt`; 409 while the price conflicts.',
      responses: { 200: json(ProductRow), 400: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, async (tx) => {
        if (!(await listSubjects(tx, brandId, 'product')).some((s) => s.id === id)) throw new NotFoundError('product', id);
        return setPrice(tx, brandId, id, c.req.valid('json'));
      }), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/segments`, tags: ['segments'], request: { params: BrandParams },
      responses: { 200: json(SegmentList), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => audienceSegments(tx, brandId)), 200);
    },
  )
  // Assets
  .openapi(
    createRoute({
      method: 'get', path: `${P}/assets`, tags: ['assets'], request: { params: BrandParams },
      responses: { 200: json(z.array(Asset)), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => listAssets(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/assets`, tags: ['assets'], request: { params: BrandParams, ...body(AssetCreate) },
      responses: { 201: json(Asset, 'Created'), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => createAsset(tx, brandId, c.req.valid('json'))), 201);
    },
  )
  .openapi(
    createRoute({
      method: 'patch', path: `${P}/assets/{id}`, tags: ['assets'], request: { params: BrandItemParams, ...body(AssetUpdate) },
      responses: { 200: json(Asset), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => updateAsset(tx, brandId, id, c.req.valid('json'))), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/library`, tags: ['assets'], request: { params: BrandParams, query: AssetLibraryQuery },
      responses: { 200: json(AssetLibrary), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const q = c.req.valid('query');
      return c.json(await withBrand(brandId, (tx) => libraryAssets(tx, brandId, q)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/assets/{id}/proof`, tags: ['assets'], request: { params: BrandItemParams, ...body(AssetProofAttach) },
      responses: { 200: json(Asset), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => attachProof(tx, brandId, id, c.req.valid('json').sourceId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/assets/{id}/archive`, tags: ['assets'], request: { params: BrandItemParams },
      responses: { 200: json(Asset), 404: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => setArchived(tx, brandId, id, true)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post', path: `${P}/assets/{id}/restore`, tags: ['assets'], request: { params: BrandItemParams },
      responses: { 200: json(Asset), 404: errorResponse },
    }),
    async (c) => {
      const { brandId, id } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => setArchived(tx, brandId, id, false)), 200);
    },
  )
  // Palette
  .openapi(
    createRoute({
      method: 'get', path: `${P}/palette`, tags: ['palette'], request: { params: BrandParams },
      responses: { 200: json(Palette), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => getPalette(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'put', path: `${P}/palette`, tags: ['palette'], request: { params: BrandParams, ...body(PaletteUpdate) },
      responses: { 200: json(Palette), 400: errorResponse, 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => setPalette(tx, brandId, c.req.valid('json').colours)), 200);
    },
  )
  // Readiness and brand book
  .openapi(
    createRoute({
      method: 'get', path: `${P}/readiness`, tags: ['readiness'], request: { params: BrandParams },
      responses: { 200: json(Readiness), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => readiness(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get', path: `${P}/book`, tags: ['readiness'], request: { params: BrandParams },
      responses: { 200: json(BrandBook), 404: errorResponse },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => brandBook(tx, brandId)), 200);
    },
  );
