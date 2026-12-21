// The unsubscribe link in every journey email: a signed token naming the tenant, brand and contact (never an address), so a link
// cannot be forged for another contact and opens with no sign-in.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config.ts';

const key = () => config.BETTER_AUTH_SECRET ?? 'development-only-unsubscribe-key-not-for-production';
const sign = (payload: string) => createHmac('sha256', key()).update(`unsubscribe:${payload}`).digest('base64url');

export type UnsubscribeClaims = { tenantId: string; brandId: string; contactId: string; journeyId: string };

export function unsubscribeToken(c: UnsubscribeClaims): string {
  const payload = Buffer.from(JSON.stringify([c.tenantId, c.brandId, c.journeyId, c.contactId])).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** The claims of a token this server signed, or null for anything else. */
export function readUnsubscribeToken(token: string): UnsubscribeClaims | null {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return null;
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const [tenantId, brandId, journeyId, contactId] = JSON.parse(Buffer.from(payload, 'base64url').toString()) as string[];
    if ([tenantId, brandId, journeyId, contactId].some((v) => typeof v !== 'string' || !v)) return null;
    return { tenantId: tenantId!, brandId: brandId!, journeyId: journeyId!, contactId: contactId! };
  } catch {
    return null;
  }
}

export const unsubscribeUrl = (token: string): string => `${config.PUBLIC_URL ?? `http://localhost:${config.PORT}`}/api/unsubscribe/${token}`;
