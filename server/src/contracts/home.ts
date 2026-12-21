// Request and response schemas of GET /api/brands/{brandId}/home.
import { z } from '@hono/zod-openapi';
import { namedMoney } from './common.ts';

export const modules = ['publish', 'approve', 'studio', 'plan', 'research', 'brand'] as const;
export const urgencies = ['now', 'today', 'soon', 'later'] as const;

const iso = z.string().openapi({ example: '2026-11-27T06:00:00.000Z', description: 'ISO 8601 timestamp' });
const HomeMoney = namedMoney('HomeMoney');

export const Module = z.enum(modules).openapi('HomeModule', { description: 'The module that owns the item. `brand` is the knowledge module.' });
export const Urgency = z.enum(urgencies).openapi('HomeUrgency');

export const Item = z
  .object({
    kind: z.string().openapi({ description: 'What sort of thing it is, for example `publish_manual` or `facts_review`.' }),
    module: Module,
    title: z.string(),
    detail: z.string().openapi({ description: 'One plain sentence saying why it needs attention.' }),
    count: z.number().int().nullable().openapi({ description: 'How many things the item stands for; null for a single thing.' }),
    due: iso.nullable(),
    urgency: Urgency,
    href: z.string().openapi({ description: 'The app path that deals with it.' }),
  })
  .openapi('HomeItem');

const Kpis = z
  .object({
    approvals: z.object({ waiting: z.number().int(), expiringSoon: z.number().int().openapi({ description: 'Approved drafts whose approval ends within 24 hours.' }) }).nullable()
      .openapi({ description: 'Null when Approve did not answer.' }),
    leads: z.object({ newLeads: z.number().int(), open: z.number().int(), breached: z.number().int().openapi({ description: 'Leads with no owner past the two-hour first-owner SLA.' }) }).nullable()
      .openapi({ description: 'From CRM: contacts still at stage new, open contacts, and SLA breaches. Null when CRM did not answer.' }),
    spend: z.object({
      month: z.string(), spent: HomeMoney, cap: HomeMoney, percent: z.number().int().openapi({ description: 'Spent as a share of the cap, rounded; may pass 100.' }),
      day: z.number().int(), daysInMonth: z.number().int(),
    }).nullable().openapi({ description: 'The brand\'s spend this month (UTC) against the tenant\'s monthly cap, which every brand shares. Null when the costs could not be read.' }),
    unresolved: z.number().int().nullable().openapi({ description: 'Publish jobs in `unknown`: sent, outcome not known. Null when Publish did not answer.' }),
  })
  .openapi('HomeKpis', { description: 'One figure per module that owns one.' });

export const Home = z
  .object({
    brand: z.object({ id: z.string(), name: z.string(), timezone: z.string() }),
    now: iso,
    items: z.array(Item).openapi({ description: 'Most urgent first.' }),
    upcoming: z.array(z.object({ title: z.string(), at: iso, href: z.string() })).openapi({ description: 'The next posts to go out, soonest first.' }),
    partial: z.array(Module).openapi({ description: 'Modules that did not answer; their items are left out.' }),
    paused: z.object({ reason: z.string().nullable(), at: iso.nullable() }).nullable().openapi({ description: 'Set while the brand is paused in Approve.' }),
    modules: z.array(z.object({ module: Module, status: z.string().nullable().openapi({ description: 'Null when the module did not answer.' }), href: z.string() })),
    kpis: Kpis,
    readiness: z.object({
      score: z.number().int(), band: z.enum(['blocked', 'draft_only', 'limited_pilot', 'automation']),
      gates: z.array(z.string()), missing: z.array(z.string()).openapi({ description: 'The labels of the criteria that do not pass, at most five.' }), missingCount: z.number().int(), href: z.string(),
    }).nullable().openapi({ description: 'Null when Brand did not answer.' }),
    unresolved: z.array(z.object({ id: z.string(), title: z.string(), since: iso, href: z.string() }))
      .openapi({ description: 'Publish jobs whose outcome is unknown. They are never retried until the owner says whether the post went out; href is the job.' }),
    activity: z.array(z.object({ id: z.string(), at: iso, actor: z.string(), summary: z.string(), result: z.enum(['ok', 'denied', 'failed']), href: z.string() }))
      .openapi({ description: 'The latest audit events of the brand, newest first, at most 8; href is the Audit screen.' }),
    costs: z
      .object({
        month: z.string(),
        total: HomeMoney,
        byModule: z.array(z.object({ module: z.enum(['brand', 'research', 'plan', 'studio']), cost: HomeMoney })),
      })
      .nullable()
      .openapi({ description: 'This month (UTC). Null when the costs could not be read.' }),
  })
  .openapi('Home');
