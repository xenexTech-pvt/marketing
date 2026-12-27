// Connecting accounts through a platform's own sign-in page (every platform but Meta, which has its own in ../meta): one row per attempt,
// the platform's consent page, the callback that swaps the code for the accounts it may post to, and the picker that makes them channels.
// The state is single use and names the brand; the PKCE verifier and then the logins stay sealed in the row until it is used.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNotNull, lt, sql } from 'drizzle-orm';
import type { z } from '@hono/zod-openapi';
import { config } from '../../../config.ts';
import type * as C from '../../../contracts/publish.ts';
import { platformLogins } from '../../../db/schema/publish.ts';
import { isUuid, withBrand, withTenant, type Tx } from '../../../db/tenant.ts';
import { HttpError, NotFoundError, ValidationError } from '../../../http/errors.ts';
import { logger } from '../../../log.ts';
import { open, seal } from '../../../secrets.ts';
import { listBrands } from '../../brands/index.ts';
import { connectAccount, matchAccount } from '../accounts.ts';
import { saveChannelSecret } from '../channel-secrets.ts';
import { listChannels, type Channel } from '../channels.ts';
import { ConnectorError } from '../connectors/types.ts';
import { providerOf } from '../connectors/index.ts';
import { PROVIDERS, type Account, type Provider, type ProviderId } from './types.ts';

const TTL = 15 * 60_000;
const aad = (loginId: string) => `platform-login:${loginId}`;
const site = () => config.PUBLIC_URL!.replace(/\/+$/, '');
/** Registered in the platform's app settings, exactly. */
export const redirectUri = (id: ProviderId) => `${site()}/api/publish/connect/${id}/callback${providerOf(id).trailingSlash ? '/' : ''}`;

/** What the platform still needs on this server, by setting name. Empty when it is ready. */
export const missingSettings = (p: Provider): string[] =>
  Object.entries({ ...p.settings(), PUBLIC_URL: config.PUBLIC_URL, SECRETS_KEY: config.SECRETS_KEY }).filter(([, v]) => !v).map(([k]) => k);

/** Each platform app and what this server still lacks for it. */
export const platformApps = () => PROVIDERS.map((id) => ({ id, name: providerOf(id).name, missing: missingSettings(providerOf(id)) }));

function mustBeReady(p: Provider): void {
  const missing = missingSettings(p);
  if (missing.length) throw new HttpError(503, 'platform_unavailable', `${p.name} is not set up on this server yet: set ${missing.join(', ')}`);
}

const clearExpired = (tx: Tx, brandId: string) =>
  tx.update(platformLogins).set({ status: 'used', sealed: null })
    .where(and(eq(platformLogins.brandId, brandId), isNotNull(platformLogins.sealed), lt(platformLogins.expiresAt, new Date())));

/** Every brand's expired logins drop what they hold; the every-minute check runs it. One brand failing never stops the others. */
export async function clearExpiredPlatformLogins(): Promise<void> {
  for (const b of await withTenant(listBrands))
    await withBrand(b.id, (tx) => clearExpired(tx, b.id)).catch((err) => logger.error({ err, brandId: b.id }, 'publish: clearing expired platform logins failed for one brand'));
}

/** A pending login and the platform's consent page for it. 503 while the platform's settings are missing. */
export async function startLogin(tx: Tx, brandId: string, id: ProviderId): Promise<{ url: string }> {
  const p = providerOf(id);
  mustBeReady(p);
  await clearExpired(tx, brandId);
  const nonce = randomBytes(32).toString('hex');
  const verifier = randomBytes(48).toString('base64url');
  const [row] = await tx.insert(platformLogins).values({ brandId, provider: id, nonce, expiresAt: new Date(Date.now() + TTL) }).returning({ id: platformLogins.id });
  await tx.update(platformLogins).set({ sealed: seal(verifier, aad(row!.id)) }).where(eq(platformLogins.id, row!.id));
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { url: p.authorizeUrl({ redirectUri: redirectUri(id), state: `${brandId}.${nonce}`, challenge }) };
}

/**
 * The platform's redirect: the URL to send the browser on to, the picker (?login=<id>) or the reason it failed (?connect_error=). The
 * login is claimed before the platform is called, so a reload or a second callback finds nothing to finish.
 */
