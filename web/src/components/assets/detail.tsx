'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Can, MutationError } from '@/components/app';
import { uploadFile } from '@/components/brand/data';
import { api, unwrap } from '@/lib/api/client';
import { formatDateOnly } from '@/lib/time';
import { clock, FOLDERS, folderName, isImage, videoSeconds, refreshAssets, type Asset, type Folder, type Rights } from './data';
import { RightsBadge, rightsNote } from './rights';
import { cleanRights, RightsFields } from './rights-fields';

const PROOF_TYPES = 'application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp';
const yesNo = (v: boolean | undefined) => (v === undefined ? 'Not recorded' : v ? 'Yes' : 'No');

/** One asset: its rights record, proof, and the actions on it (edit rights, attach proof, archive or restore). */
export function AssetDetail({ brandId, asset, onClose }: { brandId: string; asset: Asset; onClose: () => void }) {
  const id = useId();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const r = asset.rights;
  const v = asset.rightsView;
  const act = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => refreshAssets(client, brandId),
  });
  const path = { params: { path: { brandId, id: asset.id } } };
  const attach = (f: File) =>
    act.mutate(async () => {
      const p = await uploadFile(brandId, f);
      return unwrap(api.POST('/api/brands/{brandId}/knowledge/assets/{id}/proof', { ...path, body: { sourceId: p.id } }));
    });
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-4 text-sm"><dt className="text-muted">{label}</dt><dd className="text-right font-medium break-words">{value}</dd></div>
  );
  const needsConsent = v.state === 'no_consent';

  return (
    <aside aria-label={`${asset.name} details`} className="panel grid content-start gap-4 p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 text-lg font-semibold break-words">{asset.name}</h2>
        <button type="button" className="btn btn-quiet h-8" onClick={onClose}>Close<span className="sr-only"> details of {asset.name}</span></button>
      </div>
      {isImage(asset) ? <img src={asset.source.downloadUrl} alt="" className="max-h-56 w-full rounded-md bg-surface object-contain" /> : null}
      {asset.kind === 'video' ? (
        <div className="grid gap-1.5">
          {/* the poster frame stands in until the owner plays it; the file is the one that will be posted */}
          <video src={asset.source.downloadUrl} poster={asset.posterUrl ?? undefined} controls preload="none" aria-label={`${asset.name}, video`} className="max-h-56 w-full rounded-md bg-surface" />
          <p className="num text-sm text-muted">{[videoSeconds(asset) ? clock(videoSeconds(asset)!) : null, (() => { const v = (asset.source.meta as { video?: { width?: number; height?: number } }).video; return v?.width ? `${v.width} × ${v.height}` : null; })()].filter(Boolean).join(' · ')}</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <RightsBadge asset={asset} />
        {asset.archivedAt ? <span className="text-sm text-muted">Archived {formatDateOnly(asset.archivedAt)}</span> : null}
      </div>
      <p className={`text-sm ${v.blocked && !asset.archivedAt ? 'text-danger' : 'text-muted'}`}>{rightsNote(asset)}</p>

      {editing ? (
        <EditRights key={asset.id} brandId={brandId} asset={asset} onDone={() => setEditing(false)} />
      ) : (
        <>
          <dl className="grid gap-2">
            {row('Folder', folderName(asset.folder))}
            {row('Tags', asset.tags.length ? asset.tags.join(', ') : 'None')}
            {row('Owner', r.owner || 'Not recorded')}
            {row('Licence', r.licence || 'None on file')}
            {row('Territory', r.territory || 'Not recorded')}
            {row('Channels', r.channels?.length ? r.channels.join(', ') : 'Any')}
            {row('Commercial use', yesNo(r.commercialUse))}
            {row('Paid use', yesNo(r.paidUse))}
            {row('Term', r.term || 'Not recorded')}
            {row('Licence ends', r.expiresAt ? formatDateOnly(r.expiresAt) : 'Does not end')}
            <div className="flex justify-between gap-4 text-sm">
              <dt className="text-muted">Proof</dt>
              <dd className="text-right font-medium break-words">
                {asset.proof ? <a className="text-action underline" href={asset.proof.downloadUrl} target="_blank" rel="noreferrer">{asset.proof.filename}</a> : 'Not attached'}
              </dd>
            </div>
          </dl>
          <Can need="editor"><div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>Edit rights</button>
            <label className="btn btn-secondary cursor-pointer has-[:focus-visible]:outline-2">
              {asset.proof ? 'Replace proof' : needsConsent ? 'Attach consent proof' : 'Attach proof'}
              <input id={`${id}-proof`} type="file" accept={PROOF_TYPES} className="sr-only" disabled={act.isPending} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) attach(f); }} />
            </label>
            {asset.archivedAt ? (
              <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => act.mutate(() => unwrap(api.POST('/api/brands/{brandId}/knowledge/assets/{id}/restore', path)))}>Restore</button>
            ) : (
              <button type="button" className="btn btn-secondary" disabled={act.isPending} onClick={() => act.mutate(() => unwrap(api.POST('/api/brands/{brandId}/knowledge/assets/{id}/archive', path)))}>Archive</button>
            )}
          </div></Can>
          {needsConsent ? <p className="text-sm text-muted">People photos need their consent. Attaching the signed release or their message records it and lifts the block.</p> : null}
        </>
      )}
      {act.isPending ? <p role="status" className="text-sm text-muted">Saving…</p> : null}
      <MutationError error={act.error} />
    </aside>
  );
}

function EditRights({ brandId, asset, onDone }: { brandId: string; asset: Asset; onDone: () => void }) {
  const id = useId();
  const client = useQueryClient();
  const [name, setName] = useState(asset.name);
  const [folder, setFolder] = useState<Folder | ''>(asset.folder ?? '');
  const [tags, setTags] = useState(asset.tags.join(', '));
  const [rights, setRights] = useState<Rights>(asset.rights);
  const save = useMutation({
    mutationFn: () =>
      unwrap(api.PATCH('/api/brands/{brandId}/knowledge/assets/{id}', {
        params: { path: { brandId, id: asset.id } },
        body: { name: name.trim() || null, folder: folder || null, tags: tags.split(',').map((t) => t.trim()).filter(Boolean), rights: cleanRights(rights) },
      })),
    onSuccess: async () => {
      await refreshAssets(client, brandId);
      onDone();
    },
  });
  return (
    <form aria-label={`Edit ${asset.name}`} className="grid gap-4 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="field">
        <label htmlFor={`${id}-name`} className="label">Name</label>
        <input id={`${id}-name`} className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-folder`} className="label">Folder</label>
        <select id={`${id}-folder`} className="input" value={folder} onChange={(e) => setFolder(e.target.value as Folder | '')}>
          <option value="">No folder</option>
          {FOLDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-tags`} className="label">Tags</label>
        <input id={`${id}-tags`} className="input" value={tags} onChange={(e) => setTags(e.target.value)} />
        <p className="hint">Separate with commas.</p>
      </div>
      <RightsFields value={rights} onChange={setRights} showPeople={asset.rights.modelRelease !== true} />
      <MutationError error={save.error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn btn-quiet" onClick={onDone} disabled={save.isPending}>Cancel</button>
      </div>
    </form>
  );
}
