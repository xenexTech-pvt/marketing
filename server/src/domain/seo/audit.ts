// The site audit: a crawl of the brand's own website, capped at PAGE_CAP pages and LINK_CAP checked links per run. It makes no model
// call, so its estimate is nil; the cap is what bounds it. One audit runs per brand at a time. The run ID is the DBOS workflow ID.
import { DBOS } from '@dbos-inc/dbos-sdk';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Money } from '../../contracts/common.ts';
import { isUniqueViolation } from '../../db/client.ts';
import { seoAudits, type SeoAuditCounts, type SeoLink, type SeoPage } from '../../db/schema/seo.ts';
import { isUuid, withBrand, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { cancelRun, QUEUE, retryRun, type RunTable } from '../../workflows/index.ts';
import { seoAuditWorkflow } from '../../workflows/seo-audit.ts';
import { audit } from '../audit/index.ts';
import { getBrand } from '../brands/index.ts';
import { fetchText, pickPages, probePage } from '../sources/index.ts';
import { currentActor } from '../../auth/context.ts';
import { findIssues, readPage } from './analyse.ts';

export const PAGE_CAP = 25;
export const LINK_CAP = 30;
const ACTIVE_MESSAGE = 'An audit is already in progress for this brand';
const FREE: Money = { usd: '0.0000', npr: '0.00' };

export type Audit = typeof seoAudits.$inferSelect;

export async function createAudit(brandId: string): Promise<string> {
  const runId = await withBrand(brandId, async (tx) => {
    const site = (await getBrand(tx, brandId)).website;
    if (!site) throw new ValidationError("Add the brand's website under Brand before auditing it");
    const [row] = await tx
      .insert(seoAudits).values({ brandId, siteUrl: site, pageCap: PAGE_CAP, estimate: FREE, startedAt: new Date() })
      .returning({ id: seoAudits.id })
      .catch((e: unknown) => {
        if (isUniqueViolation(e)) throw new ConflictError(ACTIVE_MESSAGE);
        throw e;
      });
    await tx.update(seoAudits).set({ workflowId: row!.id }).where(eq(seoAudits.id, row!.id));
    await audit(tx, { brandId, actor: currentActor(), action: 'seo.audit.start', objectType: 'seo_audit', objectId: row!.id, result: 'ok' });
    return row!.id;
  });
  await DBOS.startWorkflow(seoAuditWorkflow, { queueName: QUEUE, workflowID: runId })(brandId, runId);
  return runId;
}

export async function getAudit(tx: Tx, brandId: string, runId: string): Promise<Audit> {
  const [row] = isUuid(runId) ? await tx.select().from(seoAudits).where(and(eq(seoAudits.id, runId), eq(seoAudits.brandId, brandId))) : [];
  if (!row) throw new NotFoundError('seo_audit', runId);
  return row;
}

export async function listAudits(tx: Tx, brandId: string, limit = 10): Promise<Audit[]> {
  return tx.select().from(seoAudits).where(eq(seoAudits.brandId, brandId)).orderBy(desc(seoAudits.createdAt)).limit(limit);
}

export async function latestAudit(tx: Tx, brandId: string): Promise<Audit | null> {
  return (await listAudits(tx, brandId, 1))[0] ?? null;
}

/** The site and cap of a run, read by its workflow. */
export async function loadAudit(brandId: string, runId: string): Promise<{ siteUrl: string; pageCap: number }> {
  const a = await withBrand(brandId, (tx) => getAudit(tx, brandId, runId));
  return { siteUrl: a.siteUrl, pageCap: a.pageCap };
}

/** The homepage first, then same-site pages from the sitemap and the homepage's links; up to the cap. Fails if the homepage cannot be read. */
export const pickAuditPages = (siteUrl: string, cap: number) => pickPages(siteUrl, cap);

/** One page, fetched and read. A page robots.txt or a failure kept us from reading is recorded with the reason, not dropped. */
export async function auditPage(url: string): Promise<SeoPage> {
  const p = await probePage(url);
  const blank = { title: null, description: null, h1: [], headings: 0, images: 0, imagesWithoutAlt: 0, imagesWithoutSize: 0, blockingScripts: 0, canonical: null, viewport: false, structuredData: [], links: [] };
  const base = { url, finalUrl: p.finalUrl, status: p.status, ms: p.ms, bytes: p.bytes };
  if (p.failure) return { ...base, blocked: p.failure, ...blank };
  if (p.status >= 200 && p.status < 300 && p.html === null) return { ...base, blocked: `Not an HTML page (${p.type || 'no type'})`, ...blank };
  return { ...base, blocked: null, ...(p.html === null ? blank : readPage(p.html, p.finalUrl)) };
}

/** Same-site links the crawled pages point to that were not themselves crawled, checked once each, at most LINK_CAP. */
export async function checkLinks(pages: SeoPage[]): Promise<SeoLink[]> {
  const crawled = new Set(pages.flatMap((p) => [p.url, p.finalUrl]));
  const from = new Map<string, string>();
  for (const p of pages) for (const l of p.links) if (!crawled.has(l) && !from.has(l)) from.set(l, p.finalUrl);
  const out: SeoLink[] = [];
  for (const [to, source] of [...from].slice(0, LINK_CAP)) out.push({ from: source, to, status: (await probePage(to)).status });
  return out;
}

export async function sitemapAnswers(siteUrl: string): Promise<boolean> {
  return fetchText(new URL('/sitemap.xml', siteUrl).href).then(() => true, () => false);
}

/** Ends the run with the issues its pages and links add up to. Only a run that is still running. */
export async function finishAudit(brandId: string, runId: string, pages: SeoPage[], links: SeoLink[], sitemap: boolean): Promise<void> {
  const issues = findIssues(pages, links, sitemap);
  const counts: SeoAuditCounts = {
    pages: pages.length, blocked: pages.filter((p) => p.blocked).length, links: links.length, brokenLinks: links.filter((l) => l.status === 0 || l.status >= 400).length,
    issues: issues.length, high: issues.filter((i) => i.severity === 'high').length, medium: issues.filter((i) => i.severity === 'medium').length, low: issues.filter((i) => i.severity === 'low').length,
  };
  await withBrand(brandId, async (tx) => {
    const [row] = await tx
      .update(seoAudits).set({ state: 'completed', pages, links, issues, counts, finishedAt: new Date(), actual: FREE })
      .where(and(eq(seoAudits.id, runId), eq(seoAudits.state, 'running')))
      .returning({ id: seoAudits.id });
    if (row) await audit(tx, { brandId, actor: 'system', action: 'seo.audit.completed', objectType: 'seo_audit', objectId: runId, result: 'ok', reason: `${pages.length} pages, ${issues.length} issues` });
  });
}

export async function failAudit(brandId: string, runId: string, to: 'failed_retryable' | 'failed_final', error: string): Promise<void> {
  await withBrand(brandId, async (tx) => {
    const [row] = await tx
      .update(seoAudits).set({ state: to, error, finishedAt: new Date(), actual: FREE })
      .where(and(eq(seoAudits.id, runId), inArray(seoAudits.state, ['running', 'awaiting_approval'])))
      .returning({ id: seoAudits.id });
    if (row) await audit(tx, { brandId, actor: 'system', action: `seo.audit.${to}`, objectType: 'seo_audit', objectId: runId, result: 'failed', reason: error });
  });
}

const RUNS: RunTable = { table: seoAudits, get: getAudit, action: 'seo.audit', objectType: 'seo_audit' };
export const cancelAudit = (brandId: string, runId: string) => cancelRun(RUNS, brandId, runId);
export const retryAudit = (brandId: string, runId: string) => retryRun(RUNS, brandId, runId, ACTIVE_MESSAGE);
