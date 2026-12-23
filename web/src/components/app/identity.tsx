'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { errorMessage } from '@/lib/api/client';
import { ROLE_LABEL, useMe } from './access';
import { authCall } from './auth-call';

/** The signed-in person in the shell: their name (to Account), People & roles for an Owner, and Sign out. */
export function Identity() {
  const me = useMe();
  const [error, setError] = useState('');
  // The answer can arrive before React takes over the server's page, which has no person in it: wait, so the two agree.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready || !me.data) return null;
  return (
    <div className="flex w-full flex-wrap items-center gap-1 text-sm md:grid md:px-2" aria-label="Signed in person">
      <Link href="/app/account" className="mr-auto min-w-0 rounded-md md:mr-0 px-1.5 py-1 break-words hover:bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)]">
        <span className="block font-medium">{me.data.user.name}</span>
        <span className="hidden text-xs text-muted md:block">{me.data.isOwner ? ROLE_LABEL.owner : 'Account'}</span>
      </Link>
      {me.data.isOwner ? <Link href="/app/people" className="rounded-md px-1.5 py-1 hover:bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)]">People &amp; roles</Link> : null}
      <button
        type="button" className="rounded-md px-1.5 py-1 text-left hover:bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)]"
        onClick={async () => {
          try { await authCall('auth/sign-out', {}); window.location.replace('/sign-in'); } catch (e) { setError(errorMessage(e)); }
        }}
      >Sign out</button>
      {error ? <p role="alert" className="text-danger">{error}</p> : null}
    </div>
  );
}
