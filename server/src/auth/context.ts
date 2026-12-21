import { AsyncLocalStorage } from 'node:async_hooks';

export const ROLES = ['owner', 'approver', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
/** Higher number, more rights. Approver includes Editor, Owner includes everything. */
export const RANK: Record<Role, number> = { viewer: 1, editor: 2, approver: 3, owner: 4 };
export const atLeast = (have: Role | null | undefined, need: Role): boolean => !!have && RANK[have] >= RANK[need];

/** The signed-in person behind a request: who they are, the tenant their organisation is, and what each brand lets them do. */
export type Principal = {
  userId: string;
  name: string;
  email: string;
  tenantId: string;
  /** The tenant-wide Owner. Reaches every brand of the tenant. */
  isOwner: boolean;
  /** brandId to role, for a person who is not the Owner. */
  brandRoles: Record<string, Role>;
};

const store = new AsyncLocalStorage<Principal>();

/** Runs fn as this person: withTenant and withBrand take the tenant from them and refuse brands they cannot see. */
export const runAs = <T>(p: Principal, fn: () => T): T => store.run(p, fn);
export const principal = (): Principal | undefined => store.getStore();

/** The role a principal has on a brand, or null when the brand is not theirs. */
export function roleOn(p: Principal, brandId: string): Role | null {
  return p.isOwner ? 'owner' : (p.brandRoles[brandId] ?? null);
}

/** The label stored in audit rows, approvals and versions: `user:<id>|<display name>`. System runs record `system`. */
export function actorLabel(p: { userId: string; name: string }): string {
  return `user:${p.userId}|${p.name.replaceAll('|', ' ').trim() || 'Unnamed'}`;
}
export const currentActor = (): string => {
  const p = principal();
  return p ? actorLabel(p) : 'system';
};
/** The user id inside an actor label, or null for `system` and the `operator` of rows written before sign-in existed. */
export const actorUserId = (actor: string | null | undefined): string | null => (actor?.startsWith('user:') ? actor.slice(5).split('|')[0]! : null);
/** The name to show for an actor label. */
export const actorName = (actor: string): string => (actor.startsWith('user:') ? (actor.split('|')[1] ?? 'Unnamed') : actor === 'operator' ? 'Operator' : actor === 'system' ? 'System' : actor);
