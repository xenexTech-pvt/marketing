'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { errorMessage } from '@/lib/api/client';
import { useMe } from './access';
import { authCall } from './auth-call';
import { PageHeader } from './page-header';
import { Time } from './time';

type Session = { token: string; userAgent?: string | null; ipAddress?: string | null; updatedAt?: string };
type Setup = { totpURI: string; backupCodes: string[] };

/** One account action: a busy flag and the last message, success or error. */
function useDo() {
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState('');
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<string | void>) => {
    setOk(''); setError(''); setBusy(true);
    try { setOk((await fn()) ?? ''); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return { busy, ok, error, run };
}

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return <section aria-labelledby={id} className="panel grid gap-4 p-5"><h2 id={id} className="text-lg font-semibold">{title}</h2>{children}</section>;
}
const Result = ({ d }: { d: { ok: string; error: string } }) => (d.error ? <p role="alert" className="text-sm text-danger">{d.error}</p> : d.ok ? <p role="status" className="text-sm text-muted">{d.ok}</p> : null);

/** Account: your name, your password, two-factor sign-in, and where you are signed in. */
export function Account() {
  const me = useMe();
  const client = useQueryClient();
  const refreshMe = () => client.invalidateQueries({ queryKey: ['me'] });
  return (
    <div className="grid max-w-xl gap-6">
      <PageHeader title="Account" description={me.data ? `Signed in as ${me.data.user.email}` : undefined} />
      {me.data ? (
        <>
          <Name name={me.data.user.name} onSaved={refreshMe} />
          <Password />
          <TwoFactor enabled={me.data.user.twoFactorEnabled} onChanged={refreshMe} />
          <Sessions />
        </>
      ) : me.isError ? <p role="alert" className="text-sm text-danger">{me.error.message}</p> : <p role="status" className="text-sm text-muted">Loading…</p>}
    </div>
  );
}

function Name({ name, onSaved }: { name: string; onSaved: () => void }) {
  const d = useDo();
  return (
    <Section title="Your name" id="name-h">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('name')).trim(); void d.run(async () => { await authCall('auth/update-user', { name: v }); onSaved(); return 'Name saved.'; }); }}>
        <div className="field"><label className="label" htmlFor="acct-name">Name</label><input id="acct-name" name="name" required maxLength={100} defaultValue={name} className="input" /></div>
        <Result d={d} />
        <div><button className="btn btn-secondary" disabled={d.busy}>Save name</button></div>
      </form>
    </Section>
  );
}

function Password() {
  const d = useDo();
  return (
    <Section title="Password" id="password-h">
      <form className="grid gap-3" onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        void d.run(async () => {
          if (f.get('newPassword') !== f.get('again')) throw new Error('The two new passwords are not the same.');
          await authCall('auth/change-password', { currentPassword: String(f.get('current')), newPassword: String(f.get('newPassword')), revokeOtherSessions: true });
          form.reset();
          return 'Password changed. You were signed out everywhere else.';
        });
      }}>
        <div className="field"><label className="label" htmlFor="pw-current">Current password</label><input id="pw-current" name="current" type="password" required autoComplete="current-password" className="input" /></div>
        <div className="field"><label className="label" htmlFor="pw-new">New password</label><input id="pw-new" name="newPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className="input" /><p className="hint">At least 12 characters.</p></div>
        <div className="field"><label className="label" htmlFor="pw-again">New password again</label><input id="pw-again" name="again" type="password" required minLength={12} autoComplete="new-password" className="input" /></div>
        <Result d={d} />
        <div><button className="btn btn-secondary" disabled={d.busy}>Change password</button></div>
      </form>
    </Section>
  );
}

