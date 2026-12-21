// Facebook Login for Business: one login row per attempt, Meta's dialog, the callback that swaps the code for the granted
// Pages and their tokens, and the picker that turns the ticked ones into API channels. The user token is used once and
// dropped; Page tokens stay sealed, in the login until it is used and then in channel_secrets.
import { randomBytes } from 'node:crypto';
import type { z } from '@hono/zod-openapi';
import { and, eq, gt, isNotNull, lt } from 'drizzle-orm';
import { config } from '../../../config.ts';
import type * as C from '../../../contracts/publish.ts';
import { metaLogins, publishChannels } from '../../../db/schema/publish.ts';
import { isUuid, withBrand, withTenant, type Tx } from '../../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../../http/errors.ts';
import { logger } from '../../../log.ts';
import { open, seal } from '../../../secrets.ts';
import { foldText } from '../../../text/normalise.ts';
import { audit } from '../../audit/index.ts';
import { listBrands } from '../../brands/index.ts';
import { saveChannelSecret } from '../channel-secrets.ts';
import { listChannels, safeLink, type Channel } from '../channels.ts';
import { graph, GRAPH_VERSION } from '../connectors/graph.ts';
import { ConnectorError } from '../connectors/types.ts';
import { metaReady } from './ready.ts';
import { currentActor } from '../../../auth/context.ts';

const TTL = 15 * 60_000;
const FIELDS = 'id,name,link,access_token,instagram_business_account{id,username}';
const BAD_STATE = 'This is not a Facebook login started in Prachaar. Start again from the Channels screen.';

/** A granted Page as sealed in its login. */
type Page = { id: string; name: string; link: string | null; token: string; instagram: { id: string; username: string } | null };

const aad = (loginId: string) => `meta-login:${loginId}`;
const site = () => config.PUBLIC_URL!.replace(/\/+$/, '');
const redirectUri = () => `${site()}/api/publish/meta/callback`;

/** The brand's logins past their time drop their sealed Page tokens and can no longer be used. */
const clearExpired = (tx: Tx, brandId: string) =>
  tx.update(metaLogins).set({ status: 'used', sealed: null })
    .where(and(eq(metaLogins.brandId, brandId), isNotNull(metaLogins.sealed), lt(metaLogins.expiresAt, new Date())));

/** Every brand's expired logins, cleared; the every-minute check runs it. One brand failing never stops the others. */
export async function clearExpiredLogins(): Promise<void> {
  for (const b of await withTenant(listBrands)) {
    await withBrand(b.id, (tx) => clearExpired(tx, b.id)).catch((err) => logger.error({ err, brandId: b.id }, 'publish: clearing expired Meta logins failed for one brand'));
  }
}

