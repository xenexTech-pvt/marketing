'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Async, LiveStatus, MutationError, PageHeader, StateBlock, StatusBadge, useBrandId, WriteScope } from '@/components/app';
import { ApiError, api, hasStatus, unwrap, type Schemas } from '@/lib/api/client';
import { PLATFORMS, useAct, useCapabilities, useChannels, useMetaLogin, useProviders, useSignIn, type Platform } from './lib';
import { label } from '@/lib/labels';
import { dayKey, formatDateOnly } from '@/lib/time';

type Channel = Schemas['PublishChannel'];
const CHANNEL_STATUS: Record<Channel['status'], { badge: string; label: string; next: string }> = {
  connected: { badge: 'active', label: 'Connected', next: 'Posts to it are scheduled as normal.' },
  needs_reconnect: { badge: 'unverified', label: 'Needs reconnecting', next: 'Its posts are blocked. Reconnect it to let them go out.' },
  disabled: { badge: 'archived', label: 'Disabled', next: 'Posts to it are blocked. Enable it to use it again.' },
};

export function Channels() {
  const brandId = useBrandId()!;
  const channels = useChannels(brandId);
  const caps = useCapabilities(brandId);
  const params = useSearchParams();
  const login = params.get('meta');
  const signIn = params.get('login');
  const failure = params.get('meta_error');
  const connectFailure = params.get('connect_error');
  const [added, setAdded] = useState(false); // announced here: the picker is gone once the URL is cleared
  return (
    <>
      <PageHeader title="Channels" description="The accounts you post to. Connect an account and Prachaar posts to it. An account you only add by name is posted by hand: at the scheduled time you get the finished post and confirm it with its link." />
      <div className="grid gap-10">
        <section aria-labelledby="ch-h" className="grid gap-3">
          <h2 id="ch-h" className="text-xl font-semibold">Your channels</h2>
          <Async q={channels} what="channels">
            {(list) => list.length ? (
              <WriteScope need="approver"><ul className="grid gap-3">{list.map((c) => <Row key={c.id} brandId={brandId} c={c} />)}</ul></WriteScope>
            ) : (
              <StateBlock state="empty" title="No channels yet">Add the first account you post to, such as your Facebook page.</StateBlock>
            )}
          </Async>
          {failure ? <StateBlock state="error" title="Facebook and Instagram were not connected">{failure}</StateBlock> : null}
          {connectFailure ? <StateBlock state="error" title="The account was not connected">{connectFailure}</StateBlock> : null}
          {login ? <MetaPicker brandId={brandId} id={login} onAdded={() => setAdded(true)} /> : null}
          {signIn ? <AccountPicker brandId={brandId} id={signIn} onAdded={() => setAdded(true)} /> : null}
          <LiveStatus message={added ? 'Channels added.' : ''} />
          <WriteScope need="approver" quiet>
            {channels.data ? <MetaConnect brandId={brandId} channels={channels.data} /> : null}
            {channels.data ? <PlatformConnect brandId={brandId} channels={channels.data} /> : null}
            <AddForm brandId={brandId} />
          </WriteScope>
        </section>
        <section aria-labelledby="cap-h" className="grid gap-3">
          <h2 id="cap-h" className="text-xl font-semibold">What each platform takes</h2>
          <Async q={caps} what="platform limits">
            {(list) => (
              <div className="panel overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Limits per platform</caption>
                  <thead><tr className="border-b border-line text-muted">{['Platform', 'Text limit', 'Image shapes', 'Most media', 'Checked'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                  <tbody>
                    {list.map((c) => (
                      <tr key={c.platform} className="border-b border-line last:border-0">
                        <th scope="row" className="px-3 py-2 font-medium">{label(c.platform)}</th>
                        <td className="num px-3 py-2">{c.textLimit === null ? 'No limit' : `${c.textLimit} characters`}</td>
                        <td className="px-3 py-2">{c.ratios.join(', ')}</td>
                        <td className="num px-3 py-2">{c.maxMedia}</td>
                        <td className="px-3 py-2">{c.verified ? c.lastVerified ? `Verified ${formatDateOnly(c.lastVerified)}` : 'Verified' : 'Not yet verified'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Async>
        </section>
      </div>
    </>
  );
}

/** Starts the Meta login: the server answers with Meta's dialog and the browser goes there. */
function useMetaConnect(brandId: string) {
  return useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/publish/meta/connect', { params: { path: { brandId } } })).then(({ url }) => { window.location.assign(url); }),
  );
}

const notSetUp = (e: Error | null) => e instanceof ApiError && e.code === 'meta_unavailable';

/** Asks for whichever of Facebook and Instagram has no Meta channel yet. With both, only a quiet way to add another account stays. */
function MetaConnect({ brandId, channels }: { brandId: string; channels: Channel[] }) {
  const connect = useMetaConnect(brandId);
  const off = notSetUp(connect.error);
  // Any status counts: a disabled or expired channel is turned back on from its own row.
  const missing = (['facebook', 'instagram'] as const).filter((p) => !channels.some((c) => c.connector === 'meta' && c.platform === p));
  const problem = off ? <p role="alert" className="text-sm text-danger">Meta is not set up on this server yet.</p> : <MutationError error={connect.error} />;
  if (!missing.length)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-quiet" disabled={connect.isPending || off} onClick={() => connect.mutate()}>{connect.isPending ? 'Opening Facebook…' : 'Connect another Page or account'}</button>
        {problem}
      </div>
    );
  const names = missing.map((p) => label(p)).join(' and ');
  return (
    <div className="panel flex flex-wrap items-center gap-3 p-4">
      <div className="grid min-w-0 gap-0.5">
        <h3 className="font-semibold">Post automatically</h3>
        <p className="text-sm text-muted">{missing.length === 2 ? 'Connect your Facebook Pages and linked Instagram accounts so scheduled posts go out without you.' : missing[0] === 'instagram' ? 'Connect the Instagram account linked to your Facebook Page so scheduled posts go out without you.' : 'Connect your Facebook Page so scheduled posts go out without you.'}</p>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {problem}
        <button type="button" className="btn btn-primary" disabled={connect.isPending || off} onClick={() => connect.mutate()}>{connect.isPending ? 'Opening Facebook…' : `Connect ${names}`}</button>
      </div>
    </div>
  );
}

type ProviderId = Schemas['PublishProvider'];

/** Starts a platform's own sign-in: the server answers with its page and the browser goes there. */
function useSignInAt(brandId: string) {
  return useAct(brandId, (provider: ProviderId) =>
    unwrap(api.POST('/api/brands/{brandId}/publish/connect/{provider}', { params: { path: { brandId, provider } } })).then(({ url }) => { window.location.assign(url); }),
  );
}

/** One button per platform with its own sign-in. One this server has no app for yet says so: its accounts are added by name and posted by hand. */
function PlatformConnect({ brandId, channels }: { brandId: string; channels: Channel[] }) {
  const providers = useProviders(brandId);
  const go = useSignInAt(brandId);
  if (!providers.data) return null;
  const ready = providers.data.filter((x) => x.ready);
  const waiting = providers.data.filter((x) => !x.ready).map((x) => x.name);
  return (
    <div className="panel grid gap-3 p-4">
      <h3 className="font-semibold">Connect another platform</h3>
      {ready.length ? (
        <div className="flex flex-wrap gap-2">
          {ready.map((x) => (
            <button key={x.provider} type="button" className="btn btn-secondary" disabled={go.isPending} onClick={() => go.mutate(x.provider)}>
              {channels.some((c) => c.connector === x.provider) ? `Connect another ${x.name} account` : `Connect ${x.name}`}
            </button>
          ))}
        </div>
      ) : null}
      {waiting.length ? <p className="text-sm text-muted">{new Intl.ListFormat('en').format(waiting)} {waiting.length === 1 ? 'is' : 'are'} not set up on this server yet. Until then, add the account below and post by hand.</p> : null}
      <MutationError error={go.error} />
    </div>
  );
}

function AccountPicker({ brandId, id, onAdded }: { brandId: string; id: string; onAdded: () => void }) {
  const [used, setUsed] = useState(false); // as in MetaPicker: the refresh after the write must not refetch a used login
  const q = useSignIn(brandId, id, !used);
  if (q.data === undefined && hasStatus(q.error, 404))
    return <StateBlock state="empty" title="This sign-in has ended">It was already used, or 15 minutes passed. Connect again to add the account.</StateBlock>;
  return (
    <Async q={q} what="sign-in">
      {(login) => login.accounts.length ? <AccountForm brandId={brandId} id={id} login={login} onDone={() => { setUsed(true); onAdded(); }} /> : (
        <StateBlock state="empty" title={`${login.name} shared no account`}>Connect again with a login that manages the account you want to post to, and allow every permission it asks for.</StateBlock>
      )}
    </Async>
  );
}

function AccountForm({ brandId, id, login, onDone }: { brandId: string; id: string; login: Schemas['PublishPlatformLogin']; onDone: () => void }) {
  const router = useRouter();
  const path = usePathname();
  const [ids, setIds] = useState<string[]>(() => (login.accounts.length === 1 ? [login.accounts[0]!.id] : []));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const add = useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/publish/sign-ins/{id}/channels', { params: { path: { brandId, id } }, body: { ids } })).then(() => { onDone(); router.replace(path); }),
  );
  return (
    <form className="panel grid gap-4 p-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }} aria-labelledby="acc-h">
      <h3 id="acc-h" ref={heading} tabIndex={-1} className="font-semibold">Choose what to post to on {login.name}</h3>
      <ul className="grid gap-2">
        {login.accounts.map((a) => (
          <li key={a.id}>
            <label className="flex items-center gap-2"><input type="checkbox" checked={ids.includes(a.id)} onChange={(e) => setIds(e.target.checked ? [...ids, a.id] : ids.filter((x) => x !== a.id))} />{a.name}</label>
            {a.connected ? <p className="text-sm text-muted">Already connected. Adding it again renews its login.</p> : a.replaces ? <p className="text-sm text-muted">Replaces your hand-posted channel {a.replaces}: its scheduled posts will go out automatically.</p> : null}
            {a.endsElsewhere ? <p className="text-sm font-medium text-danger">Another brand here was connected to this account. {login.name} allows one connection at a time, so that one has ended.</p> : null}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={add.isPending || !ids.length}>{add.isPending ? 'Adding…' : 'Add channels'}</button>
        <MutationError error={add.error} />
      </div>
    </form>
  );
}

function MetaPicker({ brandId, id, onAdded }: { brandId: string; id: string; onAdded: () => void }) {
  // Once added the login is used up: stop the query so the refresh after the write cannot refetch it into a 404.
  const [used, setUsed] = useState(false);
  const login = useMetaLogin(brandId, id, !used);
  if (login.data === undefined && hasStatus(login.error, 404))
    return <StateBlock state="empty" title="This Facebook login has ended">It was already used, or 15 minutes passed. Connect again to add your Pages.</StateBlock>;
  return (
    <Async q={login} what="Facebook login">
      {({ pages }) => pages.length ? <PickForm brandId={brandId} id={id} pages={pages} onDone={() => { setUsed(true); onAdded(); }} /> : (
        <StateBlock state="empty" title="Facebook shared no Pages">Connect again and tick the Pages and Instagram accounts you want to post to.</StateBlock>
      )}
    </Async>
  );
}

function PickForm({ brandId, id, pages, onDone }: { brandId: string; id: string; pages: Schemas['PublishMetaLogin']['pages']; onDone: () => void }) {
  const router = useRouter();
  const path = usePathname();
  const [fb, setFb] = useState<string[]>([]);
  const [ig, setIg] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []); // the picker opens on the way back from Facebook: take the reader to it
  const toggle = (set: typeof setFb, v: string) => set((l) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]));
  const add = useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/publish/meta/logins/{id}/channels', { params: { path: { brandId, id } }, body: { facebook: fb, instagram: ig } })).then(() => {
      onDone();
      router.replace(path);
    }),
  );
  const note = (replaces: string | null, connected: boolean) => connected ? 'Already connected.' : replaces ? `Replaces your hand-posted channel ${replaces}: its scheduled posts will go out automatically.` : null;
  return (
    <form className="panel grid gap-4 p-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }} aria-labelledby="pick-h">
      <h3 id="pick-h" ref={heading} tabIndex={-1} className="font-semibold">Choose what to post to</h3>
      {pages.map((pg) => (
        <fieldset key={pg.pageId} className="grid gap-2">
          <legend className="font-medium">{pg.name}</legend>
          <label className="flex items-center gap-2"><input type="checkbox" disabled={pg.facebook.connected} checked={fb.includes(pg.pageId)} onChange={() => toggle(setFb, pg.pageId)} />Facebook Page</label>
          {note(pg.facebook.replaces, pg.facebook.connected) ? <p className="text-sm text-muted">{note(pg.facebook.replaces, pg.facebook.connected)}</p> : null}
          {pg.instagram ? (
            <>
              <label className="flex items-center gap-2"><input type="checkbox" disabled={pg.instagram.connected} checked={ig.includes(pg.instagram.id)} onChange={() => toggle(setIg, pg.instagram!.id)} />Instagram @{pg.instagram.username}</label>
              {note(pg.instagram.replaces, pg.instagram.connected) ? <p className="text-sm text-muted">{note(pg.instagram.replaces, pg.instagram.connected)}</p> : null}
            </>
          ) : null}
        </fieldset>
      ))}
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={add.isPending || !fb.length && !ig.length}>{add.isPending ? 'Adding…' : 'Add channels'}</button>
        <MutationError error={add.error} />
      </div>
    </form>
  );
}

function Row({ brandId, c }: { brandId: string; c: Channel }) {
  const set = useAct(brandId, (status: 'connected' | 'disabled') => unwrap(api.PATCH('/api/brands/{brandId}/publish/channels/{id}', { params: { path: { brandId, id: c.id } }, body: { status } })));
  const meta = useMetaConnect(brandId);
  const signIn = useSignInAt(brandId);
  const [ending, setEnding] = useState(false);
  const end = useAct(brandId, () => unwrap(api.POST('/api/brands/{brandId}/publish/channels/{id}/disconnect', { params: { path: { brandId, id: c.id } } })).then(() => setEnding(false)));
  const own = c.mode === 'api' && c.connector !== 'mock' && c.connector !== 'manual';
  const connect = () => (c.connector === 'meta' ? meta.mutate() : signIn.mutate(c.connector as ProviderId));
  const s = CHANNEL_STATUS[c.status];
  const ends = c.loginEndsAt && c.status === 'connected' ? c.loginEndsAt : null;
  const soon = !!ends && Date.parse(ends) - Date.now() < 10 * 86_400_000;
  const reconnect = own && c.status === 'needs_reconnect';
  const pending = set.isPending || meta.isPending || signIn.isPending || end.isPending;
  return (
    <li className="panel flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 p-4">
      <div className="grid min-w-0 gap-0.5">
        <p className="font-semibold break-words">{label(c.platform)} · {c.accountName}</p>
        <p className="text-sm text-muted">{c.mode === 'manual' ? 'Posted by hand' : 'Posted automatically'}. {s.next}</p>
        {ends ? <p className={`text-sm ${soon ? 'font-medium text-danger' : 'text-muted'}`}>Its login ends on {formatDateOnly(dayKey(new Date(ends), 'UTC'))}. Connect it again before then.</p> : null}
        {c.accountUrl ? <a href={c.accountUrl} target="_blank" rel="noreferrer" className="text-sm break-all text-brand underline">{c.accountUrl}</a> : null}
      </div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <StatusBadge status={s.badge} label={s.label} />
        {soon ? <button type="button" className="btn btn-primary" disabled={pending} onClick={connect}>Connect again</button> : null}
        {c.status === 'connected' ? (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => set.mutate('disabled')}>Disable</button>
        ) : (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => (reconnect ? connect() : set.mutate('connected'))}>{c.status === 'disabled' ? 'Enable' : 'Reconnect'}</button>
        )}
        {!own || c.status === 'needs_reconnect' ? null : ending ? (
          <>
            <button type="button" className="btn btn-danger" disabled={pending} onClick={() => end.mutate()}>End the login</button>
            <button type="button" className="btn btn-quiet" onClick={() => setEnding(false)}>Keep</button>
          </>
        ) : <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => setEnding(true)}>Disconnect<span className="sr-only"> {c.accountName}</span></button>}
      </div>
      <MutationError error={set.error ?? meta.error ?? signIn.error ?? end.error} />
      <LiveStatus message={set.isSuccess ? 'Channel updated.' : ''} />
    </li>
  );
}

