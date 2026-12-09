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
