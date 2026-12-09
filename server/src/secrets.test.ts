import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from './config.ts';
import { open, seal } from './secrets.ts';

const key = () => randomBytes(32).toString('base64');
const original = config.SECRETS_KEY;

describe('secrets', () => {
  beforeEach(() => {
    config.SECRETS_KEY = key();
  });
  afterEach(() => {
    config.SECRETS_KEY = original;
  });

  it('round trips', () => {
    expect(open(seal('tok', 'a'), 'a')).toBe('tok');
  });

  it('starts with v1.', () => {
    expect(seal('tok', 'a').startsWith('v1.')).toBe(true);
  });

  it('two seals of the same text differ', () => {
    expect(seal('tok', 'a')).not.toBe(seal('tok', 'a'));
  });

  it('a wrong aad does not open', () => {
    expect(() => open(seal('t', 'a'), 'b')).toThrow();
  });

  it('a changed byte does not open', () => {
    const s = seal('tok', 'a');
    const i = s.length - 1;
    expect(() => open(s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A'), 'a')).toThrow();
  });

  it('a changed tag or IV does not open, nor a tag cut short', () => {
    const [v, iv, tag, ct] = seal('tok', 'a').split('.') as [string, string, string, string];
    const flip = (b64: string) => {
      const b = Buffer.from(b64, 'base64url');
      b[0]! ^= 1;
      return b.toString('base64url');
    };
    expect(() => open([v, iv, flip(tag), ct].join('.'), 'a')).toThrow();
    expect(() => open([v, flip(iv), tag, ct].join('.'), 'a')).toThrow();
    // The first 12 bytes of the right tag: GCM checks only as many bytes as it is given unless the length is pinned.
    expect(() => open([v, iv, Buffer.from(tag, 'base64url').subarray(0, 12).toString('base64url'), ct].join('.'), 'a')).toThrow();
  });

  it('a malformed sealed string does not open', () => {
    const s = seal('tok', 'a');
    for (const bad of ['', 'tok', 'v1', 'v1.a.b', `v2.${s.slice(3)}`, s.split('.').slice(0, 3).join('.')]) expect(() => open(bad, 'a'), bad).toThrow();
  });

  it('another key does not open', () => {
    const s = seal('tok', 'a');
    config.SECRETS_KEY = key();
    expect(() => open(s, 'a')).toThrow();
  });

  it('refuses without a key', () => {
    config.SECRETS_KEY = undefined;
    expect(() => seal('tok', 'a')).toThrow('SECRETS_KEY');
  });
});