function AddForm({ brandId }: { brandId: string }) {
  const [platform, setPlatform] = useState<Platform>('instagram');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const add = useAct(brandId, () =>
    unwrap(api.POST('/api/brands/{brandId}/publish/channels', { params: { path: { brandId } }, body: { platform, accountName: name, ...(url.trim() ? { accountUrl: url.trim() } : {}) } })).then(() => { setName(''); setUrl(''); }),
  );
  return (
    <form className="panel grid gap-3 p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }} aria-labelledby="add-h">
      <h3 id="add-h" className="font-semibold sm:col-span-2">Add a channel</h3>
      <div className="field">
        <label htmlFor="ch-platform" className="label">Platform</label>
        <select id="ch-platform" className="input" value={platform} onChange={(e) => setPlatform(e.target.value as Platform)}>
          {PLATFORMS.map((p) => <option key={p} value={p}>{label(p)}</option>)}
        </select>
      </div>
      <div className="field"><label htmlFor="ch-name" className="label">Account name</label><input id="ch-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} placeholder="@himalpashmina" /></div>
      <div className="field sm:col-span-2"><label htmlFor="ch-url" className="label">Account link (optional)</label><input id="ch-url" type="url" className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={add.isPending || !name.trim()}>{add.isPending ? 'Adding…' : 'Add channel'}</button>
        <MutationError error={add.error} />
        <LiveStatus message={add.isSuccess ? 'Channel added.' : ''} />
      </div>
    </form>
  );
}
