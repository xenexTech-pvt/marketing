// The secrets vault view: which server secrets exist, where each is used, whether it is set and when the Owner last rotated it.
// A value is never read out of here, returned or logged: only whether `config` holds one.
import { config } from '../../config.ts';
import { secretRotations } from '../../db/schema/platform.ts';
import type { Tx } from '../../db/tenant.ts';
import { NotFoundError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { currentActor } from '../../auth/context.ts';

const SECRETS = [
  { name: 'ANTHROPIC_API_KEY', group: 'Models', usedBy: 'Claude text models' },
  { name: 'OPENROUTER_API_KEY', group: 'Models', usedBy: 'Text and picture models through OpenRouter' },
  { name: 'DEEPSEEK_API_KEY', group: 'Models', usedBy: 'DeepSeek text models' },
  { name: 'OPENAI_API_KEY', group: 'Models', usedBy: 'OpenAI picture models' },
  { name: 'SERPER_API_KEY', group: 'Search', usedBy: 'Web and Maps search for competitor discovery' },
  { name: 'META_APP_SECRET', group: 'Meta', usedBy: 'Facebook and Instagram login and token checks' },
  { name: 'TIKTOK_APP_SECRET', group: 'Platforms', usedBy: 'TikTok sign-in' },
  { name: 'LINKEDIN_CLIENT_SECRET', group: 'Platforms', usedBy: 'LinkedIn sign-in' },
  { name: 'YOUTUBE_CLIENT_SECRET', group: 'Platforms', usedBy: 'YouTube sign-in' },
  { name: 'X_CLIENT_SECRET', group: 'Platforms', usedBy: 'X sign-in' },
  { name: 'THREADS_APP_SECRET', group: 'Platforms', usedBy: 'Threads sign-in' },
  { name: 'SECRETS_KEY', group: 'Storage', usedBy: 'Seals channel logins at rest; changing it makes every stored login unreadable' },
  { name: 'S3_SECRET_ACCESS_KEY', group: 'Storage', usedBy: 'Uploads, pictures and renders in file storage' },
  { name: 'BETTER_AUTH_SECRET', group: 'Sign-in', usedBy: 'Signs sessions and invitation links' },
  { name: 'GOOGLE_CLIENT_SECRET', group: 'Sign-in', usedBy: 'Sign in with Google' },
] as const;

export type SecretRow = { name: string; group: string; usedBy: string; set: boolean; lastRotatedAt: Date | null; lastRotatedBy: string | null };

export async function secretList(tx: Tx): Promise<SecretRow[]> {
  const rot = await tx.select().from(secretRotations);
  return SECRETS.map((s) => {
    const r = rot.find((x) => x.name === s.name);
    return { ...s, set: Boolean((config as Record<string, unknown>)[s.name]), lastRotatedAt: r?.rotatedAt ?? null, lastRotatedBy: r?.rotatedBy ?? null };
  });
}

/** Records that the Owner rotated a secret on the server (the value is changed there, never here). NotFoundError for a name not in the list. */
export async function markRotated(tx: Tx, brandId: string, name: string): Promise<SecretRow[]> {
  if (!SECRETS.some((s) => s.name === name)) throw new NotFoundError('secret', name);
  const set = { rotatedAt: new Date(), rotatedBy: currentActor() };
  await tx.insert(secretRotations).values({ name, ...set }).onConflictDoUpdate({ target: [secretRotations.tenantId, secretRotations.name], set });
  await audit(tx, { brandId, actor: currentActor(), action: 'settings.secret.rotated', objectType: 'secret', objectId: name, result: 'ok' });
  return secretList(tx);
}
