'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Async, Can, MoneyText, MutationError, PageHeader, ReadOnlyNote, StatusBadge, useAct, useBrandId } from '@/components/app';
import { Budget, Prompt } from './budget-prompt';
import { setRole, useRoles, type AiRole } from './lib';

export function RolesView() {
  const brandId = useBrandId()!;
  const q = useRoles(brandId);
  const qc = useQueryClient();
  const act = useAct<{ role: AiRole['key']; enabled: boolean }>(['roles', brandId], async (v) => {
    qc.setQueryData(['roles', brandId], await setRole(brandId, v.role, v.enabled));
  });
  return (
    <>
      <PageHeader
        title="AI roles"
        description="The specialists the product's AI work is done by. A role is a contract: what it is for, what it may do, what it has spent this month and the budget it may spend. The prompt is data: an Owner edits it, every edit is a version, and any version can be made active again. Models are given no tools; the product does each action. Switching a role off stops its calls for this brand: runs that need it fail and can be retried once it is on."
      />
      <ReadOnlyNote need="owner" />
      <MutationError error={act.error} />
      <Async q={q} what="AI roles" rows={4}>
        {(d) => (
          <ul className="grid gap-4 lg:grid-cols-2" aria-label="AI roles">
            {d.roles.map((r) => (
              <li key={r.key} data-role={r.key} className="panel grid content-start gap-3 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-lg font-semibold">{r.name}</h2>
                  {!r.inUse ? <StatusBadge status="draft" label="Not used yet" /> : <StatusBadge status={r.enabled ? 'active' : 'paused'} label={r.enabled ? 'On' : 'Off'} />}
                  <Can need="owner">
                    <label className="ml-auto inline-flex items-center gap-2 text-sm">
                      <input
                        type="checkbox" role="switch" className="size-4" checked={r.enabled} disabled={act.isPending}
                        onChange={(e) => act.mutate({ role: r.key, enabled: e.target.checked })}
                      />
                      <span>{r.name} on for this brand</span>
                    </label>
                  </Can>
                </div>
                <p className="text-sm">{r.purpose}</p>
                <div>
                  <p className="text-xs font-semibold text-muted">May</p>
                  <ul className="list-disc pl-5 text-sm">{r.allowedActions.map((a) => <li key={a}>{a}</li>)}</ul>
                </div>
                <p className="text-sm"><span className="text-xs font-semibold text-muted">Never: </span>{r.excludes}</p>
                <dl className="grid grid-cols-3 gap-3 border-t border-line pt-3 text-sm">
                  <div><dt className="text-xs text-muted">Model</dt><dd className="font-mono text-xs break-all">{r.model ?? 'Not configured'}</dd></div>
                  <div><dt className="text-xs text-muted">Calls this month</dt><dd className="num">{r.calls}</dd></div>
                  <div><dt className="text-xs text-muted">Spent this month</dt><dd><MoneyText value={r.spend} /></dd></div>
                </dl>
                <Budget role={r} />
                <Prompt role={r} />
              </li>
            ))}
          </ul>
        )}
      </Async>
    </>
  );
}
