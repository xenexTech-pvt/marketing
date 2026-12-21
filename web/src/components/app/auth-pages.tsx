'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Mark } from '@/components/brand';
import { ApiError, errorMessage, safeNext, type Schemas } from '@/lib/api/client';
import { authCall } from './auth-call';

/** The frame of every page you see before you are signed in. */
function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-5 p-5">
      <div className="panel grid gap-4 p-6">
        <p className="flex items-center gap-2 font-semibold"><Mark className="size-5" label="" />Prachaar</p>
        <h1 className="text-2xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

const Alert = ({ children }: { children: ReactNode }) => <p role="alert" className="text-sm text-danger">{children}</p>;
const Note = ({ children }: { children: ReactNode }) => <p role="status" className="text-sm text-muted">{children}</p>;

/** Runs a submit handler with a busy flag and an error message. */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = (fn: (f: FormData) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError('');
    setBusy(true);
    try { await fn(f); } catch (err) { setError(errorMessage(err, 'This could not be done. Try again.')); } finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

function GoogleButton({ next }: { next: string }) {
  const [error, setError] = useState('');
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={async () => {
        setError('');
        try {
          const r = await authCall<{ url?: string }>('auth/sign-in/social', { provider: 'google', callbackURL: next, errorCallbackURL: '/sign-in' });
          if (r.url) window.location.assign(r.url);
        } catch (e) { setError(errorMessage(e)); }
      }}>Continue with Google</button>
      {error ? <Alert>{error}</Alert> : null}
    </>
  );
}

type Step = 'password' | 'code' | 'forgot';

/** Sign in: email and password, the two-factor code when the person turned it on, a way to a new password, and Google when it is set up. */
export function SignIn() {
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const [step, setStep] = useState<Step>('password');
  const [backup, setBackup] = useState(false);
  const [sent, setSent] = useState(false);
  const options = useQuery({ queryKey: ['sign-in-options'], queryFn: () => authCall<Schemas['SignInOptions']>('sign-in-options'), retry: false });
  const form = useSubmit();
  const googleRefused = params.get('error');

  const submit = form.run(async (f) => {
    if (step === 'forgot') {
      await authCall('auth/request-password-reset', { email: String(f.get('email')).trim(), redirectTo: '/reset-password' });
      setSent(true);
      return;
    }
    if (step === 'code') {
      await authCall(`auth/two-factor/${backup ? 'verify-backup-code' : 'verify-totp'}`, { code: String(f.get('code')).trim() });
      window.location.replace(next);
      return;
    }
    const r = await authCall<{ twoFactorRedirect?: boolean }>('auth/sign-in/email', { email: String(f.get('email')).trim(), password: String(f.get('password')) });
    if (r.twoFactorRedirect) { setStep('code'); return; }
    window.location.replace(next);
  });

  const title = step === 'code' ? 'Enter your code' : step === 'forgot' ? 'Reset your password' : 'Sign in';
  return (
    <AuthCard title={title}>
      <form className="grid gap-4" onSubmit={submit}>
        {params.get('reset') ? <Note>Your password was changed. Sign in with the new one.</Note> : null}
        {googleRefused && step === 'password' ? <Alert>Google sign-in did not work. If you were not invited, ask an Owner to invite you with this Google address.</Alert> : null}
        {step === 'password' ? (
          <>
            <div className="field"><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="username" className="input" /></div>
            <div className="field"><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" className="input" /></div>
          </>
        ) : null}
        {step === 'code' ? (
          <div className="field">
            <label className="label" htmlFor="code">{backup ? 'Backup code' : 'Code from your authenticator app'}</label>
            <input id="code" name="code" required autoComplete="one-time-code" inputMode={backup ? 'text' : 'numeric'} className="input" />
            <button type="button" className="justify-self-start text-sm underline" onClick={() => { setBackup(!backup); form.setError(''); }}>
              {backup ? 'Use the authenticator code instead' : 'Use a backup code instead'}
            </button>
          </div>
        ) : null}
        {step === 'forgot' ? (
          <div className="field"><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="username" className="input" /></div>
        ) : null}
        {form.error ? <Alert>{form.error}</Alert> : null}
        {sent ? <Note>If that address has an account, a link to choose a new password is on its way. It works once and expires in an hour.</Note> : null}
        <button className="btn btn-primary" disabled={form.busy}>{step === 'code' ? 'Verify' : step === 'forgot' ? 'Send reset link' : 'Sign in'}</button>
      </form>
      {step === 'password' ? <button type="button" className="justify-self-start text-sm underline" onClick={() => { setStep('forgot'); form.setError(''); }}>Forgot password?</button> : null}
      {step === 'forgot' ? <button type="button" className="justify-self-start text-sm underline" onClick={() => { setStep('password'); setSent(false); form.setError(''); }}>Back to sign in</button> : null}
      {step === 'password' && options.data?.google ? <GoogleButton next={next} /> : null}
      {step === 'password' && options.isError ? <Alert>Could not load other sign-in options. Sign in with your email and password, or try again later.</Alert> : null}
      {step === 'password' ? <p className="text-sm text-muted">Prachaar is invite only. Ask an Owner if you need access.</p> : null}
    </AuthCard>
  );
}