/** A pending login and Meta's dialog for it. MetaUnavailable (503) without the Meta settings. */
export async function startLogin(tx: Tx, brandId: string): Promise<{ url: string }> {
  metaReady();
  await clearExpired(tx, brandId);
  const nonce = randomBytes(32).toString('hex');
  await tx.insert(metaLogins).values({ brandId, nonce, expiresAt: new Date(Date.now() + TTL) });
  const q = new URLSearchParams({ client_id: config.META_APP_ID!, redirect_uri: redirectUri(), state: `${brandId}.${nonce}`, response_type: 'code', config_id: config.META_CONFIG_ID! });
  return { url: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${q}` };
}

/**
 * Meta's redirect: the URL to send the browser on to, the picker (?meta=<id>) or the reason it failed (?meta_error=).
 * The login is claimed (pending → used) before Meta is called, so a reload or a second callback finds nothing to
 * authorize. ValidationError for a state that is not one of ours or names no brand of the tenant.
 */
export async function finishLogin(q: { code?: string; state?: string; error?: string }): Promise<string> {
  metaReady();
  const [, brandId = '', nonce = ''] = /^([^.]+)\.([0-9a-f]{64})$/.exec(q.state ?? '') ?? [];
  if (!isUuid(brandId)) throw new ValidationError(BAD_STATE);
  const channels = `${site()}/app/b/${brandId}/publish/channels`;
  const fail = (why: string) => `${channels}?meta_error=${encodeURIComponent(why)}`;

  let id: string | undefined;
  try {
    id = await withBrand(brandId, async (tx) => {
      const [row] = await tx.update(metaLogins).set({ status: 'used' })
        .where(and(eq(metaLogins.brandId, brandId), eq(metaLogins.nonce, nonce), eq(metaLogins.status, 'pending'), gt(metaLogins.expiresAt, new Date())))
        .returning({ id: metaLogins.id });
      return row?.id;
    });
  } catch (e) {
    if (e instanceof NotFoundError) throw new ValidationError(BAD_STATE);
    throw e;
  }
  if (!id) return fail('This Facebook login expired or was already used. Connect again.');
  // Meta's own error text is not shown: anyone can put text in this URL.
  if (q.error || !q.code) return fail('The Facebook login was cancelled, or a permission was refused. Connect again.');

  try {
    const sealed = seal(JSON.stringify(await grantedPages(q.code)), aad(id));
    await withBrand(brandId, (tx) => tx.update(metaLogins).set({ status: 'authorized', sealed, expiresAt: new Date(Date.now() + TTL) })
      .where(and(eq(metaLogins.id, id), eq(metaLogins.brandId, brandId))));
  } catch (e) {
    if (e instanceof ConnectorError) return fail(`Facebook did not finish the login: ${e.message}`); // graph() keeps secrets out of it
    logger.error({ err: e, brandId, loginId: id }, 'Facebook login failed');
    return fail('Facebook did not finish the login. Connect again.');
  }
  return `${channels}?meta=${id}`;
}

/** The code → a user token → a long-lived one → every Page it was granted, with its token and Instagram account. */
async function grantedPages(code: string): Promise<Page[]> {
  const app = { client_id: config.META_APP_ID!, client_secret: config.META_APP_SECRET! };
  const tokenOf = (r: { access_token?: unknown }) => {
    if (typeof r?.access_token !== 'string') throw new ConnectorError('server', 'Meta answered without a token');
    return r.access_token;
  };
  const short = tokenOf(await graph('oauth/access_token', { token: '', params: { ...app, redirect_uri: redirectUri(), code } }));
  const user = tokenOf(await graph('oauth/access_token', { token: '', params: { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short } }));
  const pages: Page[] = [];
  let after: string | undefined;
  for (let n = 0; n < 50; n++) { // 50 × 100 Pages: a bound so a paging loop on Meta's side cannot hold the request
    const r = await graph('me/accounts', { token: user, params: { fields: FIELDS, limit: '100', ...(after && { after }) } });
    for (const p of Array.isArray(r.data) ? r.data : []) {
      if (typeof p?.id !== 'string' || typeof p.name !== 'string' || typeof p.access_token !== 'string') continue; // no token: it cannot post
      const ig = p.instagram_business_account;
      pages.push({
        id: p.id, name: p.name, link: typeof p.link === 'string' ? safeLink(p.link) : null, token: p.access_token,
        instagram: typeof ig?.id === 'string' && typeof ig.username === 'string' ? { id: ig.id, username: ig.username } : null,
      });
    }
    after = r.paging?.next && typeof r.paging.cursors?.after === 'string' ? r.paging.cursors.after : undefined;
    if (!after) break;
  }
  return pages;
}

/** The authorized, unexpired login's Pages; NotFoundError otherwise. lock holds the row until the transaction ends. */
async function authorizedPages(tx: Tx, brandId: string, id: string, lock = false): Promise<Page[]> {
  if (!isUuid(id)) throw new NotFoundError('meta login', id);
  const q = tx.select({ sealed: metaLogins.sealed }).from(metaLogins)
    .where(and(eq(metaLogins.id, id), eq(metaLogins.brandId, brandId), eq(metaLogins.status, 'authorized'), gt(metaLogins.expiresAt, new Date())));
  const [row] = await (lock ? q.for('update') : q);
  if (!row?.sealed) throw new NotFoundError('meta login', id);
  return JSON.parse(open(row.sealed, aad(id)));
}

/** A name as the takeover compares it: a hand-posted channel is often named @handle. */
const takeoverName = (s: string) => foldText(s.replace(/^@+/, ''));

/** The channel this account already is (by its Meta id), else the hand-posted one of the same name it takes over. */
const match = (channels: Channel[], platform: 'facebook' | 'instagram', externalId: string, name: string) => {
  const mine = channels.filter((c) => c.platform === platform);
  const own = mine.find((c) => c.externalId === externalId);
  return { own, manual: own ? undefined : mine.find((c) => c.connector === 'manual' && takeoverName(c.accountName) === takeoverName(name)) };
};

/** The login's Pages for the picker: no tokens. */
export async function loginPages(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.MetaLogin>> {
  const granted = await authorizedPages(tx, brandId, id);
  const channels = await listChannels(tx, brandId);
  const state = (platform: 'facebook' | 'instagram', externalId: string, name: string) => {
    const { own, manual } = match(channels, platform, externalId, name);
    return { connected: own?.status === 'connected', replaces: manual?.accountName ?? null };
  };
  return {
    pages: granted.map((p) => ({
      pageId: p.id, name: p.name, link: p.link, facebook: state('facebook', p.id, p.name),
      instagram: p.instagram && { ...p.instagram, ...state('instagram', p.instagram.id, p.instagram.username) },
    })),
  };
}

/** One channel per ticked id, made or reconnected with its Page's token; then the login is used up. */
export async function addMetaChannels(tx: Tx, brandId: string, id: string, pick: { facebook: string[]; instagram: string[] }): Promise<Channel[]> {
  const granted = await authorizedPages(tx, brandId, id, true);
  const facebook = new Map(granted.map((p) => [p.id, p]));
  const instagram = new Map(granted.flatMap((p) => (p.instagram ? [[p.instagram.id, { ...p.instagram, token: p.token }] as const] : [])));
  const missing = [...pick.facebook.filter((x) => !facebook.has(x)), ...pick.instagram.filter((x) => !instagram.has(x))];
  if (missing.length) throw new ValidationError(`This Facebook login did not grant: ${missing.join(', ')}`);

  const out: Channel[] = [];
  for (const p of new Set(pick.facebook)) {
    const page = facebook.get(p)!;
    out.push(await connect(tx, brandId, 'facebook', page.id, page.name, page.link, page.token));
  }
  for (const i of new Set(pick.instagram)) {
    const ig = instagram.get(i)!;
    out.push(await connect(tx, brandId, 'instagram', ig.id, ig.username, safeLink(`https://www.instagram.com/${encodeURIComponent(ig.username)}`), ig.token));
  }
  await tx.update(metaLogins).set({ status: 'used', sealed: null }).where(and(eq(metaLogins.id, id), eq(metaLogins.brandId, brandId)));
  return out;
}

