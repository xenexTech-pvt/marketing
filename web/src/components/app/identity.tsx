'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams, usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { StateBlock } from './state-block';
import { useBrands } from './brand-scope';

async function call(path: string, body?: object, method = body ? 'POST' : 'GET') {
  const r = await fetch('/api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Error(data?.error?.message ?? data?.message ?? 'Could not complete this request');
  return data;
}
function useAction() {
  const [message, set] = useState('');
  const [busy, wait] = useState(false);
  async function run(fn: () => Promise<void>) {
    set('');
    wait(true);
    try {
      await fn();
    } catch (e) {
      set(e instanceof Error ? e.message : 'Try again');
    } finally {
      wait(false);
    }
  }
  return { run, busy, set, status: message ? <p role="status">{message}</p> : null };
}
const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => unwrap(api.GET('/api/me')), retry: false });
export function Identity() {
  const me = useMe();
  const [denied, show] = useState(false);
  const path = usePathname();
  useEffect(() => {
    show(false);
    const deny = () => show(true);
    window.addEventListener('access-denied', deny);
    return () => window.removeEventListener('access-denied', deny);
  }, [path]);
  const a = useAction();
  return (
    <div className="grid gap-2 px-2 text-sm">
      {me.data && (
        <>
          <Link href="/app/account">{me.data.user.name} · Account</Link>
          {me.data.isOwner && <Link href="/app/people">People &amp; roles</Link>}
          <button
            className="text-left underline"
            onClick={() =>
              a.run(async () => {
                await call('auth/sign-out', {});
                location.replace('/sign-in');
              })
            }
          >
            Sign out
          </button>
        </>
      )}
      {denied && (
        <StateBlock state="denied" size="inline" action={<button onClick={() => show(false)}>Dismiss</button>}>
          Ask an Owner for access.
        </StateBlock>
      )}
      {a.status}
    </div>
  );
}
export function SignIn() {
  const id = useParams<{ id?: string }>().id;
  const token = useSearchParams().get('token');
  const [step, change] = useState(token ? 'Set password' : id ? 'Accept invitation' : 'Sign in');
  const info = useQuery({
    queryKey: ['options', id],
    queryFn: () => call(id ? 'invitations/' + id : 'sign-in-options'),
    retry: false,
  });
  const a = useAction();
  const verify = step === 'Verify code';
  return (
    <main>
      <section className="grid min-h-svh content-center py-5" aria-labelledby="identity-title">
        <div className="wrap mx-auto w-[calc(100%-2.5rem)] md:w-[86%]">
          <form
            className="panel mx-auto grid w-full max-w-md gap-4 p-6"
            onSubmit={(e) => {
              e.preventDefault();
              const f = Object.fromEntries(new FormData(e.currentTarget));
              a.run(async () => {
                if (step === 'Reset password') {
                  await call('auth/request-password-reset', { email: f.email, redirectTo: '/reset-password' });
                  a.set('Check your email for a reset link.');
                  return;
                }
                if (token) {
                  await call('auth/reset-password', { token, newPassword: f.password });
                  location.replace('/sign-in');
                  return;
                }
                if (verify) await call('auth/two-factor/' + (f.backup ? 'verify-backup-code' : 'verify-totp'), { code: f.code });
                else if (id && !info.data?.hasAccount) await call('invitations/' + id + '/accept', f);
                else if ((await call('auth/sign-in/email', { ...f, email: info.data?.email ?? f.email }))?.twoFactorRedirect) {
                  change('Verify code');
                  return;
                }
                location.replace('/app/brands');
              });
            }}
          >
            <p className="flex items-center gap-2 font-semibold">
              <ShieldCheck aria-hidden className="size-5" /> Prachaar
            </p>
            <h1 id="identity-title" className="text-2xl font-semibold">
              {step}
            </h1>
            {info.isError && (
              <p role="alert">
                {id ? 'This link is unavailable. Request a new invitation.' : 'Could not load other sign-in options. Try again later.'}
              </p>
            )}
            {id && (
              <p>
                {info.data?.organization} · {info.data?.email}
              </p>
            )}
            {verify ? (
              <>
                <label>
                  Authenticator or backup code
                  <input name="code" required autoComplete="one-time-code" className="input" />
                </label>
                <label>
                  <input name="backup" type="checkbox" /> Use backup code
                </label>
              </>
            ) : (
              <>
                {!token && !id && (
                  <label>
                    Email
                    <input className="input" type="email" autoComplete="username" required name="email" />
                  </label>
                )}
                {id && !info.data?.hasAccount && (
                  <label>
                    Name
                    <input className="input" required name="name" />
                  </label>
                )}
                {step !== 'Reset password' && (
                  <label>
                    Password
                    <input
                      className="input"
                      required
                      type="password"
                      minLength={12}
                      autoComplete={token || (id && !info.data?.hasAccount) ? 'new-password' : 'current-password'}
                      name="password"
                    />
                  </label>
                )}
              </>
            )}
            {a.status}
            <button className="btn btn-primary" disabled={a.busy}>
              {step}
            </button>
            {step === 'Sign in' && (
              <button type="button" onClick={() => change('Reset password')}>
                Forgot password?
              </button>
            )}
            {step === 'Reset password' && (
              <button type="button" onClick={() => change('Sign in')}>
                Back to sign in
              </button>
            )}
            {info.data?.google && !verify && !token && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  a.run(async () => {
                    location.assign((await call('auth/sign-in/social', { provider: 'google', callbackURL: '/app/brands' })).url);
                  })
                }
              >
                Continue with Google
              </button>
            )}
          </form>
        </div>
      </section>
    </main>
  );
}
export function Account() {
  const me = useMe();
  const a = useAction();
  const [setup, set] = useState<{ totpURI: string; backupCodes: string[] }>();
  const sessions = useQuery<{ token: string; userAgent: string }[]>({
    queryKey: ['sessions'],
    queryFn: () => call('auth/list-sessions'),
  });
  const enabled = me.data?.user.twoFactorEnabled;
  return (
    <div className="grid max-w-xl gap-5">
      <h1 className="text-2xl font-semibold">Account</h1>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const op = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
          a.run(async () => {
            const password = f.get('password');
            if (op === 'password') {
              await call('auth/change-password', {
                currentPassword: password,
                newPassword: f.get('newPassword'),
                revokeOtherSessions: true,
              });
              a.set('Password changed');
            } else if (enabled) {
              await call('auth/two-factor/disable', { password });
              set(undefined);
              await me.refetch();
            } else set(await call('auth/two-factor/enable', { password }));
          });
        }}
      >
        <label>
          Current password
          <input className="input" type="password" name="password" required />
        </label>
        <label>
          New password
          <input className="input" type="password" minLength={12} name="newPassword" />
        </label>
        <button value="password" className="btn btn-secondary">
          Change password
        </button>
        <button className="btn btn-primary">{enabled ? 'Disable' : 'Set up'} two-factor authentication</button>
      </form>
      {setup && (
        <>
          <p>Save these backup codes somewhere private.</p>
          <pre>{setup.backupCodes.join('\n')}</pre>
          {!enabled && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const code = new FormData(e.currentTarget).get('code');
                a.run(async () => {
                  await call('auth/two-factor/verify-totp', { code });
                  await me.refetch();
                });
              }}
            >
              <QRCodeSVG value={setup.totpURI} marginSize={4} />
              <label>
                Authenticator code
                <input className="input" required name="code" />
              </label>
              <button className="btn btn-primary">Verify</button>
            </form>
          )}
        </>
      )}
      {a.status}
      <h2>Sessions</h2>
      {sessions.data?.map((s, i) => (
        <div key={i}>
          {s.userAgent || 'Session'}{' '}
          <button
            className="underline"
            onClick={() =>
              a.run(async () => {
                await call('auth/revoke-session', { token: s.token });
                await sessions.refetch();
                await me.refetch();
              })
            }
          >
            Revoke
          </button>
        </div>
      ))}
    </div>
  );
}

