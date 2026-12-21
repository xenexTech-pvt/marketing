'use client';

import Link from 'next/link';
import { FileImage, Search } from 'lucide-react';
import { useState } from 'react';
import { Async, PageHeader, StateBlock, useBrandId } from '@/components/app';
import { formatDateOnly } from '@/lib/time';
import { AssetDetail } from './detail';
import {
  FOLDERS,
  folderName,
  isImage,
  NO_FILTERS,
  STATES,
  useLibrary,
  type Asset,
  type Filters,
  type Folder,
  type Library,
  type RightsState,
} from './data';
import { RightsBadge } from './rights';
import { UploadPanel } from './upload';

/** The brand's creative assets with their rights. Approvals and Studio read the same record this screen edits. */
export function AssetLibrary() {
  const brandId = useBrandId()!;
  const [picked, pick] = useState<string[]>([]);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [uploading, setUploading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const lib = useLibrary(brandId, filters);
  const set = (p: Partial<Filters>) => setFilters((f) => ({ ...f, ...p }));
  const open = lib.data?.items.find((a) => a.id === openId) ?? null;
  const filtered = filters.q.trim() !== '' || filters.folder !== '' || filters.state !== '';

  return (
    <>
      <PageHeader
        title="Assets"
        description="Logos, photos and product images with their rights. Approvals check this record, not anyone’s memory."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            aria-expanded={uploading}
            onClick={() => {
              setUploading(true);
              setOpenId(null);
            }}
          >
            Upload asset
          </button>
        }
      />
      <div className="grid gap-6">
        {uploading ? (
          <UploadPanel
            brandId={brandId}
            onCancel={() => setUploading(false)}
            onDone={(a) => {
              setUploading(false);
              setFilters(NO_FILTERS);
              setOpenId(a.id);
            }}
          />
        ) : null}
        <Async q={lib} what="asset library" rows={4}>
          {(data) => (
            <>
              {picked.length > 0 && (
                <Link className="btn btn-primary" href={'/app/b/' + brandId + '/studio?media=' + picked.join(',')}>
                  Make a post ({picked.length})
                </Link>
              )}
              <Alerts data={data} filters={filters} onShow={(state) => set({ state, archived: false })} />
              {data.counts.total === 0 && data.counts.archived === 0 ? (
                <StateBlock
                  state="empty"
                  title="No assets yet"
                  action={
                    <button type="button" className="btn btn-primary" onClick={() => setUploading(true)}>
                      Upload an asset
                    </button>
                  }
                >
                  Upload a logo and product photos. Each upload asks for its owner, licence and where it may be used.
                </StateBlock>
              ) : (
                <div className="grid items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
                  <Filter data={data} filters={filters} set={set} />
                  <div className="grid gap-4">
                    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
                      <section aria-labelledby="lib-items" className="grid content-start gap-4">
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <h2 id="lib-items" className="text-lg font-semibold">
                            {filters.archived ? 'Archived' : 'Assets'} ({data.items.length})
                          </h2>
                          <div className="field w-full sm:w-72">
                            <label htmlFor="lib-q" className="label">
                              Search assets
                            </label>
                            <div className="relative">
                              <Search
                                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
                                aria-hidden
                              />
                              <input
                                id="lib-q"
                                type="search"
                                className="input pl-9"
                                placeholder="Name, tag, owner"
                                value={filters.q}
                                onChange={(e) => set({ q: e.target.value })}
                              />
                            </div>
                          </div>
                        </div>
                        {data.items.length === 0 ? (
                          <StateBlock state="empty" size="inline" title={filtered ? 'Nothing matches' : 'Nothing archived'}>
                            {filtered
                              ? 'No asset fits this search and filter.'
                              : 'Assets you archive appear here, and can be restored.'}
                            {filtered ? (
                              <>
                                {' '}
                                <button
                                  type="button"
                                  className="underline"
                                  onClick={() => setFilters({ ...NO_FILTERS, archived: filters.archived })}
                                >
                                  Clear the filters
                                </button>
                              </>
                            ) : null}
                          </StateBlock>
                        ) : (
                          <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                            {data.items.map((a) => (
                              <div key={a.id}>
                                {!a.rightsView.blocked && (
                                  <label className="flex gap-2 py-2 text-sm">
                                    <input
                                      type="checkbox"
                                      checked={picked.includes(a.id)}
                                      aria-label={'Select ' + a.name}
                                      onChange={(e) => pick(e.target.checked ? [...picked, a.id] : picked.filter((id) => id !== a.id))}
                                    />
                                    Select
                                  </label>
                                )}
                                <Card
                                  asset={a}
                                  selected={a.id === openId}
                                  onOpen={() => {
                                    setOpenId(a.id);
                                    setUploading(false);
                                  }}
                                />
                              </div>
                            ))}
                          </ul>
                        )}
                      </section>
                      {open ? <AssetDetail key={open.id} brandId={brandId} asset={open} onClose={() => setOpenId(null)} /> : null}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </Async>
      </div>
    </>
  );
}

/** A banner for licences that end soon or already have, with a shortcut to them. */
function Alerts({ data, filters, onShow }: { data: Library; filters: Filters; onShow: (s: RightsState) => void }) {
  const expired = data.counts.byState.expired ?? 0;
  const expiring = data.counts.byState.expiring ?? 0;
  if (!expired && !expiring) return null;
  const soonest = data.items
    .filter((a) => a.rightsView.state === 'expiring')
    .sort((a, b) => a.rightsView.expiresAt!.localeCompare(b.rightsView.expiresAt!))[0];
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-[color-mix(in_oklab,var(--theme-highlight)_28%,transparent)] px-4 py-3 text-sm"
    >
      <p>
        {expired ? (
          <>
            <strong>
              {expired} licence{expired === 1 ? ' has' : 's have'} ended.
            </strong>{' '}
            Posts that use {expired === 1 ? 'it are' : 'them are'} blocked at approval.{' '}
          </>
        ) : null}
        {expiring ? (
          <>
            {expiring} licence{expiring === 1 ? ' ends' : 's end'} within 30 days
            {soonest && !filters.q && !filters.state && !filters.folder
              ? `, the first on ${formatDateOnly(soonest.rightsView.expiresAt!)}`
              : ''}
            . Posts that use {expiring === 1 ? 'it' : 'them'} are held once it ends.
          </>
        ) : null}
      </p>
      <div className="flex gap-2">
        {expired ? (
          <button type="button" className="btn btn-secondary" onClick={() => onShow('expired')}>
            Show expired
          </button>
        ) : null}
        {expiring ? (
          <button type="button" className="btn btn-secondary" onClick={() => onShow('expiring')}>
            Show expiring
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Filter({ data, filters, set }: { data: Library; filters: Filters; set: (p: Partial<Filters>) => void }) {
  const { byFolder, byState, total, archived } = data.counts;
  const item = (active: boolean, label: string, count: number, onClick: () => void) => (
    <li key={label}>
      <button
        type="button"
        aria-pressed={active}
        onClick={onClick}
        className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm ${active ? 'bg-[color-mix(in_oklab,var(--theme-brand)_12%,transparent)] font-semibold' : 'hover:bg-[color-mix(in_oklab,var(--theme-ink)_7%,transparent)]'}`}
      >
        <span>{label}</span>
        <span className="num text-muted">{count}</span>
      </button>
    </li>
  );
  return (
    <aside aria-label="Folders and filters" className="panel grid gap-5 p-4">
      <section aria-labelledby="f-folders" className="grid gap-1.5">
        <h2 id="f-folders" className="text-sm font-semibold">
          Folders
        </h2>
        <ul className="grid gap-0.5">
          {item(!filters.archived && filters.folder === '', 'All assets', total, () => set({ folder: '', archived: false }))}
          {FOLDERS.map(([k, l]) =>
            item(!filters.archived && filters.folder === k, l, byFolder[k] ?? 0, () => set({ folder: k as Folder, archived: false })),
          )}
        </ul>
      </section>
      <section aria-labelledby="f-rights" className="grid gap-1.5">
        <h2 id="f-rights" className="text-sm font-semibold">
          Rights status
        </h2>
        <ul className="grid gap-0.5">
          {item(filters.state === '', 'Any', total, () => set({ state: '' }))}
          {STATES.map(([k, l]) => item(filters.state === k, l, byState[k] ?? 0, () => set({ state: k, archived: false })))}
        </ul>
      </section>
      <ul className="grid gap-0.5 border-t border-line pt-3">
        {item(filters.archived, 'Archived', archived, () => set({ archived: !filters.archived, folder: '', state: '' }))}
      </ul>
    </aside>
  );
}

function Card({ asset: a, selected, onOpen }: { asset: Asset; selected: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-pressed={selected}
        aria-label={`${a.name}, ${a.rightsView.blocked ? 'blocked: ' : ''}${a.rightsView.reason ?? 'rights OK'}`}
        className={`panel grid w-full overflow-hidden text-left transition-colors hover:border-line-strong ${selected ? 'outline-2 outline-brand' : ''}`}
      >
        <span className="grid h-28 place-items-center bg-[color-mix(in_oklab,var(--theme-ink)_6%,transparent)]">
          {a.posterUrl || isImage(a) ? (
            <img src={a.posterUrl ?? a.source.downloadUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <FileImage className="size-8 text-muted" aria-hidden />
          )}
        </span>
        <span className="grid gap-1.5 p-3">
          <span className="text-sm font-semibold break-words">{a.name}</span>
          <span className="flex flex-wrap items-center gap-1.5">
            <RightsBadge asset={a} />
          </span>
          <span className="text-xs text-muted">
            {folderName(a.folder)}
            {a.tags.length ? ` · ${a.tags.join(', ')}` : ''}
          </span>
        </span>
      </button>
    </li>
  );
}
