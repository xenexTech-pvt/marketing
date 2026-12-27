import { type Role } from './context.ts';

type Rule = { method: RegExp; path: RegExp; role: Role };
const W = /^(POST|PUT|PATCH|DELETE)$/;

/**
 * The one permission map: the least role that may call a route under /api/brands/{brandId}. The first rule that matches wins.
 * A read is Viewer. A write is Editor unless listed. Approver is what approves, publishes or connects the accounts that are published to
 * (and includes Editor); Owner is what spends, sets up the AI, or changes the brand's own rules. Rules that depend on the data, such as approving your own
 * work, are checked where the data is (domain/approve).
 */
const RULES: Rule[] = [
  {method:/^POST$/,path:/^\/studio\/drafts\/own$/,role:'editor'},
  // A rewrite is one priced model call on a draft's copy; nothing is saved until an edit accepts it.
  { method: /^POST$/, path: /^\/studio\/drafts\/[^/]+\/rewrite$/, role: 'editor' },
  // AI setup, budget and the brand's own rules: Owner. The accounts a brand posts to are the Approver's (`/publish/` below).
  { method: W, path: /^\/settings\//, role: 'owner' },
  { method: W, path: /^\/roles(\/|$)/, role: 'owner' },
  { method: W, path: /^\/workflows\/emergency$/, role: 'owner' },
  { method: W, path: /^\/workflows\//, role: 'approver' },
  { method: W, path: /^\/publish\/settings$/, role: 'owner' },
  { method: W, path: /^\/approve\/settings$/, role: 'owner' },
  { method: W, path: /^\/paid\/settings$/, role: 'owner' },
  { method: W, path: /^\/plan\/strategy(\/approve)?$/, role: 'owner' },
  { method: W, path: /^\/research\/(runs|briefs|discoveries)\/[^/]+\/confirm$/, role: 'owner' },
  { method: /^(POST|DELETE)$/, path: /^\/archive$/, role: 'owner' },
  { method: /^PATCH$/, path: /^\/?$/, role: 'owner' },
  // Personal data leaves the product only through an Owner.
  { method: /^GET$/, path: /^\/crm\/export$/, role: 'owner' },
  // Journeys: removing a suppression lets email go to an address again (Owner); starting a journey and approving its emails (Approver).
  { method: /^DELETE$/, path: /^\/journeys\/suppressions\/[^/]+$/, role: 'owner' },
  { method: W, path: /^\/journeys\/[^/]+\/start$/, role: 'approver' },
  { method: W, path: /^\/journeys\/[^/]+\/templates\/[^/]+\/approve$/, role: 'approver' },
  // Approving and publishing: Approver.
  { method: W, path: /^\/approve\//, role: 'approver' },
  { method: W, path: /^\/paid\/campaigns\/[^/]+\/(approve|launch|pause|resume)$/, role: 'approver' },
  { method: W, path: /^\/publish\//, role: 'approver' },
  { method: W, path: /^\/knowledge\/facts\/(approve-batch|[^/]+\/(approve|reject|expire|reverify))$/, role: 'approver' },
  { method: W, path: /^\/knowledge\/conflicts\/resolve$/, role: 'approver' },
  { method: W, path: /^\/knowledge\/products\/[^/]+\/price$/, role: 'approver' },
  { method: W, path: /^\/plan\/(weeks\/[^/]+|campaigns\/[^/]+\/brief)\/approve$/, role: 'approver' },
  { method: W, path: /^\/research\/competitors\/[^/]+\/battlecard\/approve$/, role: 'approver' },
  { method: W, path: /^\/inbox\/items\/[^/]+\/reply\/(approve|send|resolve-unknown)$/, role: 'approver' },
  // Everything else that reads is Viewer; everything else that writes is Editor.
  { method: /^(GET|HEAD)$/, path: /.*/, role: 'viewer' },
  { method: W, path: /.*/, role: 'editor' },
];

/** The least role for a request to `/api/brands/{brandId}{rest}`; `rest` is everything after the brand id ('' for the brand itself). */
export function requiredRole(method: string, rest: string): Role {
  const m = method.toUpperCase();
  return RULES.find((r) => r.method.test(m) && r.path.test(rest))?.role ?? 'owner';
}
