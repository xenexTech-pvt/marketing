// What Meta says about a channel's stored login, from its debug_token endpoint (a read: nothing is posted or spent).
import { config } from '../../../config.ts';
import type { Tx } from '../../../db/tenant.ts';
import { openChannelSecret } from '../channel-secrets.ts';
import { graph } from '../connectors/graph.ts';

/** When the login ends (null: Meta reports no end, as for a Page token) and the permissions it holds; null when it could not be read. */
export async function metaTokenInfo(tx: Tx, brandId: string, channelId: string): Promise<{ expiresAt: Date | null; scopes: string[] } | null> {
  if (!config.META_APP_ID || !config.META_APP_SECRET) return null;
  try {
    const secret = await openChannelSecret(tx, brandId, channelId);
    if (!secret) return null;
    const r = await graph('debug_token', { token: `${config.META_APP_ID}|${config.META_APP_SECRET}`, params: { input_token: secret.token }, timeoutSeconds: 10 });
    const d = r?.data;
    if (!d || typeof d !== 'object') return null;
    return {
      expiresAt: typeof d.expires_at === 'number' && d.expires_at > 0 ? new Date(d.expires_at * 1000) : null,
      scopes: Array.isArray(d.scopes) ? d.scopes.filter((s: unknown): s is string => typeof s === 'string').slice(0, 40) : [],
    };
  } catch {
    return null;
  }
}
