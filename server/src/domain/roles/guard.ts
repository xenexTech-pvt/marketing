import { and, eq } from 'drizzle-orm';
import { aiRoleSettings } from '../../db/schema/roles.ts';
import type { Tx } from '../../db/tenant.ts';
import { HttpError } from '../../http/errors.ts';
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