export function People() {
  const q = useQuery({ queryKey: ['people'], queryFn: () => unwrap(api.GET('/api/people')), retry: false });
  const brands = useBrands();
  const a = useAction();
  function update(path: string, body?: object, method?: string) {
    a.run(async () => {
      await call('people/' + path, body, method);
      await q.refetch();
      a.set('Saved');
    });
  }
  function roles(person?: Schemas['Person']) {
    return (
      <form
        className="panel grid gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const grants = brands.data?.flatMap((b) => (f.get(b.id) ? [{ brandId: b.id, role: f.get(b.id) }] : []));
          update(
            person ? person.userId + '/role' : 'invitations',
            { ...(!person ? { email: f.get('email') } : {}), role: f.has('owner') ? 'owner' : 'member', grants },
            person ? 'PUT' : 'POST',
          );
        }}
      >
        {person ? (
          <h2>
            {person.name} · {person.email}
          </h2>
        ) : (
          <label>
            Invite by email
            <input type="email" name="email" className="input" required />
          </label>
        )}
        <label>
          <input type="checkbox" name="owner" defaultChecked={person?.role === 'owner'} /> Owner of all brands
        </label>
        {brands.data?.map((b) => (
          <label key={b.id}>
            {b.name}
            <select className="input" name={b.id} defaultValue={person?.brands.find((x) => x.brandId === b.id)?.role ?? ''}>
              <option value="">No access</option>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
              <option value="approver">Approver</option>
            </select>
          </label>
        ))}
        <button className="btn btn-primary" disabled={a.busy}>
          {person ? 'Save roles' : 'Send invitation'}
        </button>
        {person && !person.you && (
          <button
            type="button"
            onClick={() => {
              if (confirm('Remove this person?')) update(person.userId, undefined, 'DELETE');
            }}
          >
            Remove access
          </button>
        )}
      </form>
    );
  }
  return (
    <div className="grid max-w-xl gap-4">
      <h1 className="text-2xl font-semibold">People &amp; roles</h1>
      {a.status}
      {q.isPending ? (
        'Loading…'
      ) : q.isError ? (
        'Could not load people. Only Owners can manage access.'
      ) : (
        <>
          {roles()}
          {q.data.invitations.map((i) => (
            <div key={i.id}>
              {i.email} · {i.expired ? 'Expired' : 'Pending'}{' '}
              <button onClick={() => update('invitations/' + i.id + '/resend', {})}>Resend</button>{' '}
              <button onClick={() => update('invitations/' + i.id, undefined, 'DELETE')}>Cancel invitation</button>
            </div>
          ))}
          {q.data.people.map((p) => (
            <div key={p.userId}>{roles(p)}</div>
          ))}
        </>
      )}
    </div>
  );
}
