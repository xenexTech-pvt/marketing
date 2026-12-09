import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from './config.ts';

function key(): Buffer {
  if (!config.SECRETS_KEY) throw new Error('SECRETS_KEY is not set');
  return Buffer.from(config.SECRETS_KEY, 'base64');
}

const TAG = 16; // pinned: unpinned, GCM accepts a shorter tag and checks only that many bytes

/** AES-256-GCM: `v1.<iv>.<tag>.<ciphertext>`, base64url. `aad` binds the secret to what it belongs to. */
export function seal(plaintext: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv, { authTagLength: TAG });
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

/** Throws on a wrong key, a wrong `aad`, any changed byte, or a tag that is not 16 bytes. */
export function open(sealed: string, aad: string): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('not a sealed secret');
  const t = Buffer.from(tag, 'base64url');
  if (t.length !== TAG) throw new Error('not a sealed secret');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'), { authTagLength: TAG });
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(t);
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}