function TwoFactor({ enabled, onChanged }: { enabled: boolean; onChanged: () => void }) {
  const d = useDo();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const password = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return String(new FormData(e.currentTarget).get('password')); };
  return (
    <Section title="Two-factor sign-in" id="tf-h">
      <p className="text-sm text-muted">{enabled ? 'On. Signing in asks for a code from your authenticator app.' : 'Off. Turn it on to ask for a code from an authenticator app after your password. It is optional.'}</p>
      {!enabled && !setup ? (
        <form className="grid gap-3" onSubmit={(e) => { const p = password(e); void d.run(async () => { setSetup(await authCall<Setup>('auth/two-factor/enable', { password: p })); }); }}>
          <div className="field"><label className="label" htmlFor="tf-on-pw">Your password</label><input id="tf-on-pw" name="password" type="password" required autoComplete="current-password" className="input" /></div>
          <Result d={d} />
          <div><button className="btn btn-primary" disabled={d.busy}>Turn on two-factor</button></div>
        </form>
      ) : null}
      {setup && !enabled ? (
        <div className="grid gap-4">
          <div className="grid gap-2">
            <p className="text-sm">1. Scan this with an authenticator app, such as Google Authenticator or 1Password.</p>
            <div className="w-fit rounded-md bg-white p-2" aria-label="Authenticator QR code"><QRCodeSVG value={setup.totpURI} size={176} marginSize={2} /></div>
          </div>
          <BackupCodes codes={setup.backupCodes} />
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const code = String(new FormData(e.currentTarget).get('code')).trim(); void d.run(async () => { await authCall('auth/two-factor/verify-totp', { code }); setCodes(setup.backupCodes); setSetup(null); onChanged(); return 'Two-factor is on.'; }); }}>
            <div className="field"><label className="label" htmlFor="tf-code">3. Enter the 6-digit code it shows</label><input id="tf-code" name="code" required inputMode="numeric" autoComplete="one-time-code" className="input" /></div>
            <Result d={d} />
            <div><button className="btn btn-primary" disabled={d.busy}>Verify and turn on</button></div>
          </form>
        </div>
      ) : null}
      {codes ? <><Result d={d} /><BackupCodes codes={codes} /></> : null}
      {enabled ? (
        <>
          <form className="grid gap-3" onSubmit={(e) => { const p = password(e); void d.run(async () => { await authCall('auth/two-factor/disable', { password: p }); setCodes(null); onChanged(); return 'Two-factor is off.'; }); }}>
            <div className="field"><label className="label" htmlFor="tf-off-pw">Your password</label><input id="tf-off-pw" name="password" type="password" required autoComplete="current-password" className="input" /></div>
            {codes ? null : <Result d={d} />}
            <div><button className="btn btn-secondary" disabled={d.busy}>Turn off two-factor</button></div>
          </form>
        </>
      ) : null}
    </Section>
  );
}

function BackupCodes({ codes }: { codes: string[] }) {
  return (
    <div className="grid gap-2">
      <p className="text-sm"><strong>Backup codes.</strong> Each works once if you lose your phone. Keep them somewhere private; they are not shown again.</p>
      <ul aria-label="Backup codes" className="num grid grid-cols-2 gap-1 rounded-md bg-surface p-3 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
    </div>
  );
}

function Sessions() {
  const d = useDo();
  const list = useQuery({ queryKey: ['sessions'], queryFn: () => authCall<Session[]>('auth/list-sessions'), retry: false });
  const current = useQuery({ queryKey: ['session-current'], queryFn: () => authCall<{ session?: { token: string } } | null>('auth/get-session'), retry: false });
  const mine = current.data?.session?.token;
  const others = (list.data ?? []).filter((s) => s.token !== mine);
  return (
    <Section title="Where you are signed in" id="sessions-h">
      {list.isPending ? <p role="status" className="text-sm text-muted">Loading…</p> : list.isError ? <p role="alert" className="text-sm text-danger">{list.error.message}</p> : (
        <ul className="divide-y divide-line">
          {(list.data ?? []).map((s) => (
            <li key={s.token} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0 break-words">{s.userAgent || 'A browser'}{s.token === mine ? <strong className="ml-2 font-semibold">This device</strong> : null}{s.updatedAt ? <span className="text-muted"> · <Time iso={s.updatedAt} year /></span> : null}</span>
              {s.token === mine ? null : <button type="button" className="btn btn-quiet" disabled={d.busy} onClick={() => void d.run(async () => { await authCall('auth/revoke-session', { token: s.token }); await list.refetch(); return 'Signed out there.'; })}>Sign out<span className="sr-only"> this session</span></button>}
            </li>
          ))}
        </ul>
      )}
      <Result d={d} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary" disabled={d.busy || others.length === 0} onClick={() => void d.run(async () => { await authCall('auth/revoke-other-sessions', {}); await list.refetch(); return 'Signed out everywhere else.'; })}>Sign out other sessions</button>
      </div>
    </Section>
  );
}
