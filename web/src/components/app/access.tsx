'use client';

import { useQuery } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { api, unwrap } from '@/lib/api/client';
import { useBrandId } from './brand-scope';
import { StateBlock } from './state-block';

export type Role = 'owner' | 'approver' | 'editor' | 'viewer';
const RANK: Record<Role, number> = { viewer: 1, editor: 2, approver: 3, owner: 4 };
export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', approver: 'Approver', editor: 'Editor', viewer: 'Viewer' };
const label = (r: string | null | undefined) => (r && r in ROLE_LABEL ? ROLE_LABEL[r as Role] : null);

/** The signed-in person, cached under ['me']: their name, two-factor state, and the role they hold on each brand. */
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => unwrap(api.GET('/api/me')), retry: false, staleTime: 60_000 });

/** The person's role on a brand: Owner everywhere for an Owner, else the role they were given; null when unknown or none. */
export function useRole(brandId?: string): Role | null {
  const me = useMe().data;
  const current = useBrandId();
  const id = brandId ?? current;
  if (!me) return null;
  if (me.isOwner) return 'owner';
  return (me.brands.find((b) => b.id === id)?.role as Role | undefined) ?? null;
}

/** Whether the person may do what needs this role on this brand. False until their roles have loaded, so a write never flashes. */
export function useCan(need: Role, brandId?: string): boolean {
  const role = useRole(brandId);
  return !!role && RANK[role] >= RANK[need];
}

/** Shows its children only to a person whose role reaches `need`. */
export function Can({ need, children, fallback = null }: { need: Role; children: ReactNode; fallback?: ReactNode }) {
  return useCan(need) ? <>{children}</> : <>{fallback}</>;
}

/**
 * Everything in it is read-only for a person below `need`: the buttons and fields are disabled (a disabled fieldset, which takes
 * the browser's own behaviour with it), and a note says which role would let them change it. Links inside still work.
 */
export function WriteScope({ need, children, quiet }: { need: Role; children: ReactNode; quiet?: boolean }) {
  const can = useCan(need);
  const loaded = !!useMe().data;
  if (can) return <>{children}</>;
  return (
    <>
      {quiet || !loaded ? null : <NeedsRole need={need} />}
      <fieldset disabled className="m-0 min-w-0 border-0 p-0" data-readonly>{children}</fieldset>
    </>
  );
}

/** The read-only note, for a view that hides its write buttons one by one: only when the person's role is below `need`. */
export function ReadOnlyNote({ need }: { need: Role }) {
  const can = useCan(need);
  return useMe().data && !can ? <NeedsRole need={need} /> : null;
}

/** A one-line note that this view is read-only for the person's role. */
export function NeedsRole({ need }: { need: Role }) {
  const role = useRole();
  return (
    <p data-testid="needs-role" className="mb-3 flex items-center gap-2 text-sm text-muted">
      <ShieldAlert className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
      You can view this{role ? ` as ${label(role)}` : ''}. Changing it needs {label(need)}. Ask an Owner for access.
    </p>
  );
}

/**
 * The denied state: shown wherever the API answered 403. It says which role the action needs and which the person holds, and
 * that an Owner can change it. `need` and `role` come from the error body.
 */
export function AccessDenied({ need, role, size = 'block' }: { need?: string | null; role?: string | null; size?: 'block' | 'inline' }) {
  const n = label(need);
  const r = label(role);
  return (
    <div data-denied>
      <StateBlock state="error" size={size} title={n ? `This needs the ${n} role` : 'Your role cannot do this'}>
        {r ? `You are ${/^[aeiou]/i.test(r) ? 'an' : 'a'} ${r} on this brand. ` : ''}
        {n ? `${n} or higher can do this.` : 'This is not open to your role.'} Ask an Owner to change your role in People &amp; roles.
      </StateBlock>
    </div>
  );
}
