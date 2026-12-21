// Where comments and messages come from, and where a reply goes: one interface, a Meta implementation (meta.ts) used for a connected
// Meta channel when the server is set up for Meta, and a fake for tests and for a server without Meta, which pulls nothing.
import { config } from '../../config.ts';
import type { Tx } from '../../db/tenant.ts';
import { openChannelSecret, type Channel } from '../publish/index.ts';
import { MetaCommentSource } from './meta.ts';

export type Kind = 'comment' | 'dm';

/** A comment or message as a platform gives it. The text is untrusted. */
export type Incoming = {
  externalId: string; kind: Kind;
  /** The post a comment is on (the published post's platform id); null for a message. */
  postExternalId: string | null;
  authorName: string; authorExternalId: string | null; body: string; receivedAt: Date;
};

/** What the account's connection can read and answer. `reason` says why not, for the screen. */
export type Capability = { comments: boolean; dms: boolean; reason: string | null };

export type Target = { externalId: string; kind: Kind; postExternalId: string | null; authorExternalId: string | null };
export type SourceChannel = { id: string; platform: string; accountId: string };

export interface CommentSource {
  readonly id: 'meta' | 'fake';
  capability(platform: string): Capability;
  /** Comments on the given posts and, where allowed, messages; newer than `since` when the platform filters. */
  pull(ch: SourceChannel, postIds: string[], since: Date | null): Promise<Incoming[]>;
  /** Posts the reply. Whatever it throws other than a typed refusal (ConnectorError auth, scope, rate_limited, unsupported) is an unknown outcome and is never retried. */
  reply(ch: SourceChannel, target: Target, text: string, idempotencyKey: string): Promise<{ externalId: string }>;
  hide(ch: SourceChannel, target: Target, hidden: boolean): Promise<void>;
}

/** A source that pulls whatever a test queued and records what it was asked to send. It is also what a server without Meta uses, with nothing queued. */
export class FakeSource implements CommentSource {
  readonly id = 'fake' as const;
  incoming: Incoming[] = [];
  sent: { target: Target; text: string; key: string }[] = [];
  hidden: { externalId: string; hidden: boolean }[] = [];
  pulls = 0;
  /** Set to make the next reply throw this (a ConnectorError, or any error for an unknown outcome). */
  failReply: Error | null = null;
  failHide: Error | null = null;
  /** Why nothing can be read; null once a test stands in for a working connection. */
  reason: string | null = 'Meta is not connected on this server, so there is nothing to pull.';
  caps: Capability = { comments: true, dms: true, reason: null };

  capability = (): Capability => (this.reason ? { comments: false, dms: false, reason: this.reason } : this.caps);
  async pull(): Promise<Incoming[]> {
    this.pulls++;
    return this.incoming;
  }
  async reply(_ch: SourceChannel, target: Target, text: string, key: string) {
    if (this.failReply) throw this.failReply;
    this.sent.push({ target, text, key });
    return { externalId: `reply-${this.sent.length}` };
  }
  async hide(_ch: SourceChannel, target: Target, hidden: boolean) {
    if (this.failHide) throw this.failHide;
    this.hidden.push({ externalId: target.externalId, hidden });
  }
}

/** Tests set this; the source of every channel is then this one. */
export const testSource: { current?: CommentSource } = {};
const unconfigured = new FakeSource();

export const metaReady = () => !!(config.META_APP_ID && config.META_APP_SECRET && config.META_CONFIG_ID && config.PUBLIC_URL && config.SECRETS_KEY);

/** The source for a channel and the channel as it needs it. A Meta channel with a login on a server set up for Meta reads through Meta; anything else through the fake. */
export async function sourceFor(tx: Tx, brandId: string, c: Channel): Promise<{ source: CommentSource; channel: SourceChannel }> {
  const channel = { id: c.id, platform: c.platform, accountId: c.externalId ?? '' };
  if (testSource.current) return { source: testSource.current, channel };
  if (c.connector !== 'meta' || !metaReady() || !c.externalId || (c.platform !== 'facebook' && c.platform !== 'instagram')) return { source: unconfigured, channel };
  const secret = await openChannelSecret(tx, brandId, c.id);
  if (!secret) return { source: unconfigured, channel };
  return { source: new MetaCommentSource({ platform: c.platform, accountId: c.externalId, token: secret.token }), channel };
}
