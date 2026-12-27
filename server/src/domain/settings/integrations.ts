import { and, eq } from 'drizzle-orm';
import { providerConfigured, providerKeyName, providerNames } from '../../ai/index.ts';
import { config } from '../../config.ts';
import { integrationChecks } from '../../db/schema/settings.ts';
import type { Tx } from '../../db/tenant.ts';
import { isUuid } from '../../db/tenant.ts';
import { NotFoundError } from '../../http/errors.ts';
import { bucketReachable } from '../../storage/index.ts';
import { audit } from '../audit/index.ts';
import { getChannel, listChannels, metaTokenInfo, platformApps, testChannel } from '../publish/index.ts';
import { currentActor } from '../../auth/context.ts';

export type Status = 'connected' | 'untested' | 'needs_attention' | 'not_configured' | 'not_built' | 'disabled';
export type Integration = {
  key: string; group: 'publish' | 'insights' | 'storage' | 'models' | 'planned'; name: string; detail: string; status: Status;
  lastCheckedAt: Date | null; lastCheckMessage: string | null; expiresAt: Date | null; scopes: string[] | null; canTest: boolean; needsOauth: boolean; channelId: string | null;
};
export type CheckResult = { ok: boolean; message: string; expiresAt?: Date | null; scopes?: string[] | null };

/** The checks "Test connection" runs. Each reads or counts something and sends nothing; tests swap them for fakes. */
export const checkers = {
  channel: (tx: Tx, brandId: string, channelId: string): Promise<CheckResult> => testChannel(tx, brandId, channelId),
  /** What Meta says about a channel's login: the date it ends (null: no end) and its permissions. Null when it could not be read. Tests replace it. */
  metaToken: (tx: Tx, brandId: string, channelId: string): Promise<{ expiresAt: Date | null; scopes: string[] } | null> => metaTokenInfo(tx, brandId, channelId),
  storage: async (): Promise<CheckResult> => ((await bucketReachable()) ? { ok: true, message: 'The storage bucket answered' } : { ok: false, message: 'The storage bucket did not answer' }),
};

const META = ['META_APP_ID', 'META_APP_SECRET', 'META_CONFIG_ID', 'PUBLIC_URL', 'SECRETS_KEY'] as const;
const missingMeta = () => META.filter((k) => !config[k]);