async function connect(
  tx: Tx, brandId: string, platform: 'facebook' | 'instagram', externalId: string, name: string, link: string | null, token: string,
): Promise<Channel> {
  const channels = await listChannels(tx, brandId);
  const { own, manual } = match(channels, platform, externalId, name);
  const found = own ?? manual;
  // The exact comparison the channels_account unique index makes, so the owner is told which name clashes.
  if (channels.some((c) => c.platform === platform && c.accountName === name && c.id !== found?.id))
    throw new ConflictError(`Another ${platform} channel is already named ${name}: rename it, then add this ${platform === 'facebook' ? 'Page' : 'account'} again`);
  const v = { connector: 'meta', mode: 'api', externalId, accountName: name, accountUrl: link, status: 'connected', lastVerifiedAt: new Date() } as const;
  const [c] = found
    ? await tx.update(publishChannels).set(v).where(and(eq(publishChannels.id, found.id), eq(publishChannels.brandId, brandId))).returning()
    : await tx.insert(publishChannels).values({ brandId, platform, ...v }).returning();
  await saveChannelSecret(tx, brandId, c!.id, { token });
  await audit(tx, {
    brandId, actor: currentActor(), action: 'publish.channel.connect', objectType: 'channel', objectId: c!.id, result: 'ok',
    reason: `${platform} ${name} through Facebook Login${manual ? `, taking over the hand-posted channel ${manual.accountName}` : own ? ', reconnected' : ''}`,
  });
  return c!;
}
