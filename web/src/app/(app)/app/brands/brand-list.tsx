'use client';

import { ArrowRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { PageHeader, StateBlock, StatusBadge, Time, useBrands, useCan, viewStateOf } from '@/components/app';
import { useChannels } from '@/components/publish/lib';
import type { Schemas } from '@/lib/api/client';
import { label } from '@/lib/labels';

export function BrandList() {
  const brands = useBrands();
  const newBrand = (
    <Link href="/app/brands/new" className="btn btn-primary">
      <Plus className="size-4" strokeWidth={2} aria-hidden />
      New brand
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Brands"
        description="Every brand and the accounts it posts to. Create a post for one, or open it."
        actions={brands.data?.length ? newBrand : undefined}
      />
      {brands.isPending ? <StateBlock state="loading" rows={4} title="Loading brands" /> : null}
      {brands.isError ? (
        <StateBlock
          state={viewStateOf(brands.error)}
          title="The brands could not be loaded"
          action={
            <button type="button" className="btn btn-secondary" onClick={() => brands.refetch()} disabled={brands.isFetching}>
              {brands.isFetching ? 'Trying…' : 'Try again'}
            </button>
          }
        >
          Prachaar’s server did not answer. Your brands are safe; try again in a moment.
        </StateBlock>
      ) : null}
      {brands.data && !brands.data.length ? (
        <StateBlock state="empty" title="No brands yet" action={newBrand}>
          Add the brand you market: its name and website. Prachaar then reads the site and your files to build its brand kit.
        </StateBlock>
      ) : null}
      {brands.data?.length ? (
        <ul aria-label="Brands" className="panel divide-y divide-line overflow-hidden">
          {brands.data.map((b) => (
            <li key={b.id}>
              <Link
                href={`/app/b/${b.id}`}
                className="group flex items-center gap-4 px-4 py-3.5 transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--theme-ink)_4%,transparent)] focus-visible:-outline-offset-2 sm:px-5"
              >
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-md bg-surface font-semibold text-brand">
                  {[...b.name.trim()][0]?.toUpperCase()}
                </span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="font-semibold break-words">{b.name}</span>
                  <span className="text-sm break-all text-muted">{b.website ? b.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : 'No website yet'}</span>
                </span>
                {b.status === 'archived' ? <StatusBadge status="archived" /> : null}
                <span className="num hidden text-sm text-muted sm:block">Added <Time iso={b.createdAt} tz={b.timezone} year /></span>
                <ArrowRight className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink" strokeWidth={1.75} aria-hidden />
              </Link>
              {b.status === 'archived' ? null : <Accounts brand={b} />}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** The accounts a brand posts to, which of them need someone, and the way to post to them. */
function Accounts({ brand }: { brand: Schemas['Brand'] }) {
  const q = useChannels(brand.id);
  const canPost = useCan('editor', brand.id);
  const canConnect = useCan('approver', brand.id);
  const list = q.data?.filter((c) => c.status !== 'disabled') ?? [];
  const connect = `/app/b/${brand.id}/publish/channels`;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 pb-4 sm:pr-5 sm:pl-[4.5rem]">
      <div className="min-w-0 flex-1 basis-56 text-sm">
        {q.isError ? <p className="text-muted">The accounts could not be loaded.</p> : null}
        {q.data && !list.length ? <p className="text-muted">No account is connected yet.</p> : null}
        {list.length ? (
          <ul aria-label={`Accounts of ${brand.name}`} className="flex flex-wrap gap-x-4 gap-y-1">
            {list.map((c) => (
              <li key={c.id} className="break-words">
                <span className="font-medium">{label(c.platform)}</span> <span className="text-muted">{c.accountName}</span>
                {c.status === 'needs_reconnect' ? <span className="font-medium text-danger"> needs reconnecting</span> : c.mode === 'manual' ? <span className="text-muted"> (by hand)</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {list.length && canPost ? <Link href={`/app/b/${brand.id}/publish/new`} className="btn btn-primary">Create a post<span className="sr-only"> for {brand.name}</span></Link> : null}
      {q.data && canConnect && (!list.length || list.some((c) => c.status === 'needs_reconnect')) ? <Link href={connect} className="btn btn-secondary">{list.length ? 'Reconnect' : 'Connect accounts'}<span className="sr-only"> for {brand.name}</span></Link> : null}
    </div>
  );
}
