// What an asset's rights record says today. Studio, Approve, Readiness and the library all read it here,
// so a licence that has run out blocks every one of them the same way.
import type { AssetRights } from '../../db/schema/knowledge.ts';

export const EXPIRING_DAYS = 30;
const DAY = 86_400_000;

/**
 * ok: usable. expiring: usable, but the licence ends within EXPIRING_DAYS.
 * Blocked: missing (no licence on file), no_consent (a photo of people with no release or proof), expired.
 */
export type RightsState = 'ok' | 'expiring' | 'missing' | 'no_consent' | 'expired';

export type RightsView = {
  state: RightsState;
  /** True when no post may use the asset. */
  blocked: boolean;
  /** Why it is blocked or about to be, in plain words; null when ok. */
  reason: string | null;
  /** The licence's end as an ISO instant, or null when it has none. An unreadable one counts as passed. */
  expiresAt: string | null;
  daysLeft: number | null;
};

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The end of the licence: null when none is set, NaN when it is set but cannot be read. */
function endOf(r: AssetRights): number | null {
  const raw = text(r.expiresAt);
  return raw ? Date.parse(raw) : null;
}

export function rightsOf(r: AssetRights, now: Date = new Date()): RightsView {
  const end = endOf(r);
  const iso = end !== null && !Number.isNaN(end) ? new Date(end).toISOString() : null;
  const blocked = (state: RightsState, reason: string): RightsView => ({ state, blocked: true, reason, expiresAt: iso, daysLeft: null });
  if (!text(r.licence)) return blocked('missing', 'No licence is on file');
  // A photo of people needs the person's release, which attaching the consent proof records.
  if (r.modelRelease === false) return blocked('no_consent', 'The people shown have not given consent');
  if (end !== null && !(end > now.getTime())) {
    return blocked('expired', iso ? `The licence ended on ${iso.slice(0, 10)}` : 'The licence end date cannot be read');
  }
  if (end !== null && end - now.getTime() <= EXPIRING_DAYS * DAY) {
    const daysLeft = Math.max(0, Math.ceil((end - now.getTime()) / DAY));
    return { state: 'expiring', blocked: false, reason: `The licence ends on ${iso!.slice(0, 10)}`, expiresAt: iso, daysLeft };
  }
  return { state: 'ok', blocked: false, reason: null, expiresAt: iso, daysLeft: end === null ? null : Math.ceil((end - now.getTime()) / DAY) };
}
