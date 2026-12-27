import type { ChannelSecret } from '../channel-secrets.ts';
import type { Channel } from '../channels.ts';
import { PROVIDERS, type Provider, type ProviderId } from '../login/types.ts';
import { linkedin, LinkedInConnector } from './linkedin.ts';
import { manualConnector } from './manual.ts';
import { MetaConnector } from './meta.ts';
import { MockConnector } from './mock.ts';
import { threads, ThreadsConnector } from './threads.ts';
import { tiktok, TikTokConnector } from './tiktok.ts';
import { ConnectorError, type Connector } from './types.ts';
import { x, XConnector } from './x.ts';
import { youtube, YouTubeConnector } from './youtube.ts';

export { manualConnector } from './manual.ts';
export { MetaConnector } from './meta.ts';
export { MockConnector, type MockStep } from './mock.ts';
export * from './types.ts';

/** The mock that channels with connector 'mock' use. Tests only: no route creates such a channel. */
export const mockConnector = new MockConnector();

const providers: Record<ProviderId, Provider> = { tiktok, linkedin, youtube, x, threads };
/** Tests put a stand-in here; it replaces the platform's own sign-in. */
export const testProviders: Partial<Record<ProviderId, Provider>> = {};
export const providerOf = (id: ProviderId): Provider => testProviders[id] ?? providers[id];
/** The sign-in behind a channel's connector, or undefined for one that has none here (manual, mock, meta). */
export const providerFor = (connector: string): Provider | undefined => ((PROVIDERS as readonly string[]).includes(connector) ? providerOf(connector as ProviderId) : undefined);

const CONNECTORS: Record<ProviderId, new (o: { accountId: string; accountName: string; token: string }) => Connector> = {
  tiktok: TikTokConnector, linkedin: LinkedInConnector, youtube: YouTubeConnector, x: XConnector, threads: ThreadsConnector,
};

/**
 * A manual channel always gets the manual connector, whatever else is passed: it never sends. An API channel without
 * its login throws ConnectorError('auth'), so the job blocks and the channel needs reconnecting.
 */
export function connectorFor(
  channel: Pick<Channel, 'mode' | 'connector' | 'platform' | 'externalId' | 'accountName'>, secret: ChannelSecret | null, apiConnector?: Connector,
): Connector {
  if (channel.mode !== 'api') return manualConnector;
  if (apiConnector) return apiConnector;
  if (channel.connector === 'mock') return mockConnector;
  if (channel.connector === 'manual') return manualConnector;
  const { platform, externalId, accountName } = channel;
  if (!secret?.token || !externalId) throw new ConnectorError('auth', 'The channel has no login: reconnect it');
  if (channel.connector === 'meta') {
    if (platform !== 'facebook' && platform !== 'instagram') throw new ConnectorError('auth', 'The channel has no login: reconnect it');
    return new MetaConnector({ platform, accountId: externalId, token: secret.token });
  }
  return new CONNECTORS[channel.connector]({ accountId: externalId, accountName, token: secret.token });
}
