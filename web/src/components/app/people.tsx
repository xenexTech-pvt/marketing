'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { Async, MutationError } from './async';
import { useBrands } from './brand-scope';
import { PageHeader } from './page-header';
import { Time } from './time';

type Person = Schemas['Person'];
type Invite = Schemas['PendingInvite'];
type Grant = Schemas['Grant'];
const ROLE = { viewer: 'Viewer', editor: 'Editor', approver: 'Approver' } as const;
const grantsText = (g: { brandName: string; role: keyof typeof ROLE }[]) => g.map((x) => `${x.brandName}: ${ROLE[x.role]}`).join(', ');

/** The role fields shared by an invitation and a role change: Owner of every brand, or one role per brand. */
function RoleFields({ brands, owner, grants, idPrefix }: { brands: { id: string; name: string }[]; owner?: boolean; grants?: { brandId: string; role: string }[]; idPrefix: string }) {
  const [isOwner, setOwner] = useState(!!owner);
  return (
    <fieldset className="grid gap-3">
      <legend className="label pb-1">Role</legend>
      <label className="flex items-center gap-2"><input type="checkbox" name="owner" className="size-4" checked={isOwner} onChange={(e) => setOwner(e.target.checked)} />Owner of every brand</label>
      {isOwner ? <p className="hint">An Owner can do everything: spend, connect accounts, approve, and manage people.</p> : (
        <div className="grid gap-2">
          {brands.map((b) => (
            <div key={b.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <label htmlFor={`${idPrefix}-${b.id}`} className="min-w-0 break-words">{b.name}</label>
              <select id={`${idPrefix}-${b.id}`} name={`brand:${b.id}`} className="input w-36" defaultValue={grants?.find((g) => g.brandId === b.id)?.role ?? ''}>
                <option value="">No access</option>
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
                <option value="approver">Approver</option>
              </select>
            </div>
          ))}
          {brands.length ? <p className="hint">For someone who runs your accounts, choose Approver: they can connect accounts and approve posts. To let them post without a second person, turn on “Approvers can post and reply on their own” in the brand’s Approve settings.</p> : null}
          {brands.length === 0 ? <p className="hint">There are no brands yet. Make an Owner, or create a brand first.</p> : null}
        </div>
      )}
    </fieldset>
  );
}

/** Reads the role fields of a submitted form. */
function rolesOf(f: FormData): { role: 'owner' | 'member'; grants: Grant[] } {
  if (f.has('owner')) return { role: 'owner', grants: [] };
  const grants: Grant[] = [];
  for (const [k, v] of f.entries()) if (k.startsWith('brand:') && v) grants.push({ brandId: k.slice(6), role: v as Grant['role'] });
  return { role: 'member', grants };
}

/** People & roles: Owners invite people, give each a role on each brand, and take access away. */
export function People() {
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['people'], queryFn: () => unwrap(api.GET('/api/people')), retry: false });
  const brands = useBrands();
  const list = (brands.data ?? []).map((b) => ({ id: b.id, name: b.name }));
  const refresh = () => client.invalidateQueries({ queryKey: ['people'] });
  const [done, setDone] = useState('');

  const invite = useMutation({
    mutationFn: (v: { email: string; role: 'owner' | 'member'; grants: Grant[] }) => unwrap(api.POST('/api/people/invitations', { body: v })),
    onSuccess: (_r, v) => { setDone(`Invitation sent to ${v.email}.`); void refresh(); },
  });
  const resend = useMutation({ mutationFn: (id: string) => unwrap(api.POST('/api/people/invitations/{id}/resend', { params: { path: { id } } })), onSuccess: () => { setDone('Invitation sent again.'); void refresh(); } });
  const cancel = useMutation({ mutationFn: (id: string) => unwrap(api.DELETE('/api/people/invitations/{id}', { params: { path: { id } } })), onSuccess: () => { setDone('Invitation cancelled.'); void refresh(); } });
  const setRole = useMutation({
    mutationFn: (v: { userId: string; role: 'owner' | 'member'; grants: Grant[] }) => unwrap(api.PUT('/api/people/{userId}/role', { params: { path: { userId: v.userId } }, body: { role: v.role, grants: v.grants } })),
    onSuccess: () => { setDone('Role saved.'); void refresh(); client.invalidateQueries({ queryKey: ['me'] }); },
  });
  const remove = useMutation({ mutationFn: (userId: string) => unwrap(api.DELETE('/api/people/{userId}', { params: { path: { userId } } })), onSuccess: () => { setDone('Access removed.'); void refresh(); } });

  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    invite.mutate({ email: String(f.get('email')).trim(), ...rolesOf(f) }, { onSuccess: () => form.reset() });
  };

  return (
    <div className="grid max-w-3xl gap-8">
      <PageHeader title="People & roles" description="Prachaar is invite only. Give each person a role on each brand: Viewer reads, Editor drafts, Approver approves and publishes, Owner runs everything." />
      <Async q={q} what="people">
        {(data) => (
          <>
            <form className="panel grid gap-4 p-5" onSubmit={send} aria-label="Invite someone">
              <h2 className="text-lg font-semibold">Invite someone</h2>
              <div className="field"><label className="label" htmlFor="invite-email">Email</label><input id="invite-email" name="email" type="email" required maxLength={254} className="input" /></div>
              <RoleFields brands={list} idPrefix="invite" />
              <MutationError error={invite.error} />
              <div><button className="btn btn-primary" disabled={invite.isPending}>{invite.isPending ? 'Sending…' : 'Send invitation'}</button></div>
            </form>

            <p role="status" className="text-sm text-muted empty:hidden">{done}</p>
            <MutationError error={resend.error ?? cancel.error ?? setRole.error ?? remove.error} />

            {data.invitations.length ? (
              <section aria-labelledby="pending-h" className="grid gap-3">
                <h2 id="pending-h" className="text-lg font-semibold">Waiting for an answer</h2>
                <ul className="panel divide-y divide-line">
                  {data.invitations.map((i) => <InviteRow key={i.id} i={i} busy={resend.isPending || cancel.isPending} onResend={() => resend.mutate(i.id)} onCancel={() => cancel.mutate(i.id)} />)}
                </ul>
              </section>
            ) : null}

            <section aria-labelledby="people-h" className="grid gap-3">
              <h2 id="people-h" className="text-lg font-semibold">People with access</h2>
              <ul className="panel divide-y divide-line">
                {data.people.map((p) => <PersonRow key={p.userId} p={p} brands={list} busy={setRole.isPending || remove.isPending} onSave={(v) => setRole.mutate({ userId: p.userId, ...v })} onRemove={() => remove.mutate(p.userId)} />)}
              </ul>
            </section>
          </>
        )}
      </Async>
    </div>
  );
}

