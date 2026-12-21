import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies, runColumns } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const seoSeverities = ['high', 'medium', 'low'] as const;
export const seoIntents = ['informational', 'commercial', 'transactional', 'navigational'] as const;
export const seoTopicStatuses = ['proposed', 'planned', 'dismissed'] as const;
export const seoAnswerAccuracy = ['yes', 'no', 'unknown'] as const;
export const seoDiscoverable = ['yes', 'partly', 'no'] as const;

/** What one audited page showed. Everything is measured from its fetched HTML; nothing is guessed. */
export type SeoPage = {
  url: string; finalUrl: string; status: number; ms: number; bytes: number;
  /** Why the page could not be read (robots.txt, a timeout…), else null. */
  blocked: string | null;
  title: string | null; description: string | null; h1: string[]; headings: number;
  images: number; imagesWithoutAlt: number; imagesWithoutSize: number; blockingScripts: number;
  canonical: string | null; viewport: boolean; structuredData: string[]; links: string[];
};
export type SeoIssue = {
  /** Stable for a page and a kind, so two audits can be compared. */
  key: string; url: string; kind: string; severity: (typeof seoSeverities)[number]; issue: string; evidence: string; fix: string; owner: 'Content' | 'Website';
};
export type SeoLink = { from: string; to: string; status: number };
export type SeoAuditCounts = { pages: number; blocked: number; links: number; brokenLinks: number; issues: number; high: number; medium: number; low: number };

// A crawl of the brand's own site: a capped number of pages, free (no model call), one at a time per brand.
export const seoAudits = pgTable(
  'seo_audits',
  {
    id: id(),
    ...brandColumns,
    siteUrl: text('site_url').notNull(),
    pageCap: integer('page_cap').notNull(),
    pages: jsonb('pages').$type<SeoPage[]>().notNull().default([]),
    links: jsonb('links').$type<SeoLink[]>().notNull().default([]),
    issues: jsonb('issues').$type<SeoIssue[]>().notNull().default([]),
    counts: jsonb('counts').$type<Partial<SeoAuditCounts>>().notNull().default({}),
    workflowId: text('workflow_id'),
    ...runColumns,
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('seo_audits_one_active').on(t.brandId).where(sql`state in ('running', 'awaiting_approval')`),
    index('seo_audits_brand').on(t.brandId, t.createdAt),
    ...brandPolicies('seo_audits'),
  ],
);

/** The ratings a topic's score is made of, stored with it so the score can be read back. */
export type SeoScore = { relevance: number; intent: number; feasibility: number; conversion: number; evidence: number; effort: 'S' | 'M' | 'L'; score: number };

export const seoTopics = pgTable(
  'seo_topics',
  {
    id: id(),
    ...brandColumns,
    topic: text('topic').notNull(),
    /** The topic folded for comparison: one row per topic. */
    topicKey: text('topic_key').notNull(),
    intent: text('intent', { enum: seoIntents }).notNull(),
    rationale: text('rationale').notNull(),
    factIds: text('fact_ids').array().notNull().default(sql`'{}'::text[]`),
    /** The accepted research opportunity it came from, by title. */
    opportunity: text('opportunity'),
    /** Monthly searches, only from a configured source. null: unknown. */
    searchVolume: integer('search_volume'),
    score: jsonb('score').$type<SeoScore>().notNull(),
    status: text('status', { enum: seoTopicStatuses }).notNull().default('proposed'),
    runId: text('run_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('seo_topics_key').on(t.brandId, t.topicKey), ...brandPolicies('seo_topics')],
);

export type GeoItem = { factId: string; label: string; found: (typeof seoDiscoverable)[number]; url: string | null; quote: string | null };

// Whether the approved facts can be found on the brand's own site. A quote is kept only if it is in the page text.
export const seoGeoChecks = pgTable(
  'seo_geo_checks',
  {
    id: id(),
    ...brandColumns,
    pages: text('pages').array().notNull(),
    items: jsonb('items').$type<GeoItem[]>().notNull(),
    cost: jsonb('cost').$type<{ usd: string; npr: string }>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('seo_geo_checks_brand').on(t.brandId, t.createdAt), ...brandPolicies('seo_geo_checks')],
);

// An answer an AI answer engine gave, pasted in by the owner with where and when. Untrusted text: shown as text only.
export const seoAnswers = pgTable(
  'seo_answers',
  {
    id: id(),
    ...brandColumns,
    engine: text('engine').notNull(),
    prompt: text('prompt').notNull(),
    answer: text('answer').notNull(),
    mentioned: boolean('mentioned').notNull(),
    citedUrls: text('cited_urls').array().notNull().default(sql`'{}'::text[]`),
    accurate: text('accurate', { enum: seoAnswerAccuracy }).notNull().default('unknown'),
    note: text('note'),
    answeredOn: date('answered_on').notNull(),
    author: text('author'),
    createdAt: createdAt(),
  },
  (t) => [index('seo_answers_brand').on(t.brandId, t.answeredOn), ...brandPolicies('seo_answers')],
);

export type BriefSection = { heading: string; points: string[] };

export const seoBriefs = pgTable(
  'seo_briefs',
  {
    id: id(),
    ...brandColumns,
    topicId: uuid('topic_id').notNull(),
    title: text('title').notNull(),
    audience: text('audience').notNull(),
    sections: jsonb('sections').$type<BriefSection[]>().notNull(),
    factIds: text('fact_ids').array().notNull().default(sql`'{}'::text[]`),
    /** The Studio draft this brief was sent to, once it was. */
    draftId: uuid('draft_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('seo_briefs_topic').on(t.brandId, t.topicId), ...brandPolicies('seo_briefs')],
);
