// Comments and messages through the Graph API with the channel's Page token. Written from Meta's documentation; it has not run
// against a live Meta app (docs/status.md). Nothing here is retried: a reply is the one call that is marked final.
import { cleanCut } from '../../text/normalise.ts';
import { ConnectorError, graph } from '../publish/index.ts';
import type { Capability, CommentSource, Incoming, SourceChannel, Target } from './source.ts';

const MAX_BODY = 2000;
const when = (s: unknown) => {
  const d = new Date(typeof s === 'string' ? s : NaN);
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

export class MetaCommentSource implements CommentSource {
  readonly id = 'meta' as const;
  private readonly o: { platform: 'facebook' | 'instagram'; accountId: string; token: string };
  constructor(o: { platform: 'facebook' | 'instagram'; accountId: string; token: string }) {
    this.o = o;
  }

  capability(platform: string): Capability {
    if (platform === 'instagram') return { comments: true, dms: false, reason: 'Instagram message access is not approved for this app. Reply to messages in Instagram.' };
    return { comments: true, dms: true, reason: null };
  }

  async pull(ch: SourceChannel, postIds: string[], since: Date | null): Promise<Incoming[]> {
    const { token, platform } = this.o;
    const out: Incoming[] = [];
    for (const post of postIds) {
      const fields = platform === 'instagram' ? 'id,text,username,timestamp,from' : 'id,message,from{id,name},created_time';
      const r = await graph(`${post}/comments`, { token, params: { fields, limit: '50', order: 'reverse_chronological' } });
      for (const c of Array.isArray(r?.data) ? r.data : []) {
        const body = platform === 'instagram' ? c.text : c.message;
        const authorId = typeof c.from?.id === 'string' ? c.from.id : null;
        const at = when(platform === 'instagram' ? c.timestamp : c.created_time);
        if (typeof c.id !== 'string' || typeof body !== 'string' || !body.trim() || authorId === ch.accountId || (since && at < since)) continue;
        out.push({
          externalId: c.id, kind: 'comment', postExternalId: post, authorName: cleanCut(String(c.from?.name ?? c.username ?? 'Unknown'), 120) || 'Unknown',
          authorExternalId: authorId, body: cleanCut(body, MAX_BODY), receivedAt: at,
        });
      }
    }
    if (platform === 'facebook') {
      const r = await graph(`${ch.accountId}/conversations`, { token, params: { fields: 'messages.limit(5){id,message,from,created_time}', platform: 'messenger', limit: '25' } });
      for (const conv of Array.isArray(r?.data) ? r.data : [])
        for (const m of Array.isArray(conv?.messages?.data) ? conv.messages.data : []) {
          const at = when(m.created_time);
          if (typeof m.id !== 'string' || typeof m.message !== 'string' || !m.message.trim() || m.from?.id === ch.accountId || (since && at < since)) continue;
          out.push({
            externalId: m.id, kind: 'dm', postExternalId: null, authorName: cleanCut(String(m.from?.name ?? 'Unknown'), 120) || 'Unknown',
            authorExternalId: typeof m.from?.id === 'string' ? m.from.id : null, body: cleanCut(m.message, MAX_BODY), receivedAt: at,
          });
        }
    }
    return out;
  }

  async reply(ch: SourceChannel, t: Target, text: string, _key: string): Promise<{ externalId: string }> {
    const { token, platform } = this.o;
    // The Graph API has no idempotency key: the caller never sends again after an outcome it cannot tell.
    let r: any;
    if (t.kind === 'dm') {
      if (platform === 'instagram' || !t.authorExternalId) throw new ConnectorError('unsupported', 'This message cannot be answered from here');
      r = await graph(`${ch.accountId}/messages`, { token, method: 'POST', final: true, params: { recipient: JSON.stringify({ id: t.authorExternalId }), message: JSON.stringify({ text }), messaging_type: 'RESPONSE' } });
      if (typeof r?.message_id === 'string') return { externalId: r.message_id };
    } else {
      r = await graph(`${t.externalId}/${platform === 'instagram' ? 'replies' : 'comments'}`, { token, method: 'POST', final: true, params: { message: text } });
      if (typeof r?.id === 'string') return { externalId: r.id };
    }
    throw new ConnectorError('timeout', 'Meta answered without an id for the reply');
  }

  async hide(_ch: SourceChannel, t: Target, hidden: boolean): Promise<void> {
    if (t.kind !== 'comment') throw new ConnectorError('unsupported', 'Only a comment can be hidden');
    await graph(t.externalId, { token: this.o.token, method: 'POST', params: this.o.platform === 'instagram' ? { hide: String(hidden) } : { is_hidden: String(hidden) } });
  }
}