const PROVIDER_USE: Record<string, string> = {
  anthropic: 'Text models', openrouter: 'Text and picture models', deepseek: 'Text models', openai: 'Picture models', serper: 'Web and Maps search for competitor discovery',
};
const PLATFORM: Record<string, string> = { facebook: 'Facebook Page', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X', threads: 'Threads' };

const providerOf = (key: string) => (key.startsWith('provider:') ? key.slice('provider:'.length) : null);
const isProvider = (p: string | null): p is string => p !== null && (providerNames as string[]).includes(p);

async function lastChecks(tx: Tx, brandId: string) {
  const rows = await tx.select().from(integrationChecks).where(eq(integrationChecks.brandId, brandId));
  return new Map(rows.map((r) => [r.key, r]));
}

export async function integrationList(tx: Tx, brandId: string): Promise<Integration[]> {
  const checks = await lastChecks(tx, brandId);
  const last = (key: string) => checks.get(key);
  const base = (key: string, group: Integration['group'], name: string, detail: string, status: Status, o: Partial<Integration> = {}): Integration => {
    const c = last(key);
    return { key, group, name, detail, status, lastCheckedAt: c?.checkedAt ?? null, lastCheckMessage: c?.message ?? null, expiresAt: c?.expiresAt ?? null, scopes: c?.scopes ?? null, canTest: false, needsOauth: false, channelId: null, ...o };
  };
  /** A set-up connection: its last test decides the status, and no test means untested. */
  const tested = (key: string): Status => (last(key) ? (last(key)!.ok ? 'connected' : 'needs_attention') : 'untested');

  const out: Integration[] = [];
  for (const c of await listChannels(tx, brandId)) {
    const key = `channel:${c.id}`;
    const status: Status = c.status === 'disabled' ? 'disabled' : c.status === 'needs_reconnect' ? 'needs_attention' : c.mode === 'manual' ? 'connected' : tested(key) === 'needs_attention' ? 'needs_attention' : 'connected';
    out.push(base(key, 'publish', `${PLATFORM[c.platform] ?? c.platform} · ${c.accountName}`,
      c.mode === 'manual' ? 'Manual channel: you post by hand from a package' : `Connected through ${c.connector === 'meta' ? 'Meta login' : c.connector}`,
      status, { canTest: true, needsOauth: c.mode === 'api', channelId: c.id, lastCheckedAt: last(key)?.checkedAt ?? c.lastVerifiedAt }));
  }
  const miss = missingMeta();
  out.push(base('meta-app', 'publish', 'Meta app (Facebook and Instagram login)',
    miss.length ? `Missing on the server: ${miss.join(', ')}` : 'All five Meta settings are set; accounts connect on the Channels screen',
    miss.length ? 'not_configured' : tested('meta-app'), { canTest: !miss.length, needsOauth: true }));
  for (const p of platformApps()) {
    out.push(base(`app:${p.id}`, 'publish', `${p.name} app`, p.missing.length ? `Missing on the server: ${p.missing.join(', ')}` : 'Its settings are set; accounts connect on the Channels screen', p.missing.length ? 'not_configured' : 'connected', { needsOauth: !p.missing.length }));
  }
  out.push(base('meta-insights', 'insights', 'Meta insights', 'Post results from Meta: the Results module is not built yet', 'not_built'));
  out.push(base('storage', 'storage', 'File storage (S3)', 'Where uploads, pictures and renders are kept', tested('storage'), { canTest: true }));
  for (const p of providerNames) {
    const key = `provider:${p}`;
    const has = providerConfigured(p);
    out.push(base(key, 'models', p, `${PROVIDER_USE[p]}. Key ${has ? 'present' : 'missing'} (${providerKeyName(p)})`, has ? tested(key) : 'not_configured', { canTest: has }));
  }
  out.push(base('planned:google-business', 'planned', 'Google Business Profile', 'Connecting takes an OAuth login. Not built', 'not_built', { needsOauth: true }));
  out.push(base('planned:whatsapp', 'planned', 'WhatsApp Business', 'Connecting takes an OAuth login. Not built', 'not_built', { needsOauth: true }));
  return out;
}

/** Runs the check behind `key`, stores it as the connection's last check and audits it. NotFoundError for a key that is not one of this brand's connections. */
export async function testIntegration(tx: Tx, brandId: string, key: string) {
  let result: CheckResult;
  if (key.startsWith('channel:')) {
    const id = key.slice('channel:'.length);
    if (!isUuid(id)) throw new NotFoundError('channel', id);
    await getChannel(tx, brandId, id); // 404 and a denied event for another brand's channel
    result = await checkers.channel(tx, brandId, id);
    if (result.ok && (await getChannel(tx, brandId, id)).connector === 'meta') {
      const info = await checkers.metaToken(tx, brandId, id);
      if (info) {
        const soon = info.expiresAt && info.expiresAt.getTime() - Date.now() < 7 * 86_400_000;
        result = { ...result, ...info, ok: !soon, message: soon ? `The login ends ${info.expiresAt!.toISOString().slice(0, 10)}: reconnect it on the Channels screen` : result.message };
      }
    }
  } else if (key === 'meta-app') {
    const miss = missingMeta();
    result = miss.length ? { ok: false, message: `Missing on the server: ${miss.join(', ')}` } : { ok: true, message: 'All five Meta settings are set (no call to Meta was made)' };
  } else if (key === 'storage') {
    result = await checkers.storage();
  } else if (isProvider(providerOf(key))) {
    const p = providerOf(key)!;
    result = providerConfigured(p) ? { ok: true, message: 'The key is present (no call was made, so nothing was spent)' } : { ok: false, message: `The key is missing: set ${providerKeyName(p)} on the server` };
  } else {
    throw new NotFoundError('integration', key);
  }
  const checkedAt = new Date();
  const extra = { expiresAt: result.expiresAt ?? null, scopes: result.scopes ?? null };
  await tx.insert(integrationChecks).values({ brandId, key, ok: result.ok, message: result.message, checkedAt, ...extra })
    .onConflictDoUpdate({ target: [integrationChecks.brandId, integrationChecks.key], set: { ok: result.ok, message: result.message, checkedAt, ...extra } });
  await audit(tx, { brandId, actor: currentActor(), action: 'settings.integration.test', objectType: 'integration', objectId: key, result: result.ok ? 'ok' : 'failed', reason: result.message });
  return { key, ok: result.ok, message: result.message, checkedAt, ...extra };
}
