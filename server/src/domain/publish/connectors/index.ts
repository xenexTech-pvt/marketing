import type { ChannelSecret } from '../channel-secrets.ts';
import type { Channel } from '../channels.ts';
import { manualConnector } from './manual.ts';
import { MetaConnector } from './meta.ts';
import { MockConnector } from './mock.ts';
import { ConnectorError, type Connector } from './types.ts';

export { manualConnector } from './manual.ts';
export { MetaConnector } from './meta.ts';
export { MockConnector, type MockStep } from './mock.ts';
export * from './types.ts';

/** The mock that channels with connector 'mock' use. Tests only: no route creates such a channel. */
export const mockConnector = new MockConnector();

/**
 * A manual channel always gets the manual connector, whatever else is passed: it never sends. A Meta channel without
 * its login throws ConnectorError('auth'), so the job blocks and the channel needs reconnecting.
 */
export function connectorFor(
  channel: Pick<Channel, 'mode' | 'connector' | 'platform' | 'externalId'>, secret: ChannelSecret | null, apiConnector?: Connector,
): Connector {
  if (channel.mode !== 'api') return manualConnector;
  if (apiConnector) return apiConnector;
  if (channel.connector === 'mock') return mockConnector;
  if (channel.connector === 'meta') {
    const { platform, externalId } = channel;
    if (!secret?.token || !externalId || (platform !== 'facebook' && platform !== 'instagram')) throw new ConnectorError('auth', 'The channel has no login: reconnect it');
    return new MetaConnector({ platform, accountId: externalId, token: secret.token });
  }
  return manualConnector;
}
