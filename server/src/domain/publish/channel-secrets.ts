// An API channel's login, sealed at rest. Opened only inside the DBOS step that uses it, never returned from one.
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { channelSecrets, publishChannels } from '../../db/schema/publish.ts';
import { withBrand, type Tx } from '../../db/tenant.ts';
import { logger } from '../../log.ts';
import { open, seal } from '../../secrets.ts';
import { getChannel } from './channels.ts';
import { ConnectorError } from './connectors/types.ts';
import type { Provider } from './login/types.ts';

/** `expiresAt`: when the token stops working (ISO). `renewAt`: when it should be renewed even if nothing is sent, so the login never lapses unused. */
export type ChannelSecret = { token: string; refreshToken?: string; expiresAt?: string; renewAt?: string };

const aad = (channelId: string) => `channel:${channelId}`;
/** A login with a refresh token or an end is stored as JSON; a Page token, which has neither, as itself. */
const pack = (s: ChannelSecret) => (Object.keys(s).length > 1 ? JSON.stringify(s) : s.token);
const unpack = (text: string): ChannelSecret => (text.startsWith('{') ? (JSON.parse(text) as ChannelSecret) : { token: text });

/** Stores the channel's secret, replacing any earlier one. NotFoundError unless the channel is this brand's. */
export async function saveChannelSecret(tx: Tx, brandId: string, channelId: string, s: ChannelSecret): Promise<void> {
  await getChannel(tx, brandId, channelId); // so the row never carries another brand's id
  const v = { sealed: seal(pack(s), aad(channelId)), renewAt: s.renewAt ? new Date(s.renewAt) : null };
  await tx.insert(channelSecrets).values({ channelId, brandId, ...v })
    .onConflictDoUpdate({ target: channelSecrets.channelId, set: { ...v, updatedAt: new Date() } });
}

function read(brandId: string, channelId: string, sealed: string): ChannelSecret {
  try {
    return unpack(open(sealed, aad(channelId)));
  } catch (e) {
    logger.warn({ brandId, channelId, cause: e instanceof Error ? e.message : String(e) }, 'publish: a channel secret did not open');
    throw new ConnectorError('auth', 'Prachaar could not read the stored login: has SECRETS_KEY changed?');
  }
}

/**
 * The channel's secret, or null when it has none. A sealed value that does not open (SECRETS_KEY changed) is
 * ConnectorError('auth'), so the job blocks and the channel asks to be reconnected.
 */
export async function openChannelSecret(tx: Tx, brandId: string, channelId: string): Promise<ChannelSecret | null> {
  const [row] = await tx.select({ sealed: channelSecrets.sealed }).from(channelSecrets)
    .where(and(eq(channelSecrets.channelId, channelId), eq(channelSecrets.brandId, brandId)));
  return row ? read(brandId, channelId, row.sealed) : null;
}

/** A token with less than this left is renewed before it is used: a video upload can take minutes. */
const MARGIN_MS = 20 * 60_000;

/**
 * Renews the channel's login when its token is about to end (or `force`), in its own transaction with the row held: a platform whose
 * refresh token works once must never be asked twice with the same one. Nothing has been posted, so no failure here is a timeout.
 */
export async function renewChannelSecret(brandId: string, channelId: string, provider: Provider | undefined, now: Date, force = false): Promise<void> {
  if (!provider?.refresh) return;
  await withBrand(brandId, async (tx) => {
    const [row] = await tx.select({ sealed: channelSecrets.sealed }).from(channelSecrets)
      .where(and(eq(channelSecrets.channelId, channelId), eq(channelSecrets.brandId, brandId))).for('update');
    if (!row) return;
    const old = read(brandId, channelId, row.sealed);
    if (!force && (!old.expiresAt || Date.parse(old.expiresAt) - now.getTime() > MARGIN_MS)) return;
    if (force && old.renewAt && Date.parse(old.renewAt) > now.getTime()) return; // another process renewed it while this one waited for the row
    const next = await provider.refresh!(old).catch((e) => {
      throw e instanceof ConnectorError && e.kind !== 'timeout' ? e : new ConnectorError('server', `${provider.name} did not renew the login`);
    });
    await saveChannelSecret(tx, brandId, channelId, next);
  });
}

/** Channels of the brand whose login should be renewed though nothing is being sent. */
export const dueRenewals = (tx: Tx, brandId: string, now: Date) =>
  tx.select({ id: publishChannels.id, connector: publishChannels.connector }).from(channelSecrets)
    .innerJoin(publishChannels, eq(publishChannels.id, channelSecrets.channelId))
    .where(and(eq(channelSecrets.brandId, brandId), isNotNull(channelSecrets.renewAt), lte(channelSecrets.renewAt, now), eq(publishChannels.status, 'connected')))
    .limit(20);

/** Puts the next try off, after a renewal that failed for a reason that may pass. */
export const postponeRenewal = (tx: Tx, brandId: string, channelId: string, until: Date) =>
  tx.update(channelSecrets).set({ renewAt: until }).where(and(eq(channelSecrets.channelId, channelId), eq(channelSecrets.brandId, brandId)));
