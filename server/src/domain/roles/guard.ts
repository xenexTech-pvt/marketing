import { and, eq, sql } from 'drizzle-orm';
import { aiRoleSettings } from '../../db/schema/roles.ts';
import { aiRoleBudgets } from '../../db/schema/platform.ts';
import type { Tx } from '../../db/tenant.ts';
import { BudgetError, HttpError } from '../../http/errors.ts';
import { assertNotPaused } from '../controls/index.ts';
import { roleOf } from './catalog.ts';

/** A call refused because its role is switched off for the brand. Retryable: switch the role on, then retry the run. */
export class RoleOffError extends HttpError {
  constructor(name: string) {
    super(409, 'role_off', `The ${name} role is switched off for this brand. Switch it on under AI roles, then retry.`);
  }
}

/** Throws RoleOffError when the brand switched off the role that makes calls of this run type. Call inside the brand's transaction. */
export async function assertRoleOn(tx: Tx, brandId: string, runType: string): Promise<void> {
  const role = roleOf(runType);
  if (!role) return;
  const [row] = await tx
    .select({ enabled: aiRoleSettings.enabled }).from(aiRoleSettings)
    .where(and(eq(aiRoleSettings.brandId, brandId), eq(aiRoleSettings.role, role.key)));
  if (row && !row.enabled) throw new RoleOffError(role.name);
}

/** The role's NPR spent this month across the tenant, and its cap when the Owner set one. */
export async function roleSpend(tx: Tx, runTypes: string[], role: string): Promise<{ spentNpr: string; capNpr: string | null }> {
  const [b] = await tx.select({ cap: aiRoleBudgets.monthlyCapNpr }).from(aiRoleBudgets).where(eq(aiRoleBudgets.role, role as never));
  const { rows } = await tx.execute<{ npr: string }>(sql`select tenant_month_cost_npr_by(${sql`array[${sql.join(runTypes.map((r) => sql`${r}`), sql`, `)}]::text[]`})::numeric(14,2)::text as npr`);
  return { spentNpr: rows[0]!.npr, capNpr: b?.cap ?? null };
}

/** Throws BudgetError (402, retryable next month or after the Owner raises it) when the role's monthly cap cannot hold the estimate. */
export async function assertRoleBudget(tx: Tx, runType: string, estimateNpr: string): Promise<void> {
  const role = roleOf(runType);
  if (!role) return;
  const { spentNpr, capNpr } = await roleSpend(tx, role.runTypes, role.key);
  if (capNpr !== null && Number(spentNpr) + Number(estimateNpr) > Number(capNpr))
    throw new BudgetError(`This call may cost NPR ${estimateNpr}; the ${role.name} role's monthly budget of NPR ${capNpr} has NPR ${Math.max(0, Number(capNpr) - Number(spentNpr)).toFixed(2)} left`);
}

/**
 * What every model, picture and search call asks before it reserves cost, inside the brand's transaction: the emergency
 * pause, the brand's switch for the role, and (when the estimate is known) the role's monthly budget.
 */
export async function assertAiAllowed(tx: Tx, brandId: string, runType: string, estimateNpr?: string): Promise<void> {
  await assertNotPaused(tx);
  await assertRoleOn(tx, brandId, runType);
  if (estimateNpr !== undefined) await assertRoleBudget(tx, runType, estimateNpr);
}
