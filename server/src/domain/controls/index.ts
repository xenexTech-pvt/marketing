// The tenant's own switches: the emergency pause (no model call, search, picture or send starts while it is on) and the
// monthly AI cap (the Owner's value, else AI_MONTHLY_CAP_NPR). Both live in tenant_controls, one row per tenant.
import { sql } from 'drizzle-orm';
import { config } from '../../config.ts';
import { tenantControls } from '../../db/schema/platform.ts';
import type { Tx } from '../../db/tenant.ts';
import { HttpError, ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { currentActor } from '../../auth/context.ts';

/** A start refused because the Owner pressed Emergency pause. Retryable: resume, then retry the run. */
export class EmergencyPauseError extends HttpError {
  constructor() {
    super(409, 'emergency_pause', 'Emergency pause is on: no AI call or send starts until an Owner resumes it under Workflows.');
  }
}

export type Controls = { paused: boolean; pausedAt: Date | null; pausedBy: string | null; capNpr: string | null };

export async function controlsOf(tx: Tx): Promise<Controls> {
  const [r] = await tx.select().from(tenantControls);
  return { paused: r?.emergencyPaused ?? false, pausedAt: r?.pausedAt ?? null, pausedBy: r?.pausedBy ?? null, capNpr: r?.monthlyCapNpr ?? null };
}

/** Throws EmergencyPauseError while the tenant's emergency pause is on. Call inside the tenant's or brand's transaction. */
export async function assertNotPaused(tx: Tx): Promise<void> {
  if ((await controlsOf(tx)).paused) throw new EmergencyPauseError();
}

/** The tenant's monthly cap in NPR: the Owner's value when set, else the server's default. */
export async function monthlyCapNpr(tx: Tx): Promise<{ npr: string; source: 'owner' | 'server' }> {
  const { capNpr } = await controlsOf(tx);
  return capNpr === null ? { npr: config.AI_MONTHLY_CAP_NPR, source: 'server' } : { npr: capNpr, source: 'owner' };
}

/** Turns the emergency pause on or off for the tenant, with an audit row on `brandId`. Idempotent. */
export async function setEmergency(tx: Tx, brandId: string, paused: boolean): Promise<Controls> {
  const now = new Date();
  const set = paused ? { emergencyPaused: true, pausedAt: now, pausedBy: currentActor(), updatedAt: now } : { emergencyPaused: false, pausedAt: null, pausedBy: null, updatedAt: now };
  await tx.insert(tenantControls).values(set).onConflictDoUpdate({ target: tenantControls.tenantId, set });
  await audit(tx, { brandId, actor: currentActor(), action: paused ? 'platform.emergency_pause' : 'platform.emergency_resume', objectType: 'tenant', objectId: 'emergency', result: 'ok' });
  return controlsOf(tx);
}

/** Sets the tenant's monthly cap (NPR, a decimal string) or clears it back to the server default. Audited with the old and new value. */
export async function setMonthlyCap(tx: Tx, brandId: string, capNpr: string | null): Promise<void> {
  if (capNpr !== null && !/^\d{1,10}(\.\d{1,2})?$/.test(capNpr)) throw new ValidationError('The cap is an amount in NPR, such as 5000 or 5000.50');
  const before = await monthlyCapNpr(tx);
  await tx.insert(tenantControls).values({ monthlyCapNpr: capNpr }).onConflictDoUpdate({ target: tenantControls.tenantId, set: { monthlyCapNpr: capNpr, updatedAt: sql`now()` } });
  const after = await monthlyCapNpr(tx);
  await audit(tx, {
    brandId, actor: currentActor(), action: 'settings.cap.set', objectType: 'monthly_cap', objectId: 'tenant', result: 'ok',
    reason: `NPR ${before.npr} (${before.source}) to NPR ${after.npr} (${after.source})`,
  });
}