export async function finishLogin(id: ProviderId, q: { code?: string; state?: string; error?: string }): Promise<string> {
  const p = providerOf(id);
  mustBeReady(p);
  const bad = new ValidationError(`This is not a ${p.name} login started in Prachaar. Start again from the Channels screen.`);
  const [, brandId = '', nonce = ''] = /^([^.]+)\.([0-9a-f]{64})$/.exec(q.state ?? '') ?? [];
  if (!isUuid(brandId)) throw bad;
  const channels = `${site()}/app/b/${brandId}/publish/channels`;
  const fail = (why: string) => `${channels}?connect_error=${encodeURIComponent(why)}`;

  let row: { id: string; sealed: string | null } | undefined;
  try {
    // The row keeps the verifier until it is read here: returning() answers the row as updated.
    row = await withBrand(brandId, async (tx) => {
      const mine = and(eq(platformLogins.brandId, brandId), eq(platformLogins.provider, id), eq(platformLogins.nonce, nonce), eq(platformLogins.status, 'pending'), gt(platformLogins.expiresAt, new Date()));
      const [r] = await tx.update(platformLogins).set({ status: 'used' }).where(mine).returning({ id: platformLogins.id, sealed: platformLogins.sealed });
      if (r) await tx.update(platformLogins).set({ sealed: null }).where(eq(platformLogins.id, r.id));
      return r;
    });
  } catch (e) {
    if (e instanceof NotFoundError) throw bad;
    throw e;
  }
  if (!row?.sealed) return fail(`This ${p.name} login expired or was already used. Connect again.`);
  // The platform's own error text is not shown: anyone can put text in this URL.
  if (q.error || !q.code) return fail(`The ${p.name} login was cancelled, or a permission was refused. Connect again.`);
  try {
    const accounts = await p.accounts({ code: q.code, redirectUri: redirectUri(id), verifier: open(row.sealed, aad(row.id)) });
    const sealed = seal(JSON.stringify(accounts), aad(row.id));
    await withBrand(brandId, async (tx) => {
      await tx.update(platformLogins).set({ status: 'authorized', sealed, expiresAt: new Date(Date.now() + TTL) })
        .where(and(eq(platformLogins.id, row.id), eq(platformLogins.brandId, brandId)));
      // X ends an account's earlier login the moment it signs in again, so an account already connected here gets the new one now, picked or not.
      for (const c of await listChannels(tx, brandId)) {
        const a = accounts.find((x) => c.connector === id && c.status === 'connected' && c.externalId === x.externalId);
        if (a) await saveChannelSecret(tx, brandId, c.id, a.secret);
      }
    });
  } catch (e) {
    if (e instanceof ConnectorError) return fail(`${p.name} did not finish the login: ${e.message}`); // call() keeps secrets out of it
    logger.error({ err: e, brandId, loginId: row.id, provider: id }, 'platform login failed');
    return fail(`${p.name} did not finish the login. Connect again.`);
  }
  return `${channels}?login=${row.id}`;
}

async function authorized(tx: Tx, brandId: string, loginId: string, lock = false): Promise<{ provider: ProviderId; accounts: Account[] }> {
  if (!isUuid(loginId)) throw new NotFoundError('login', loginId);
  const q = tx.select({ sealed: platformLogins.sealed, provider: platformLogins.provider }).from(platformLogins)
    .where(and(eq(platformLogins.id, loginId), eq(platformLogins.brandId, brandId), eq(platformLogins.status, 'authorized'), gt(platformLogins.expiresAt, new Date())));
  const [row] = await (lock ? q.for('update') : q);
  if (!row?.sealed) throw new NotFoundError('login', loginId);
  return { provider: row.provider, accounts: JSON.parse(open(row.sealed, aad(loginId))) };
}

/** Whether another brand of the tenant is connected to this account. Only yes or no: the function sees past the brand, the person may not. */
const connectedElsewhere = async (tx: Tx, brandId: string, platform: string, externalId: string): Promise<boolean> =>
  !!(await tx.execute<{ yes: boolean }>(sql`select tenant_account_elsewhere(${brandId}::uuid, ${platform}, ${externalId}) as yes`)).rows[0]?.yes;

/** The accounts a finished login may post to, for the picker: no tokens. */
export async function loginAccounts(tx: Tx, brandId: string, loginId: string): Promise<z.infer<typeof C.PlatformLogin>> {
  const { provider, accounts } = await authorized(tx, brandId, loginId);
  const channels = await listChannels(tx, brandId);
  const out = [];
  for (const a of accounts) {
    const { own, manual } = matchAccount(channels, a.platform, a.externalId, a.name);
    out.push({
      id: a.externalId, name: a.name, link: a.link, connected: own?.status === 'connected', replaces: manual?.accountName ?? null,
      endsElsewhere: provider === 'x' && (await connectedElsewhere(tx, brandId, a.platform, a.externalId)),
    });
  }
  return { provider, name: providerOf(provider).name, accounts: out };
}

/** One channel per ticked account, made or reconnected with its login; then the login is used up. */
export async function addAccounts(tx: Tx, brandId: string, loginId: string, ids: string[]): Promise<Channel[]> {
  const { provider, accounts } = await authorized(tx, brandId, loginId, true);
  const byId = new Map(accounts.map((a) => [a.externalId, a]));
  const missing = ids.filter((x) => !byId.has(x));
  if (missing.length) throw new ValidationError(`This login did not grant: ${missing.join(', ')}`);
  const out: Channel[] = [];
  for (const x of new Set(ids)) out.push(await connectAccount(tx, brandId, { ...byId.get(x)!, connector: provider, through: providerOf(provider).name }));
  await tx.update(platformLogins).set({ status: 'used', sealed: null }).where(and(eq(platformLogins.id, loginId), eq(platformLogins.brandId, brandId)));
  return out;
}
