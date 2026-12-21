'use client';

import Link from 'next/link';
import { Async, Can, ReadOnlyNote, MutationError, PageHeader, StateBlock, StatusBadge, Time, useAct, useBrandId } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { root, useIntegrations, useSecrets, type Integration, type IntegrationStatus } from './lib';

const STATUS: Record<IntegrationStatus, { badge: string; label: string }> = {
  connected: { badge: 'active', label: 'Connected' },
  untested: { badge: 'waiting', label: 'Not tested' },
  needs_attention: { badge: 'blocked', label: 'Needs attention' },
  not_configured: { badge: 'draft', label: 'Not set up' },
  not_built: { badge: 'not_drafted', label: 'Not built' },
  disabled: { badge: 'paused', label: 'Disabled' },
};
const GROUPS: [Integration['group'], string][] = [
  ['publish', 'Publishing accounts'], ['insights', 'Results'], ['storage', 'Storage'], ['models', 'Model providers'], ['planned', 'Planned'],
];

export function Integrations() {
  const brandId = useBrandId()!;
  const q = useIntegrations(brandId);
  return (
    <>
      <PageHeader title="Integrations" description="What Prachaar is connected to and when each connection was last checked. Secrets stay on the server: this screen shows status only." />
      <Async q={q} what="integrations" rows={5}>{(v) => <Body brandId={brandId} list={v.integrations} />}</Async>
    </>
  );
}

function Body({ brandId, list }: { brandId: string; list: Integration[] }) {
  const broken = list.filter((i) => i.status === 'needs_attention' && i.group === 'publish');
  return (
    <div className="grid gap-6">
      <ReadOnlyNote need="owner" />
      {broken.map((i) => (
        <StateBlock key={i.key} state="error" size="inline" title={`${i.name} needs attention`}
          action={<Link href={`/app/b/${brandId}/publish/channels`} className="btn btn-secondary">Reconnect</Link>}>
          {i.lastCheckMessage ?? 'Its login needs to be renewed.'} Posts for it fall back to a manual package until it is reconnected.
        </StateBlock>
      ))}
      <Vault brandId={brandId} />
      {GROUPS.map(([g, title]) => {
        const items = list.filter((i) => i.group === g);
        return items.length ? (
          <section key={g} className="panel grid gap-1 p-4" aria-labelledby={`g-${g}`}>
            <h2 id={`g-${g}`} className="pb-2 text-lg font-semibold">{title}</h2>
            <ul className="grid divide-y divide-line">{items.map((i) => <li key={i.key}><Row brandId={brandId} i={i} /></li>)}</ul>
          </section>
        ) : null;
      })}
    </div>
  );
}

function Row({ brandId, i }: { brandId: string; i: Integration }) {
  const test = useAct(root(brandId), () => unwrap(api.POST('/api/brands/{brandId}/settings/integrations/test', { params: { path: { brandId } }, body: { key: i.key } })));
  const s = STATUS[i.status];
  return (
    <div className="grid gap-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{i.name}</h3>
        <StatusBadge status={s.badge} label={s.label} />
      </div>
      <p className="text-sm text-muted">{i.detail}</p>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>Last check: {i.lastCheckedAt ? <Time iso={i.lastCheckedAt} /> : 'never'}</span>
        {i.lastCheckMessage ? <span>{i.lastCheckMessage}</span> : null}
      </div>
      {i.scopes ? (
        <p className="text-xs text-muted" data-token={i.key}>
          {i.expiresAt ? <>Login ends <Time iso={i.expiresAt} />.</> : 'Meta reports no end date for this login.'} Permissions: {i.scopes.length ? i.scopes.join(', ') : 'none reported'}.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {i.canTest ? <Can need="owner"><button type="button" className="btn btn-secondary" disabled={test.isPending} onClick={() => test.mutate()}>{test.isPending ? 'Testing…' : 'Test connection'}</button></Can> : null}
        {i.needsOauth && i.group === 'publish' ? <Link href={`/app/b/${brandId}/publish/channels`} className="btn btn-secondary">{i.channelId ? 'Reconnect' : 'Connect accounts'}</Link> : null}
        {i.group === 'planned' ? <button type="button" className="btn btn-secondary" disabled aria-describedby={`np-${i.key}`}>Connect</button> : null}
        {i.group === 'planned' ? <span id={`np-${i.key}`} className="text-xs text-muted">Needs an OAuth login, which is not built yet.</span> : null}
      </div>
      <MutationError error={test.error} />
    </div>
  );
}

/** The secrets the server holds, by name: where each is used, whether it is set and when it was last rotated. A value is never shown. */
function Vault({ brandId }: { brandId: string }) {
  const q = useSecrets(brandId);
  const rotated = useAct(root(brandId), (name: string) => unwrap(api.POST('/api/brands/{brandId}/settings/secrets/rotated', { params: { path: { brandId } }, body: { name } })));
  return (
    <section className="panel grid gap-2 p-4" aria-label="Secrets vault">
      <h2 className="text-lg font-semibold">Secrets vault</h2>
      <p className="text-sm text-muted">The keys the server holds. Values are never shown here: they are set and rotated on the server. Mark one rotated after you change it there.</p>
      <MutationError error={rotated.error} />
      <Async q={q} what="secrets" rows={3}>
        {(v) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
              <thead><tr className="border-b border-line text-xs text-muted">{['Name', 'Used for', 'State', 'Last rotated', ''].map((h) => <th key={h || 'x'} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}</tr></thead>
              <tbody>
                {v.secrets.map((s) => (
                  <tr key={s.name} data-secret={s.name} className="border-b border-line align-top last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-mono text-xs font-medium">{s.name}</th>
                    <td className="py-2 pr-3 text-muted">{s.usedBy}</td>
                    <td className="py-2 pr-3"><StatusBadge status={s.set ? 'active' : 'draft'} label={s.set ? 'Set' : 'Missing'} /></td>
                    <td className="py-2 pr-3">{s.lastRotatedAt ? <><Time iso={s.lastRotatedAt} />{s.lastRotatedBy ? <span className="block text-xs text-muted">by {s.lastRotatedBy}</span> : null}</> : <span className="text-muted">Not recorded</span>}</td>
                    <td className="py-2"><Can need="owner">{s.set ? <button type="button" className="btn btn-secondary" disabled={rotated.isPending} onClick={() => rotated.mutate(s.name)}>Mark rotated</button> : null}</Can></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Async>
    </section>
  );
}
