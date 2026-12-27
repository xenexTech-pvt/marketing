// A platform account as a channel: made, reconnected, or taking over the hand-posted channel of the same name.
import { and, eq } from 'drizzle-orm';
import { channelSecrets, publishChannels } from '../../db/schema/publish.ts';
import { withBrand, type Tx } from '../../db/tenant.ts';
import { ConflictError } from '../../http/errors.ts';
import { logger } from '../../log.ts';
import { foldText } from '../../text/normalise.ts';
import { currentActor } from '../../auth/context.ts';
import { audit } from '../audit/index.ts';
import type { Platform } from './capabilities.ts';
import { openChannelSecret, saveChannelSecret, type ChannelSecret } from './channel-secrets.ts';
import { getChannel, listChannels, type Channel } from './channels.ts';
import { providerFor } from './connectors/index.ts';

/** A name as the takeover compares it: a hand-posted channel is often named @handle. */
const takeoverName = (s: string) => foldText(s.replace(/^@+/, ''));

/** The channel this account already is (by the platform's id), else the hand-posted one of the same name it takes over. */
export function matchAccount(channels: Channel[], platform: Platform, externalId: string, name: string) {
  const mine = channels.filter((c) => c.platform === platform);
  const own = mine.find((c) => c.externalId === externalId);
  return { own, manual: own ? undefined : mine.find((c) => c.connector === 'manual' && takeoverName(c.accountName) === takeoverName(name)) };
}

export async function connectAccount(
  tx: Tx, brandId: string,
  a: { platform: Platform; externalId: string; name: string; link: string | null; secret: ChannelSecret; endsAt?: string; connector: Channel['connector']; /** The sign-in it came through, for the audit row. */ through: string },
): Promise<Channel> {
  const channels = await listChannels(tx, brandId);
  const { own, manual } = matchAccount(channels, a.platform, a.externalId, a.name);
  const found = own ?? manual;
  // The exact comparison the channels_account unique index makes, so the person is told which name clashes.
  if (channels.some((c) => c.platform === a.platform && c.accountName === a.name && c.id !== found?.id))
    throw new ConflictError(`Another ${a.platform} channel is already named ${a.name}: rename it, then add this ${a.platform === 'facebook' ? 'Page' : 'account'} again`);
  const v = {
    connector: a.connector, mode: 'api' as const, externalId: a.externalId, accountName: a.name, accountUrl: a.link, status: 'connected' as const, lastVerifiedAt: new Date(),
    loginEndsAt: a.endsAt ? new Date(a.endsAt) : null,
  };
  const [c] = found
    ? await tx.update(publishChannels).set(v).where(and(eq(publishChannels.id, found.id), eq(publishChannels.brandId, brandId))).returning()
    : await tx.insert(publishChannels).values({ brandId, platform: a.platform, ...v }).returning();
  await saveChannelSecret(tx, brandId, c!.id, a.secret);
  await audit(tx, {
    brandId, actor: currentActor(), action: 'publish.channel.connect', objectType: 'channel', objectId: c!.id, result: 'ok',
    reason: `${a.platform} ${a.name} through ${a.through}${manual ? `, taking over the hand-posted channel ${manual.accountName}` : own ? ', reconnected' : ''}`,
  });
  return c!;
}

/**
 * Disconnects an account: its login is deleted here first, so nothing can be posted whatever the platform answers, and then ended at the platform.
 * The channel stays, with its posts, and asks to be connected again.
 */
export async function disconnectAccount(brandId: string, channelId: string): Promise<Channel> {
  const { channel, secret } = await withBrand(brandId, async (tx) => {
    const c = await getChannel(tx, brandId, channelId);
    if (c.mode !== 'api') throw new ConflictError('This account is posted to by hand: there is no login to end');
    // The row is held first, so a renewal running now finishes before it and its new login is the one ended.
    await tx.select({ id: channelSecrets.channelId }).from(channelSecrets).where(and(eq(channelSecrets.channelId, channelId), eq(channelSecrets.brandId, brandId))).for('update');
    const old = await openChannelSecret(tx, brandId, channelId).catch(() => null); // one that does not open is deleted all the same
    await tx.delete(channelSecrets).where(and(eq(channelSecrets.channelId, channelId), eq(channelSecrets.brandId, brandId)));
    const [row] = await tx.update(publishChannels).set({ status: 'needs_reconnect', loginEndsAt: null }).where(and(eq(publishChannels.id, channelId), eq(publishChannels.brandId, brandId))).returning();
    await audit(tx, { brandId, actor: currentActor(), action: 'publish.channel.disconnect', objectType: 'channel', objectId: channelId, result: 'ok', reason: `${c.platform} ${c.accountName}: login deleted` });
    return { channel: row!, secret: old };
  });
  const provider = providerFor(channel.connector);
  if (secret && provider?.revoke)
    await provider.revoke(secret).catch((e) => logger.warn({ brandId, channelId, connector: channel.connector, why: e instanceof Error ? e.message : String(e) }, 'publish: the platform did not confirm the end of a login'));
  return channel;
}

