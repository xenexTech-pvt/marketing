import { createRoute } from '@hono/zod-openapi';
import * as C from '../../contracts/roles.ts';
import { withBrand } from '../../db/tenant.ts';
import { BrandParams } from '../../http/brand.ts';
import { createRouter, errorResponse as E, json } from '../../http/router.ts';
import { DATA_RULES, MAX_PROMPT, ROLES, listRoles, promptVersions, rollbackPrompt, savePrompt, setBudget, setRole } from './index.ts';

const tags = ['roles'];
const wire = <T extends { createdAt: Date | null }>(v: T) => ({ ...v, createdAt: v.createdAt?.toISOString() ?? null });

export const routes = createRouter()
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/roles', tags, request: { params: BrandParams }, responses: { 200: json(C.AiRoles), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      return c.json(await withBrand(brandId, (tx) => listRoles(tx, brandId)), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'put', path: '/brands/{brandId}/roles', tags,
      request: { params: BrandParams, body: { required: true, content: { 'application/json': { schema: C.AiRoleSwitch } } } },
      responses: { 200: json(C.AiRoles), 400: E, 404: E },
    }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { role, enabled } = c.req.valid('json');
      return c.json(await withBrand(brandId, async (tx) => (await setRole(tx, brandId, role, enabled), listRoles(tx, brandId))), 200);
    },
  )
  .openapi(
    createRoute({ method: 'get', path: '/brands/{brandId}/roles/prompts', tags, request: { params: BrandParams }, responses: { 200: json(C.RolePrompts), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const roles = await withBrand(brandId, async (tx) => Promise.all(ROLES.map(async (r) => ({ role: r.key, name: r.name, versions: await promptVersions(tx, r.key) }))));
      return c.json({ rules: DATA_RULES, maxLength: MAX_PROMPT, roles: roles.map((r) => ({ ...r, versions: r.versions.map(wire) })) }, 200);
    },
  )
  .openapi(
    createRoute({ method: 'put', path: '/brands/{brandId}/roles/prompt', tags, request: { params: BrandParams, body: { required: true, content: { 'application/json': { schema: C.PromptSave } } } }, responses: { 200: json(C.RolePromptVersions), 400: E, 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { role, system, note } = c.req.valid('json');
      return c.json({ role, versions: (await withBrand(brandId, (tx) => savePrompt(tx, brandId, role, system, note ?? null))).map(wire) }, 200);
    },
  )
  .openapi(
    createRoute({ method: 'post', path: '/brands/{brandId}/roles/prompt/rollback', tags, request: { params: BrandParams, body: { required: true, content: { 'application/json': { schema: C.PromptRollback } } } }, responses: { 200: json(C.RolePromptVersions), 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { role, version } = c.req.valid('json');
      return c.json({ role, versions: (await withBrand(brandId, (tx) => rollbackPrompt(tx, brandId, role, version))).map(wire) }, 200);
    },
  )
  .openapi(
    createRoute({ method: 'put', path: '/brands/{brandId}/roles/budget', tags, request: { params: BrandParams, body: { required: true, content: { 'application/json': { schema: C.AiRoleBudgetSet } } } }, responses: { 200: json(C.AiRoles), 400: E, 404: E } }),
    async (c) => {
      const { brandId } = c.req.valid('param');
      const { role, capNpr } = c.req.valid('json');
      return c.json(await withBrand(brandId, async (tx) => (await setBudget(tx, brandId, role, capNpr), listRoles(tx, brandId))), 200);
    },
  );
