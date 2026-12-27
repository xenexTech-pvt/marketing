import type { Tx } from '../../db/tenant.ts';
import { openChannelSecret, renewChannelSecret } from './channel-secrets.ts';
import { getChannel } from './channels.ts';
import { connectorFor, ConnectorError, providerFor, type Connector } from './connectors/index.ts';

export type ChannelCheck = { ok: boolean; message: string };

/**
 * A harmless check of one channel: the connector's own health check (a read of the account; nothing is posted).
 * A manual channel has nothing to reach. The answer carries a fixed message, never the platform's text or the login.
 */
export async function testChannel(tx: Tx, brandId: string, channelId: string, apiConnector?: Connector): Promise<ChannelCheck> {
  const c = await getChannel(tx, brandId, channelId);
  if (c.mode !== 'api') return { ok: true, message: 'A manual channel: Prachaar sends nothing, so there is no connection to test' };
  try {
    // A token that ran out while nothing was posted is not a broken login: it is renewed first, as before a send.
    if (!apiConnector) await renewChannelSecret(brandId, channelId, providerFor(c.connector), new Date());
    const secret = await openChannelSecret(tx, brandId, channelId);
    const ok = await connectorFor(c, secret, apiConnector).healthCheck();
    return ok ? { ok: true, message: 'The account answered' } : { ok: false, message: 'The account did not answer: reconnect it on the Channels screen' };
  } catch (e) {
    if (e instanceof ConnectorError && e.kind === 'auth') return { ok: false, message: 'The login is missing or no longer works: reconnect it on the Channels screen' };
    return { ok: false, message: 'The check could not finish; try again in a minute' };
  }
}
