import { createRoute, z } from '@hono/zod-openapi';
import * as C from '../../contracts/results.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandItemParams, BrandParams } from '../../http/brand.ts';
import { errorResponse as E, createRouter, json } from '../../http/router.ts';
import { ingestBrand } from './ingest.ts';
import { decideLearning, learn, listLearnings, type Learning } from './learn.ts';
import { recordManual } from './manual.ts';
import { overview } from './overview.ts';
import { deleteOutcome, funnel, recordOutcome } from './outcomes.ts';
import { concludeExperiment, createExperiment, listExperiments, startExperiment, variantChoices } from './experiments.ts';
import { competitorsTab, costTab } from './tabs.ts';

const tags = ['results'];
const P = '/brands/{brandId}/results';
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { 'application/json': { schema } } } });

const toLearning = (l: Learning): z.infer<typeof C.Learning> => ({
  id: l.id, batchId: l.batchId, statement: l.statement, action: l.action, evidence: l.evidence, status: l.status,
  decidedAt: l.decidedAt?.toISOString() ?? null, createdAt: l.createdAt.toISOString(),
});

const IdParams = BrandItemParams;
const toOutcome = (o: Awaited<ReturnType<typeof funnel>>['entries'][number]): z.infer<typeof C.Outcome> => ({
  id: o.id, kind: o.kind, value: o.value, day: o.day, campaignId: o.campaignId, campaignName: o.campaignName, note: o.note, enteredBy: o.enteredBy, createdAt: o.createdAt.toISOString(),
});

export const routes = createRouter()
  .openapi(createRoute({ method: 'get', path: P, tags, request: { params: BrandParams, query: C.OverviewQuery }, responses: { 200: json(C.Overview), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const { days } = c.req.valid('query');
    return c.json(await withBrand(brandId, (tx) => overview(tx, brandId, days)), 200);
  })
  .openapi(createRoute({ method: 'put', path: `${P}/jobs/{id}/metrics`, tags, request: { params: C.JobParams, ...body(C.ManualMetrics) }, responses: { 200: json(C.Metrics), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    const row = await withBrand(brandId, (tx) => recordManual(tx, brandId, id, c.req.valid('json')));
    return c.json({ reach: row.reach, impressions: row.impressions, engagement: row.engagement, clicks: row.clicks, saves: row.saves, shares: row.shares, comments: row.comments }, 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/sync`, tags, request: { params: BrandParams }, responses: { 200: json(C.SyncResult), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    await withBrand(brandId, async () => undefined); // 404 for a brand outside the tenant before anything is fetched
    return c.json(await ingestBrand(brandId), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/learnings`, tags, request: { params: BrandParams, query: C.LearningsQuery }, responses: { 200: json(z.array(C.Learning), 'Newest first'), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json((await withBrand(brandId, (tx) => listLearnings(tx, brandId, c.req.valid('query').status))).map(toLearning), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/learn`, tags, request: { params: BrandParams }, responses: { 200: json(C.LearnResult), 400: E, 402: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    await withBrand(brandId, async () => undefined);
    const r = await learn(brandId);
    return c.json({ created: r.created.map(toLearning), dropped: r.dropped }, 200);
  })
  .openapi(createRoute({ method: 'patch', path: `${P}/learnings/{id}`, tags, request: { params: BrandItemParams, ...body(C.LearningDecision) }, responses: { 200: json(C.Learning), 400: E, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(toLearning(await withBrand(brandId, (tx) => decideLearning(tx, brandId, id, c.req.valid('json').status))), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/funnel`, tags, request: { params: BrandParams, query: C.OverviewQuery }, responses: { 200: json(C.Funnel), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const f = await withBrand(brandId, (tx) => funnel(tx, brandId, c.req.valid('query').days));
    return c.json({ days: f.days, steps: f.steps, entries: f.entries.map(toOutcome) }, 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/outcomes`, tags, request: { params: BrandParams, ...body(C.OutcomeCreate) }, responses: { 201: json(C.Outcome, 'Created'), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    const o = await withBrand(brandId, (tx) => recordOutcome(tx, brandId, c.req.valid('json')));
    return c.json(toOutcome({ ...o, campaignName: null }), 201);
  })
  .openapi(createRoute({ method: 'delete', path: `${P}/outcomes/{id}`, tags, request: { params: IdParams }, responses: { 204: { description: 'Deleted' }, 404: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    await withBrand(brandId, (tx) => deleteOutcome(tx, brandId, id));
    return c.body(null, 204);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/experiments`, tags, request: { params: BrandParams }, responses: { 200: json(z.array(C.Experiment), 'Newest first'), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => listExperiments(tx, brandId)), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/experiments/variants`, tags, request: { params: BrandParams }, responses: { 200: json(z.array(C.VariantChoice), 'Drafts, newest first'), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => variantChoices(tx, brandId)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/experiments`, tags, request: { params: BrandParams, ...body(C.ExperimentCreate) }, responses: { 201: json(C.Experiment, 'Created'), 400: E, 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => createExperiment(tx, brandId, c.req.valid('json'))), 201);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/experiments/{id}/start`, tags, request: { params: IdParams }, responses: { 200: json(C.Experiment), 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => startExperiment(tx, brandId, id)), 200);
  })
  .openapi(createRoute({ method: 'post', path: `${P}/experiments/{id}/conclude`, tags, request: { params: IdParams, ...body(C.ExperimentConclude) }, responses: { 200: json(C.Experiment), 400: E, 404: E, 409: E } }), async (c) => {
    const { brandId, id } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => concludeExperiment(tx, brandId, id, c.req.valid('json').conclusion)), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/competitors`, tags, request: { params: BrandParams, query: C.OverviewQuery }, responses: { 200: json(C.CompetitorsTab), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => competitorsTab(tx, brandId, c.req.valid('query').days)), 200);
  })
  .openapi(createRoute({ method: 'get', path: `${P}/cost`, tags, request: { params: BrandParams, query: C.OverviewQuery }, responses: { 200: json(C.CostTab), 404: E } }), async (c) => {
    const { brandId } = c.req.valid('param');
    return c.json(await withBrand(brandId, (tx) => costTab(tx, brandId, c.req.valid('query').days)), 200);
  });