/** The page an invitation email links to: choose a name and password (or use Google), and you are in. */
export function AcceptInvitation() {
  const id = useParams<{ id: string }>().id;
  const q = useQuery({ queryKey: ['invitation', id], queryFn: () => authCall<Schemas['InvitationView']>(`invitations/${encodeURIComponent(id)}`), retry: false });
  const form = useSubmit();
  const inv = q.data;
  if (q.isPending) return <AuthCard title="Invitation"><Note>Loading…</Note></AuthCard>;
  if (q.isError || !inv) {
    return <AuthCard title="This invitation is not valid"><Alert>The link may be wrong or incomplete. Ask an Owner to send a new invitation.</Alert></AuthCard>;
  }
  if (inv.status === 'expired') return <AuthCard title="This invitation has expired"><p className="text-sm">Invitations last seven days. Ask an Owner of {inv.organization} to send you a new one.</p></AuthCard>;
  if (inv.status === 'canceled') return <AuthCard title="This invitation was cancelled"><p className="text-sm">An Owner of {inv.organization} withdrew it. Ask them to invite you again if you still need access.</p></AuthCard>;
  if (inv.status === 'accepted' || inv.hasAccount) {
    return (
      <AuthCard title={inv.status === 'accepted' ? 'This invitation was already used' : 'You already have an account'}>
        <p className="text-sm">Sign in as {inv.email}{inv.status === 'accepted' ? '.' : ' to join ' + inv.organization + '.'}</p>
        <Link href="/sign-in" className="btn btn-primary">Go to sign in</Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Accept your invitation">
      <p className="text-sm">Join <strong>{inv.organization}</strong> as {inv.email}.{' '}
        {inv.role === 'owner' ? 'You will be an Owner of every brand.' : inv.brands.length ? `Brands: ${inv.brands.join(', ')}.` : ''}
      </p>
      <form className="grid gap-4" onSubmit={form.run(async (f) => {
        await authCall(`invitations/${encodeURIComponent(id)}/accept`, { name: String(f.get('name')).trim(), password: String(f.get('password')) });
        window.location.replace('/app/brands');
      })}>
        <div className="field"><label className="label" htmlFor="name">Your name</label><input id="name" name="name" required maxLength={100} autoComplete="name" className="input" /></div>
        <div className="field">
          <label className="label" htmlFor="password">Choose a password</label>
          <input id="password" name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className="input" />
          <p className="hint">At least 12 characters.</p>
        </div>
        {form.error ? <Alert>{form.error}</Alert> : null}
        <button className="btn btn-primary" disabled={form.busy}>Create account</button>
      </form>
      {inv.google ? <GoogleButton next="/app/brands" /> : null}
    </AuthCard>
  );
}

/** The page the reset email leads to (Better Auth adds `?token=…`, or `?error=INVALID_TOKEN`). */
export function ResetPassword() {
  const params = useSearchParams();
  const token = params.get('token');
  const form = useSubmit();
  if (!token || params.get('error')) {
    return (
      <AuthCard title="This reset link has expired">
        <p className="text-sm">A link works once and lasts an hour. Ask for a new one on the sign-in page.</p>
        <Link href="/sign-in" className="btn btn-primary">Back to sign in</Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password">
      <form className="grid gap-4" onSubmit={form.run(async (f) => {
        const password = String(f.get('password'));
        if (password !== String(f.get('again'))) throw new ApiError(400, 'mismatch', 'The two passwords are not the same.');
        await authCall('auth/reset-password', { token, newPassword: password });
        window.location.replace('/sign-in?reset=1');
      })}>
        <div className="field"><label className="label" htmlFor="password">New password</label><input id="password" name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className="input" /><p className="hint">At least 12 characters.</p></div>
        <div className="field"><label className="label" htmlFor="again">New password again</label><input id="again" name="again" type="password" required minLength={12} autoComplete="new-password" className="input" /></div>
        {form.error ? <Alert>{form.error}</Alert> : null}
        <button className="btn btn-primary" disabled={form.busy}>Set password</button>
      </form>
    </AuthCard>
  );
}
