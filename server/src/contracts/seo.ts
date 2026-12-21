// Request and response schemas of /api/brands/{brandId}/seo/…
import { z } from '@hono/zod-openapi';
import { runStates } from '../db/schema/core.ts';
import { seoAnswerAccuracy, seoDiscoverable, seoIntents, seoSeverities, seoTopicStatuses } from '../db/schema/seo.ts';
import { namedMoney, orNull } from './common.ts';

const iso = z.string().openapi({ example: '2026-12-14T04:15:00.000Z', description: 'ISO 8601 timestamp, UTC' });
const Money = namedMoney('SeoMoney');

export const Issue = z
  .object({
    key: z.string(), url: z.string().openapi({ description: 'Path on the brand site' }), kind: z.string(), severity: z.enum(seoSeverities),
    issue: z.string(), evidence: z.string().openapi({ description: 'What was measured or read, e.g. "1840 ms" or the title text. Show as text.' }), fix: z.string(), owner: z.enum(['Content', 'Website']),
  })
  .openapi('SeoIssue');

export const Page = z
  .object({
    url: z.string(), finalUrl: z.string(), status: z.number(), ms: z.number().openapi({ description: 'Milliseconds the server took to answer' }), bytes: z.number(),
    blocked: orNull(z.string()).openapi({ description: 'Why the page could not be read (robots.txt, a timeout, not HTML), else null' }),
    title: orNull(z.string()), description: orNull(z.string()), h1: z.array(z.string()), headings: z.number(),
    images: z.number(), imagesWithoutAlt: z.number(), imagesWithoutSize: z.number(), blockingScripts: z.number(),
    canonical: orNull(z.string()), viewport: z.boolean(), structuredData: z.array(z.string()),
  })
  .openapi('SeoPage');

export const AuditCounts = z
  .object({ pages: z.number(), blocked: z.number(), links: z.number(), brokenLinks: z.number(), issues: z.number(), high: z.number(), medium: z.number(), low: z.number() })
  .partial()
  .openapi('SeoAuditCounts');

export const Audit = z
  .object({
    id: z.string(), siteUrl: z.string(), pageCap: z.number(), state: z.enum(runStates), error: orNull(z.string()),
    startedAt: orNull(iso), finishedAt: orNull(iso), createdAt: iso,
    estimate: orNull(Money).openapi({ description: 'An audit makes no model call: its estimate is nil. The page cap bounds it.' }), actual: orNull(Money),
    counts: AuditCounts, issues: z.array(Issue), pages: z.array(Page),
    brokenLinks: z.array(z.object({ from: z.string(), to: z.string(), status: z.number() })),
  })
  .openapi('SeoAudit');

export const Score = z
  .object({
    relevance: z.number(), intent: z.number(), feasibility: z.number(), conversion: z.number(), evidence: z.number(), effort: z.enum(['S', 'M', 'L']),
    score: z.number(),
  })
  .openapi('SeoScore', { description: 'Ratings 1 to 5, stored with the topic; `score` is the formula in the overview applied to them.' });

export const Topic = z
  .object({
    id: z.string(), topic: z.string(), intent: z.enum(seoIntents), rationale: z.string(), factIds: z.array(z.string()), opportunity: orNull(z.string()),
    searchVolume: orNull(z.number()).openapi({ description: 'Monthly searches from a configured source. null is unknown, never an estimate.' }),
    score: Score, status: z.enum(seoTopicStatuses), createdAt: iso,
    brief: orNull(z.object({ id: z.string(), title: z.string(), audience: z.string(), sections: z.array(z.object({ heading: z.string(), points: z.array(z.string()) })), draftId: orNull(z.string()) })),
  })
  .openapi('SeoTopic');

export const Brief = z
  .object({
    id: z.string(), topicId: z.string(), title: z.string(), audience: z.string(), sections: z.array(z.object({ heading: z.string(), points: z.array(z.string()) })),
    factIds: z.array(z.string()), draftId: orNull(z.string()), createdAt: iso,
  })
  .openapi('SeoBrief');

export const GeoItem = z
  .object({ factId: z.string(), label: z.string(), found: z.enum(seoDiscoverable), url: orNull(z.string()), quote: orNull(z.string()).openapi({ description: 'Words found on the page; verified against its text' }) })
  .openapi('SeoGeoItem');

export const GeoCheck = z
  .object({ id: z.string(), createdAt: iso, pages: z.array(z.string()), items: z.array(GeoItem), cost: Money })
  .openapi('SeoGeoCheck');

export const Answer = z
  .object({
    id: z.string(), engine: z.string(), prompt: z.string(), answer: z.string().openapi({ description: 'Text pasted from an AI engine. Show as text, never as markup or a link.' }),
    mentioned: z.boolean(), citedUrls: z.array(z.string()), accurate: z.enum(seoAnswerAccuracy), note: orNull(z.string()),
    answeredOn: z.string().openapi({ example: '2026-12-14' }), author: orNull(z.string()), createdAt: iso,
  })
  .openapi('SeoAnswer');

export const AnswerCreate = z
  .object({
    engine: z.string().min(1).max(60), prompt: z.string().min(1).max(500), answer: z.string().min(1).max(8000),
    mentioned: z.boolean(), citedUrls: z.array(z.string().max(500)).max(20).default([]), accurate: z.enum(seoAnswerAccuracy).default('unknown'),
    note: z.string().max(500).optional(), answeredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .openapi('SeoAnswerCreate');

export const Shares = z
  .object({ answers: z.number(), mentioned: z.number(), cited: z.number(), judged: z.number().openapi({ description: 'Answers that mention the brand and were judged' }), accurate: z.number() })
  .openapi('SeoShares', { description: 'Counts, not percentages: mention share = mentioned of answers, citation share = cited of answers, accuracy = accurate of judged. Reported apart; no claim of cause.' });

export const Overview = z
  .object({
    site: orNull(z.string()), staleAfterDays: z.number(),
    lastCompletedAt: orNull(iso), stale: z.boolean(),
    audit: orNull(Audit),
    scoreFormula: z.string(),
    volumeSource: orNull(z.string()).openapi({ description: 'The configured search-volume source. null: none, so every volume is unknown.' }),
    prices: z.object({ topics: Money, geo: Money, brief: Money }).openapi({ description: 'The most each priced action can cost, checked against the monthly cap' }),
    topics: z.array(Topic),
    geo: z.object({ check: orNull(GeoCheck), answers: z.array(Answer), shares: Shares }),
  })
  .openapi('SeoOverview');

export const TopicSet = z.object({ status: z.enum(['proposed', 'planned', 'dismissed']) }).openapi('SeoTopicSet');
export const StudioHandoff = z.object({ brief: Brief, draftId: z.string() }).openapi('SeoStudioHandoff');
