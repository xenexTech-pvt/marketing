import { describe, expect, it } from 'vitest';
import { EXPIRING_DAYS, rightsOf } from './rights.ts';

const NOW = new Date('2026-12-15T10:00:00Z');
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

describe('rightsOf', () => {
  it('is ok with a licence and no end', () => {
    expect(rightsOf({ licence: 'Owned by the brand' }, NOW)).toMatchObject({ state: 'ok', blocked: false, reason: null, expiresAt: null, daysLeft: null });
  });

  it('is missing, and blocked, without a licence or with a blank one', () => {
    expect(rightsOf({}, NOW)).toMatchObject({ state: 'missing', blocked: true });
    expect(rightsOf({ licence: '   ', owner: 'Anita' }, NOW)).toMatchObject({ state: 'missing', blocked: true });
  });

  it('is expiring but still usable within the window, ok beyond it', () => {
    const soon = rightsOf({ licence: 'L', expiresAt: days(18) }, NOW);
    expect(soon).toMatchObject({ state: 'expiring', blocked: false, daysLeft: 18 });
    expect(soon.reason).toMatch(/ends on 2027-01-02/);
    expect(rightsOf({ licence: 'L', expiresAt: days(EXPIRING_DAYS) }, NOW).state).toBe('expiring');
    expect(rightsOf({ licence: 'L', expiresAt: days(EXPIRING_DAYS + 1) }, NOW).state).toBe('ok');
  });

  it('is expired and blocked from the instant the licence ends, and for an end that cannot be read', () => {
    expect(rightsOf({ licence: 'L', expiresAt: days(0) }, NOW)).toMatchObject({ state: 'expired', blocked: true });
    expect(rightsOf({ licence: 'L', expiresAt: days(-1) }, NOW)).toMatchObject({ state: 'expired', blocked: true });
    expect(rightsOf({ licence: 'L', expiresAt: 'next spring' }, NOW)).toMatchObject({ state: 'expired', blocked: true, expiresAt: null });
  });

  it('blocks a photo of people until a release is recorded, even with a licence', () => {
    expect(rightsOf({ licence: 'L', modelRelease: false }, NOW)).toMatchObject({ state: 'no_consent', blocked: true });
    expect(rightsOf({ licence: 'L', modelRelease: true }, NOW).state).toBe('ok');
  });

  it('puts the missing licence first, then consent, then expiry', () => {
    expect(rightsOf({ modelRelease: false, expiresAt: days(-5) }, NOW).state).toBe('missing');
    expect(rightsOf({ licence: 'L', modelRelease: false, expiresAt: days(-5) }, NOW).state).toBe('no_consent');
  });
});