function InviteRow({ i, busy, onResend, onCancel }: { i: Invite; busy: boolean; onResend: () => void; onCancel: () => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="grid min-w-0 gap-0.5">
        <p className="font-medium break-all">{i.email}</p>
        <p className="text-sm text-muted">{i.role === 'owner' ? 'Owner of every brand' : grantsText(i.grants)} · {i.expired ? 'Expired' : <>Expires <Time iso={i.expiresAt} year /></>}</p>
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onResend}>Resend<span className="sr-only"> to {i.email}</span></button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={onCancel}>Cancel invitation<span className="sr-only"> for {i.email}</span></button>
      </div>
    </li>
  );
}

function PersonRow({ p, brands, busy, onSave, onRemove }: { p: Person; brands: { id: string; name: string }[]; busy: boolean; onSave: (v: { role: 'owner' | 'member'; grants: Grant[] }) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  return (
    <li className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-0.5">
          <p className="font-medium break-words">{p.name}{p.you ? <span className="ml-2 text-sm font-normal text-muted">You</span> : null}</p>
          <p className="text-sm break-all text-muted">{p.email}</p>
          <p className="text-sm">{p.role === 'owner' ? 'Owner of every brand' : p.brands.length ? grantsText(p.brands) : 'No brand access'}</p>
          <p className="text-sm text-muted">Two-factor {p.twoFactorEnabled ? 'on' : 'off'} · {p.lastActive ? <>Last active <Time iso={p.lastActive} year /></> : 'Never signed in'}</p>
        </div>
        {p.you ? null : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" aria-expanded={editing} onClick={() => { setEditing(!editing); setRemoving(false); }}>Change role<span className="sr-only"> for {p.name}</span></button>
            {removing ? (
              <>
                <button type="button" className="btn btn-danger" disabled={busy} onClick={onRemove}>Remove {p.name}</button>
                <button type="button" className="btn btn-quiet" onClick={() => setRemoving(false)}>Keep</button>
              </>
            ) : <button type="button" className="btn btn-quiet" onClick={() => { setRemoving(true); setEditing(false); }}>Remove access<span className="sr-only"> for {p.name}</span></button>}
          </div>
        )}
      </div>
      {editing ? (
        <form className="grid gap-3 border-t border-line pt-3" aria-label={`Role for ${p.name}`} onSubmit={(e) => { e.preventDefault(); onSave(rolesOf(new FormData(e.currentTarget))); setEditing(false); }}>
          <RoleFields brands={brands} owner={p.role === 'owner'} grants={p.brands} idPrefix={`role-${p.userId}`} />
          <div className="flex gap-2"><button className="btn btn-primary" disabled={busy}>Save role</button><button type="button" className="btn btn-quiet" onClick={() => setEditing(false)}>Cancel</button></div>
        </form>
      ) : null}
    </li>
  );
}
