import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/seo.ts';
import type { Tx } from '../../db/tenant.ts';
import { getBrand } from '../brands/index.ts';
import { type Audit, latestAudit, listAudits } from './audit.ts';
import { briefPrice, listBriefs, type Brief } from './briefs.ts';
import { answerShares, geoPrice, latestGeoCheck, listAnswers, type Answer, type GeoCheck } from './geo.ts';
import { listTopics, topicsPrice, type Topic } from './topics.ts';
import { SCORE_FORMULA } from './score.ts';

export const STALE_AFTER_DAYS = 14;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toAudit = (a: Audit): z.infer<typeof C.Audit> => ({
  id: a.id, siteUrl: a.siteUrl, pageCap: a.pageCap, state: a.state, error: a.error, startedAt: iso(a.startedAt), finishedAt: iso(a.finishedAt), createdAt: a.createdAt.toISOString(),
  estimate: a.estimate, actual: a.actual, counts: a.counts, issues: a.issues,
  pages: a.pages.map(({ links: _links, ...p }) => p),
  brokenLinks: a.links.filter((l) => l.status === 0 || l.status >= 400),
});
export const toAnswer = (a: Answer): z.infer<typeof C.Answer> => ({
  id: a.id, engine: a.engine, prompt: a.prompt, answer: a.answer, mentioned: a.mentioned, citedUrls: a.citedUrls, accurate: a.accurate, note: a.note,
  answeredOn: a.answeredOn, author: a.author, createdAt: a.createdAt.toISOString(),
});
const toGeo = (g: GeoCheck): z.infer<typeof C.GeoCheck> => ({ id: g.id, createdAt: g.createdAt.toISOString(), pages: g.pages, items: g.items, cost: g.cost });

export function toTopic(t: Topic, brief: Brief | null): z.infer<typeof C.Topic> {
  return {
    id: t.id, topic: t.topic, intent: t.intent, rationale: t.rationale, factIds: t.factIds, opportunity: t.opportunity, searchVolume: t.searchVolume, score: t.score,
    status: t.status, createdAt: t.createdAt.toISOString(),
    brief: brief && { id: brief.id, title: brief.title, audience: brief.audience, sections: brief.sections, draftId: brief.draftId },
  };
}

export async function overview(tx: Tx, brandId: string): Promise<z.infer<typeof C.Overview>> {
  const site = (await getBrand(tx, brandId)).website;
  const last = await latestAudit(tx, brandId);
  const done = (await listAudits(tx, brandId, 10)).find((a) => a.state === 'completed');
  const topics = await listTopics(tx, brandId);
  const briefs = await listBriefs(tx, brandId, topics.map((t) => t.id));
  const answers = await listAnswers(tx, brandId);
  const lastCompletedAt = done?.finishedAt ?? null;
  const geo = await latestGeoCheck(tx, brandId);
  return {
    site, staleAfterDays: STALE_AFTER_DAYS, lastCompletedAt: iso(lastCompletedAt),
    stale: !!lastCompletedAt && Date.now() - lastCompletedAt.getTime() > STALE_AFTER_DAYS * 86_400_000,
    audit: last ? toAudit(last) : null,
    scoreFormula: SCORE_FORMULA, volumeSource: null,
    prices: { topics: topicsPrice(), geo: geoPrice(), brief: briefPrice() },
    topics: topics.map((t) => {
      const b = briefs.find((x) => x.topicId === t.id);
      return toTopic(t, b ?? null);
    }),
    geo: { check: geo ? toGeo(geo) : null, answers: answers.map(toAnswer), shares: answerShares(answers, site) },
  };
}
