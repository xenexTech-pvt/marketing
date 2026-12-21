import { eq } from 'drizzle-orm';
import { aiRoleBudgets } from '../../db/schema/platform.ts';
import type { Tx } from '../../db/tenant.ts';
import { ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { currentActor } from '../../auth/context.ts';
import type { AiRoleKey } from './catalog.ts';

/** Sets the role's monthly cap in NPR across the tenant, or clears it (null). Enforced in guard.assertRoleBudget before cost is reserved. */
export async function setBudget(tx: Tx, brandId: string, role: AiRoleKey, capNpr: string | null): Promise<void> {
  if (capNpr !== null && !/^\d{1,10}(\.\d{1,2})?$/.test(capNpr)) throw new ValidationError('A budget is an amount in NPR, such as 500 or 500.50');
  if (capNpr === null) await tx.delete(aiRoleBudgets).where(eq(aiRoleBudgets.role, role));
  else await tx.insert(aiRoleBudgets).values({ role, monthlyCapNpr: capNpr }).onConflictDoUpdate({ target: [aiRoleBudgets.tenantId, aiRoleBudgets.role], set: { monthlyCapNpr: capNpr, updatedAt: new Date() } });
  await audit(tx, { brandId, actor: currentActor(), action: 'ai_role.budget.set', objectType: 'ai_role', objectId: role, result: 'ok', reason: capNpr === null ? 'no role cap' : `NPR ${capNpr} a month` });
}
