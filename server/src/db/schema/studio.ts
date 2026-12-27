import type { PostOptions } from '../../platforms/options.ts';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { brandColumns, brandPolicies, runColumns } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** own: the owner's own media (photos or one video made outside Prachaar) posted as uploaded; no plan item, no model. */
export const draftKinds = ['post', 'static', 'carousel', 'video', 'own'] as const;
export const ratios = ['1:1', '4:5', '9:16', '16:9'] as const;
export const templates = ['headline', 'offer', 'quote'] as const;
export type DraftKind = (typeof draftKinds)[number];
export type Ratio = (typeof ratios)[number];
export type TemplateName = (typeof templates)[number];

export type StoredSentence = { text: string; claim: boolean; factIds: string[] };
export type StoredCopy = { language: string; sentences: StoredSentence[]; hashtags: string[]; cta: string };
// claim and factIds work as on a sentence; a slide or scene stored before they were recorded has neither.
// picture is the brief an image model is given for the slide's picture; it is never published.
export type StoredSlide = { headline: string; subline?: string; badge?: string; photoAssetId?: string; /** What a screen reader says for the photograph. */ alt?: string; picture?: string; claim?: boolean; factIds?: string[] };
export type StoredScene = { onScreenText: string; voiceover: string; shot: string; seconds: number; claim?: boolean; factIds?: string[] };
/** One medium of an own post: a library asset (photo or video) and, for a photo, its alt text. */
export type StoredMedia = { assetId: string; alt?: string };
/** A copy written for one channel: it replaces the master copy of its language when the draft goes to that channel. */
export type StoredVariant = StoredCopy & { channel: string };
export type DraftContent = {
  copies: StoredCopy[]; slides: StoredSlide[]; scenes: StoredScene[]; template: TemplateName; ratios: Ratio[];
  /** The plan item's channel when the draft was made, used if the item is later deleted. */
  channel: string;
  /** An own post: the media in posting order, as uploaded. */
  media?: StoredMedia[];
  /** An own post: the platforms the owner picked; `channel` is the first. */
  channels?: string[];
  /** Per-channel variants of the master copies, at most one per channel and language. */
  variants?: StoredVariant[];
  /** An own post: what the person chose for one platform (a YouTube title, TikTok's labels). */
  options?: PostOptions;
};
/** `where` is the slide or scene a left-out card was ("slide 2"); a caption sentence has none. */
export type LeftOut = { language: string; text: string; reason: string; where?: string };
/** One rendered file. `index` is the slide or scene number; a video is index 0 with type 'video'. `logoAssetId` is the logo drawn into it. */
export type RenderRecord = { ratio: Ratio; key: string; sha256: string; width: number; height: number; overflow: boolean; index: number; type: 'image' | 'video'; logoAssetId?: string; /** A video's length; set on the media of an own post. */ seconds?: number };
export type ShotSpec = Record<'subject'|'setting'|'composition'|'light'|'mood'|'palette'|'camera'|'avoid',string>;
export type StudioCounts = {
  shot?:ShotSpec;
  version?:number;
  suggestions?:{assetId:string;reason:string}[];
  drafted?: number;
  failed?: number;
  rendered?: number;
  failures?: { planItemId: string; message: string }[];
  missingLanguages?: { planItemId: string; languages: string[] }[];
  /** A picture run: the slide it is for, how many pictures it asked for, and how many have arrived. */
  slide?: number;
  asked?: number;
  pictures?: number;
};

export const studioDrafts = pgTable(
  'studio_drafts',
  {
    id: id(),
    ...brandColumns,
    /** Null for an own post, which has no plan item. */
    planItemId: uuid('plan_item_id'),
    kind: text('kind', { enum: draftKinds }).notNull(),
    status: text('status', { enum: ['draft', 'ready'] }).notNull().default('draft'),
    currentVersion: integer('current_version').notNull().default(1),
    readyVersion: integer('ready_version'),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    // The actor who marked the current version ready (audit-style label), null for rows from before sign-in.
    readyBy: text('ready_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('studio_drafts_item').on(t.brandId, t.planItemId), ...brandPolicies('studio_drafts')],
);

export const studioVersions = pgTable(
  'studio_versions',
  {
    id: id(),
    ...brandColumns,
    draftId: uuid('draft_id').notNull(),
    version: integer('version').notNull(),
    origin: text('origin', { enum: ['model', 'owner'] }).notNull(),
    content: jsonb('content').$type<DraftContent>().notNull(),
    leftOut: jsonb('left_out').$type<LeftOut[]>().notNull().default([]),
    renders: jsonb('renders').$type<RenderRecord[]>().notNull().default([]),
    // Who made this version: the actor label of the person who edited it or started its generation; `system` or null otherwise.
    author: text('author'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('studio_versions_draft').on(t.draftId, t.version), ...brandPolicies('studio_versions')],
);

export const studioRuns = pgTable(
  'studio_runs',
  {
    id: id(),
    ...brandColumns,
    kind: text('kind', { enum: ['generate', 'render', 'picture', 'picture_plan'] }).notNull(),
    /** Plan item ids for a generate run, the draft id for a render or picture run. */
    targets: jsonb('targets').$type<string[]>().notNull().default([]),
    counts: jsonb('counts').$type<StudioCounts>().notNull().default({}),
    workflowId: text('workflow_id'),
    ...runColumns,
    createdAt: createdAt(),
  },
  (t) => [index('studio_runs_brand').on(t.brandId, t.createdAt), ...brandPolicies('studio_runs')],
);

/** A picture an image model made for one slide of a draft. It becomes a brand asset only when the owner picks it. */
export const studioPictures = pgTable(
  'studio_pictures',
  {
    id: id(),
    ...brandColumns,
    draftId: uuid('draft_id').notNull(),
    /** The slide's index, from 0, in the draft's current version: an edit that moves slides moves it, and null means the
     *  slide it was made for is gone (or an edit gave no way to tell where it went). */
    slide: integer('slide'),
    runId: uuid('run_id').notNull(),
    /** The slide's brief, and the whole prompt the image model was sent. */
    brief: text('brief').notNull(),
    prompt: text('prompt').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    generationId: text('generation_id'),
    /** What the provider said the call cost, shared over the pictures it returned; null when it did not say. */
    providerCostUsd: numeric('provider_cost_usd', { precision: 14, scale: 6 }),
    objectKey: text('object_key').notNull(),
    sha256: text('sha256').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    mime: text('mime').notNull(),
    /** The asset made from it when the owner picked it. */
    assetId: uuid('asset_id'),
    createdAt: createdAt(),
  },
  (t) => [index('studio_pictures_draft').on(t.brandId, t.draftId), ...brandPolicies('studio_pictures')],
);
