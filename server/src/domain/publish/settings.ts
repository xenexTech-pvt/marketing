import { eq } from 'drizzle-orm';
import { publishSettings } from '../../db/schema/publish.ts';
import type { Tx } from '../../db/tenant.ts';
import { ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { currentActor } from '../../auth/context.ts';

/** A post may go out from windowStart:00 up to, not including, windowEnd:00, in the brand's timezone. */
export type PublishSettings = {
  windowStart: number; windowEnd: number; maxAttempts: number;
  /** Minutes kept between any two posts of the brand; 0 is off. */
  minSpacingMinutes: number;
  /** Weekdays, 0 Sunday to 6 Saturday in the brand's timezone, when nothing may be scheduled. */
  quietDays: number[];
  /** Pause all: nothing is sent while true. */
  paused: boolean;
};

const DEFAULTS: PublishSettings = { windowStart: 7, windowEnd: 21, maxAttempts: 3, minSpacingMinutes: 60, quietDays: [], paused: false };

export async function getSettings(tx: Tx, brandId: string): Promise<PublishSettings> {
  const [r] = await tx.select().from(publishSettings).where(eq(publishSettings.brandId, brandId));
  return r
    ? { windowStart: r.windowStart, windowEnd: r.windowEnd, maxAttempts: r.maxAttempts, minSpacingMinutes: r.minSpacingMinutes, quietDays: [...r.quietDays].sort((a, b) => a - b), paused: r.paused }
    : { ...DEFAULTS };
}

/** The editable settings. A field left out keeps its value, so a caller that predates a setting still works; `paused` has its own call. */
export type PublishSettingsInput = Pick<PublishSettings, 'windowStart' | 'windowEnd' | 'maxAttempts'> & Partial<Pick<PublishSettings, 'minSpacingMinutes' | 'quietDays'>>;

export async function setSettings(tx: Tx, brandId: string, input: PublishSettingsInput): Promise<PublishSettings> {
  const current = await getSettings(tx, brandId);
  const s = { ...current, ...input };
  const int = (n: unknown, lo: number, hi: number) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  if (!int(s.windowStart, 0, 23) || !int(s.windowEnd, 1, 24)) throw new ValidationError('windowStart is an hour 0 to 23 and windowEnd 1 to 24');
  if (s.windowStart >= s.windowEnd) throw new ValidationError('The publishing window must start before it ends');
  if (!int(s.maxAttempts, 1, 5)) throw new ValidationError('maxAttempts is 1 to 5');
  if (!int(s.minSpacingMinutes, 0, 720)) throw new ValidationError('minSpacingMinutes is 0 to 720');
  if (!Array.isArray(s.quietDays) || s.quietDays.some((d) => !int(d, 0, 6))) throw new ValidationError('quietDays are weekdays 0 (Sunday) to 6 (Saturday)');
  if (new Set(s.quietDays).size >= 7) throw new ValidationError('Every day cannot be a quiet day: use Pause all instead');
  const v = { windowStart: s.windowStart, windowEnd: s.windowEnd, maxAttempts: s.maxAttempts, minSpacingMinutes: s.minSpacingMinutes, quietDays: [...new Set(s.quietDays)].sort((a, b) => a - b) };
  await tx.insert(publishSettings).values({ brandId, ...v }).onConflictDoUpdate({ target: publishSettings.brandId, set: v });
  await audit(tx, { brandId, actor: currentActor(), action: 'publish.settings.set', objectType: 'publish_settings', objectId: brandId, result: 'ok' });
  return getSettings(tx, brandId);
}

/** Pause all, or resume. Nothing is sent while paused; the audit log records who and when. */
export async function setPaused(tx: Tx, brandId: string, paused: boolean): Promise<PublishSettings> {
  await tx.insert(publishSettings).values({ brandId, paused }).onConflictDoUpdate({ target: publishSettings.brandId, set: { paused } });
  await audit(tx, { brandId, actor: currentActor(), action: paused ? 'publish.pause' : 'publish.resume', objectType: 'publish_settings', objectId: brandId, result: 'ok' });
  return getSettings(tx, brandId);
}
