// Logins that end unless they are used: renewed on time by the every-minute check, so a brand that posts once a month stays connected.
import { withBrand, withTenant } from '../../../db/tenant.ts';
import { logger } from '../../../log.ts';
import { audit } from '../../audit/index.ts';
import { listBrands } from '../../brands/index.ts';
import { dueRenewals, postponeRenewal, renewChannelSecret } from '../channel-secrets.ts';
import { ConnectorError } from '../connectors/types.ts';
import { providerFor } from '../connectors/index.ts';
import { needsReconnect } from '../channels.ts';

const TRY_AGAIN_MS = 6 * 3_600_000;

/** One brand or one channel failing never stops the others. A login the platform refuses marks its channel as needing to be connected again. */
export async function renewDueLogins(now: Date): Promise<void> {
  for (const b of await withTenant(listBrands)) {
    try {
      for (const c of await withBrand(b.id, (tx) => dueRenewals(tx, b.id, now))) {
        try {
          await renewChannelSecret(b.id, c.id, providerFor(c.connector), now, true);
        } catch (e) {
          const ended = e instanceof ConnectorError && e.kind === 'auth';
          logger.warn({ brandId: b.id, channelId: c.id, connector: c.connector, why: e instanceof Error ? e.message : String(e) }, 'publish: a login was not renewed');
          await withBrand(b.id, async (tx) => {
            await postponeRenewal(tx, b.id, c.id, new Date(now.getTime() + TRY_AGAIN_MS));
            if (!ended) return;
            await needsReconnect(tx, b.id, c.id);
            await audit(tx, { brandId: b.id, actor: 'system', action: 'publish.channel.expired', objectType: 'channel', objectId: c.id, result: 'failed', reason: 'The platform did not renew the login: connect the account again' });
          });
        }
      }
    } catch (err) {
      logger.error({ err, brandId: b.id }, 'publish: renewing logins failed for one brand');
    }
  }
}
