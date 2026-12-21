// The site audit run: pick the pages, read each one (a step per page, so a retry repeats none already read), check the links they
// point to, then add up the issues. No model is called and nothing is paid. The run ID is the DBOS workflow ID.
import { DBOS } from '@dbos-inc/dbos-sdk';
import type { SeoPage } from '../db/schema/seo.ts';
import { auditPage, checkLinks, failAudit, finishAudit, loadAudit, pickAuditPages, sitemapAnswers } from '../domain/seo/audit.ts';
import { fetchFailure } from '../domain/sources/index.ts';
import { HttpError } from '../http/errors.ts';

export const seoAuditWorkflow = DBOS.registerWorkflow(
  async (brandId: string, runId: string): Promise<void> => {
    try {
      const { siteUrl, pageCap } = await DBOS.runStep(() => loadAudit(brandId, runId), { name: 'load' });
      const urls = await DBOS.runStep(() => pickAuditPages(siteUrl, pageCap), { name: 'pick' });
      const pages: SeoPage[] = [];
      for (const [i, url] of urls.entries()) pages.push(await DBOS.runStep(() => auditPage(url), { name: `page:${i}` }));
      const links = await DBOS.runStep(() => checkLinks(pages), { name: 'links' });
      const sitemap = await DBOS.runStep(() => sitemapAnswers(siteUrl), { name: 'sitemap' });
      await DBOS.runStep(() => finishAudit(brandId, runId, pages, links, sitemap), { name: 'finish' });
    } catch (e) {
      // The homepage being refused or missing is something the owner fixes, not something a retry changes.
      const final = e instanceof HttpError && e.status === 400;
      await DBOS.runStep(() => failAudit(brandId, runId, final ? 'failed_final' : 'failed_retryable', `Could not read the site: ${fetchFailure(e)}`), { name: 'fail' }).catch(() => {});
      throw e;
    }
  },
  { name: 'seoAudit' },
);
