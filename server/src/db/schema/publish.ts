import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { platforms } from '../../domain/publish/capabilities.ts';
import { PROVIDERS } from '../../domain/publish/login/types.ts';
import { brandColumns, brandPolicies } from './core.ts';

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const jobStates = ['scheduled', 'publishing', 'awaiting_manual', 'published', 'unknown', 'blocked', 'failed', 'cancelled'] as const;
export const channelStatuses = ['connected', 'needs_reconnect', 'disabled'] as const;

export const publishChannels = pgTable(
  'channels',
  {
    id: id(),
    ...brandColumns,
    platform: text('platform', { enum: platforms }).notNull(),
    mode: text('mode', { enum: ['manual', 'api'] }).notNull().default('manual'),
    connector: text('connector', { enum: ['manual', 'mock', 'meta', ...PROVIDERS] }).notNull().default('manual'),
    accountName: text('account_name').notNull(),
    accountUrl: text('account_url'),
    /** The platform's own id for the account (a Page or Instagram id); finds the channel again after a rename. */
    externalId: text('external_id'),
    status: text('status', { enum: channelStatuses }).notNull().default('connected'),
    lastVerifiedAt: timestamptz('last_verified_at'),
    /** When the login ends and the account must be connected again; null when it renews itself or never ends. */
    loginEndsAt: timestamptz('login_ends_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('channels_account').on(t.brandId, t.platform, t.accountName),
    uniqueIndex('channels_external').on(t.brandId, t.platform, t.externalId).where(sql`external_id is not null`),
    ...brandPolicies('channels'),
  ],
);

export const publishJobs = pgTable(
  'publish_jobs',
  {
    id: id(),
    ...brandColumns,
    draftId: uuid('draft_id').notNull(),
    draftVersion: integer('draft_version').notNull(),
    payloadHash: text('payload_hash').notNull(),
    channelId: uuid('channel_id').notNull(),
    scheduledAt: timestamptz('scheduled_at').notNull(),
    state: text('state', { enum: jobStates }).notNull().default('scheduled'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at'),
    idempotencyKey: text('idempotency_key').notNull(),
    externalId: text('external_id'),
    externalUrl: text('external_url'),
    error: text('error'),
    retryable: boolean('retryable').notNull().default(false),
    publishedAt: timestamptz('published_at'),
    manual: boolean('manual').notNull().default(false),
    workflowId: text('workflow_id'),
    /** When the send that holds the job claimed it; the sweep turns a claim older than 15 minutes into unknown. */
    claimedAt: timestamptz('claimed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('publish_jobs_idempotency_key').on(t.idempotencyKey),
    // One active job per draft and channel, enforced by the database so two racing requests store one.
    uniqueIndex('publish_jobs_one_active')
      .on(t.brandId, t.draftId, t.channelId)
      .where(sql`state not in ('published', 'cancelled', 'failed')`),
    index('publish_jobs_due').on(t.brandId, t.state, t.scheduledAt),
    ...brandPolicies('publish_jobs'),
  ],
);

export const publishSettings = pgTable(
  'publish_settings',
  {
    id: id(),
    ...brandColumns,
    windowStart: integer('window_start').notNull().default(7),
    windowEnd: integer('window_end').notNull().default(21),
    maxAttempts: integer('max_attempts').notNull().default(3),
    // No two posts of the brand within this many minutes of each other, on any channel; 0 turns the rule off.
    minSpacingMinutes: integer('min_spacing_minutes').notNull().default(60),
    // Weekdays (0 Sunday to 6 Saturday, in the brand's timezone) when nothing may be scheduled.
    quietDays: integer('quiet_days').array().notNull().default(sql`'{}'::integer[]`),
    // Pause all: nothing is sent while true. Scheduling still works.
    paused: boolean('paused').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('publish_settings_brand').on(t.brandId), ...brandPolicies('publish_settings')],
);

/** Sealed (encrypted) login of an API channel; never returned by the API. renewAt: when to renew it even if nothing is sent. */
export const channelSecrets = pgTable(
  'channel_secrets',
  {
    channelId: uuid('channel_id').primaryKey().references(() => publishChannels.id, { onDelete: 'cascade' }),
    ...brandColumns,
    sealed: text('sealed').notNull(),
    renewAt: timestamptz('renew_at'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  () => [...brandPolicies('channel_secrets')],
);

/** One Facebook Login attempt: the nonce rides in the OAuth state, sealed holds the granted Pages and their tokens once authorized. */
export const metaLogins = pgTable(
  'meta_logins',
  {
    id: id(),
    ...brandColumns,
    nonce: text('nonce').notNull().unique(),
    status: text('status', { enum: ['pending', 'authorized', 'used'] }).notNull().default('pending'),
    expiresAt: timestamptz('expires_at').notNull(),
    sealed: text('sealed'),
    createdAt: createdAt(),
  },
  () => [...brandPolicies('meta_logins')],
);

/** One sign-in attempt at a platform other than Meta: the nonce rides in the OAuth state; sealed holds the PKCE verifier while pending, then the accounts and their logins. */
export const platformLogins = pgTable(
  'platform_logins',
  {
    id: id(),
    ...brandColumns,
    provider: text('provider', { enum: PROVIDERS }).notNull(),
    nonce: text('nonce').notNull().unique(),
    status: text('status', { enum: ['pending', 'authorized', 'used'] }).notNull().default('pending'),
    expiresAt: timestamptz('expires_at').notNull(),
    sealed: text('sealed'),
    createdAt: createdAt(),
  },
  () => [...brandPolicies('platform_logins')],
);
