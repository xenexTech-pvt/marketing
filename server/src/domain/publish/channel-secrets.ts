// An API channel's login, sealed at rest. Opened only inside the DBOS step that uses it, never returned from one.
import { and, eq } from 'drizzle-orm';
import { channelSecrets } from '../../db/schema/publish.ts';
import type { Tx } from '../../db/tenant.ts';
import { open, seal } from '../../secrets.ts';
import { getChannel } from './channels.ts';

export type ChannelSecret = { token: string };

const aad = (channelId: string) => `channel:${channelId}`;

/** Stores the channel's secret, replacing any earlier one. NotFoundError unless the channel is this brand's. */
export async function saveChannelSecret(tx: Tx, brandId: string, channelId: string, s: ChannelSecret): Promise<void> {
  await getChannel(tx, brandId, channelId); // so the row never carries another brand's id
  const sealed = seal(s.token, aad(channelId));
  await tx.insert(channelSecrets).values({ channelId, brandId, sealed })
    .onConflictDoUpdate({ target: channelSecrets.channelId, set: { sealed, updatedAt: new Date() } });
}

/** The channel's secret, or null when it has none. Throws when the sealed value does not open. */
export async function openChannelSecret(tx: Tx, brandId: string, channelId: string): Promise<ChannelSecret | null> {
  const [row] = await tx.select({ sealed: channelSecrets.sealed }).from(channelSecrets)
    .where(and(eq(channelSecrets.channelId, channelId), eq(channelSecrets.brandId, brandId)));
  return row ? { token: open(row.sealed, aad(channelId)) } : null;
}
