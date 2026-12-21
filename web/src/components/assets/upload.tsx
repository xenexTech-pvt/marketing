'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { MutationError } from '@/components/app';
import { uploadFile } from '@/components/brand/data';
import { api, unwrap } from '@/lib/api/client';
import { FOLDERS, refreshAssets, type Asset, type Folder, type Rights } from './data';
import { cleanRights, RightsFields } from './rights-fields';

const IMAGE_TYPES = 'video/mp4,video/quicktime,.mov,.mp4,image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg';
const PROOF_TYPES = 'application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp';
const KINDS = [['video','Video'], ['photo', 'Photo or product image'], ['logo', 'Logo'], ['other', 'Other image']] as const;

/** Uploads a photo or product image with its rights record, and optionally the file that proves them. */
export function UploadPanel({ brandId, onDone, onCancel }: { brandId: string; onDone: (a: Asset) => void; onCancel: () => void }) {
  const id = useId();
  const client = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const proof = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('photo');
  const [folder, setFolder] = useState<Folder | ''>('');
  const [tags, setTags] = useState('');
  const [rights, setRights] = useState<Rights>({});
  const [chosen, setChosen] = useState<File | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);

  const people = rights.modelRelease === false;
  const isVideo = !!chosen && /\.(mp4|mov)$/i.test(chosen.name);
  const tooBig = chosen && chosen.size > (isVideo ? 300 : 25) * 1024 * 1024 ? `This file is larger than ${isVideo ? 300 : 25} MB, the most Prachaar takes for ${isVideo ? 'a video' : 'an image'}.` : null;
  const save = useMutation({
    mutationFn: async () => {
      const picture = await uploadFile(brandId, chosen!, setPct);
      let asset = await unwrap(api.POST('/api/brands/{brandId}/knowledge/assets', {
        params: { path: { brandId } },
        body: {
          sourceId: picture.id, kind, name: name.trim() || undefined, folder: folder || null,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean), rights: cleanRights(rights),
        },
      }));
      if (proofFile) {
        const p = await uploadFile(brandId, proofFile);
        asset = await unwrap(api.POST('/api/brands/{brandId}/knowledge/assets/{id}/proof', { params: { path: { brandId, id: asset.id } }, body: { sourceId: p.id } }));
      }
      return asset;
    },
    onSuccess: async (a) => {
      await refreshAssets(client, brandId);
      onDone(a);
    },
    onSettled: () => setPct(null),
  });

  return (
    <form
      aria-label="Upload an asset" className="panel grid gap-5 p-5"
      onSubmit={(e) => { e.preventDefault(); if (chosen && !tooBig) save.mutate(); }}
    >
      <div className="grid gap-1">
        <h2 className="text-lg font-semibold">Upload an asset</h2>
        <p className="max-w-[65ch] text-sm text-muted">Say who owns it and where it may be used. Approvals check this record, so a photo with no licence cannot be posted.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label htmlFor={`${id}-file`} className="label">Image or video file</label>
          <input ref={file} id={`${id}-file`} type="file" accept={IMAGE_TYPES} required className="input py-1.5" aria-describedby={`${id}-file-hint`} onChange={(e) => { const f = e.target.files?.[0] ?? null; setChosen(f); if(f) setKind(/\.(mov|mp4)$/i.test(f.name)?'video':kind==='video'?'photo':kind); if (f && !name) setName(f.name.replace(/\.[^.]+$/, '')); }} />
          <p id={`${id}-file-hint`} className="hint">Images: PNG, JPEG, WebP or SVG, up to 25 MB. Videos: H.264 MP4 or MOV, up to 300 MB.</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-name`} className="label">Name</label>
          <input id={`${id}-name`} className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-kind`} className="label">What it is</label>
          <select id={`${id}-kind`} className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-folder`} className="label">Folder</label>
          <select id={`${id}-folder`} className="input" value={folder} onChange={(e) => setFolder(e.target.value as Folder | '')}>
            <option value="">No folder</option>
            {FOLDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field sm:col-span-2">
          <label htmlFor={`${id}-tags`} className="label">Tags</label>
          <input id={`${id}-tags`} className="input" value={tags} onChange={(e) => setTags(e.target.value)} aria-describedby={`${id}-tags-hint`} />
          <p id={`${id}-tags-hint`} className="hint">Separate with commas. Example: tin, front, studio</p>
        </div>
      </div>
      <RightsFields value={rights} onChange={setRights} />
      <div className="field max-w-xl">
        <label htmlFor={`${id}-proof`} className="label">{people ? 'Consent proof' : 'Licence proof'} (optional)</label>
        <input ref={proof} id={`${id}-proof`} type="file" accept={PROOF_TYPES} className="input py-1.5" aria-describedby={`${id}-proof-hint`} onChange={(e) => setProofFile(e.target.files?.[0] ?? null)} />
        <p id={`${id}-proof-hint`} className="hint">
          {people ? 'The signed release or the message in which the person agreed. Without it the photo stays blocked.' : 'The licence or receipt, as a PDF or an image. It is kept with the asset.'}
        </p>
      </div>
      <MutationError error={save.error} />
      {tooBig ? <p role="alert" className="text-sm text-danger">{tooBig}</p> : null}
      {pct !== null ? <div role="progressbar" aria-label="Uploading" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-1 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div> : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-primary" disabled={!chosen || !!tooBig || save.isPending}>{save.isPending ? 'Uploading…' : 'Upload asset'}</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={save.isPending}>Cancel</button>
      </div>
    </form>
  );
}
