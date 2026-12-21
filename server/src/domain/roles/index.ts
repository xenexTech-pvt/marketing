// AI roles: the named roles the product's model calls belong to, what each does, what it spent this month, and a
// per-brand switch. ai.extract, ai.generateImages and search call assertRoleOn before they reserve any cost.
import { eq, sql } from 'drizzle-orm';
import { config } from '../../config.ts';
import { aiRoleSettings } from '../../db/schema/roles.ts';
import type { Tx } from '../../db/tenant.ts';
import { audit } from '../audit/index.ts';
import { modelEntry } from '../../ai/registry.ts';
import { ROLES, roleOf, type AiRoleKey } from './catalog.ts';
import { currentActor } from '../../auth/context.ts';
import { roleSpend } from './guard.ts';
import { activePrompt } from './prompts.ts';

export { routes } from './routes.ts';
export { ROLES, roleOf, type AiRoleKey } from './catalog.ts';
export { assertRoleOn, assertAiAllowed, assertRoleBudget, RoleOffError } from './guard.ts';
export { setBudget } from './budgets.ts';
export { rolePrompt, promptVersions, savePrompt, rollbackPrompt, activePrompt, DATA_RULES, MAX_PROMPT } from './prompts.ts';

export async function setRole(tx: Tx, brandId: string, role: AiRoleKey, enabled: boolean): Promise<void> {
  await tx
    .insert(aiRoleSettings).values({ brandId, role, enabled })
    .onConflictDoUpdate({ target: [aiRoleSettings.brandId, aiRoleSettings.role], set: { enabled, updatedAt: new Date() } });
  await audit(tx, { brandId, actor: currentActor(), action: enabled ? 'ai_role.enable' : 'ai_role.disable', objectType: 'ai_role', objectId: role, result: 'ok' });
}

const modelName = (kind: 'text' | 'image'): string | null => {
  if (kind === 'image') return config.IMAGE_MODEL ?? null;
  return modelEntry(config.AI_MODEL).modelId;
};

export async function listRoles(tx: Tx, brandId: string) {
  const settings = await tx.select().from(aiRoleSettings).where(eq(aiRoleSettings.brandId, brandId));
  const { rows } = await tx.execute<{ run_type: string; calls: number; usd: string; npr: string }>(sql`
    select run_type, count(*)::int as calls, coalesce(sum(cost_usd), 0)::numeric(14,4)::text as usd, coalesce(sum(cost_npr), 0)::numeric(14,2)::text as npr
    from cost_events
    where brand_id = ${brandId} and created_at >= date_trunc('month', now(), 'UTC')
    group by run_type`);
  const roles = await Promise.all(ROLES.map(async (r) => {
    const mine = rows.filter((x) => roleOf(x.run_type)?.key === r.key);
    const cents = (f: 'usd' | 'npr', places: number) => (mine.reduce((t, x) => t + Math.round(Number(x[f]) * 10 ** places), 0) / 10 ** places).toFixed(places);
    return {
      key: r.key, name: r.name, purpose: r.purpose, excludes: r.excludes, allowedActions: r.allowedActions,
      model: modelName(r.kind), inUse: r.runTypes.length > 0,
      enabled: settings.find((s) => s.role === r.key)?.enabled ?? true,
      calls: mine.reduce((t, x) => t + x.calls, 0),
      spend: { usd: cents('usd', 4), npr: cents('npr', 2) },
      budget: await roleSpend(tx, r.runTypes, r.key).then((b) => ({ capNpr: b.capNpr, spentNpr: b.spentNpr })),
      promptVersion: (await activePrompt(tx, r.key)).version,
    };
  }));
  return { month: new Date().toISOString().slice(0, 7), roles };
}
