'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Async, Can, MutationError, PageHeader, ReadOnlyNote, StateBlock, StatusBadge, Time, useBrand } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { refreshAll, useProducts, Value } from './data';

type Row = Schemas['ProductRow'];
type Offer = Schemas['PriceOffer'];

const STATE: Record<Row['state'], { status: string; label: string }> = {
  verified: { status: 'approved', label: 'Verified' },
  unverified: { status: 'unverified', label: 'Not approved' },
  conflict: { status: 'conflicting', label: 'Conflict' },
  expired: { status: 'expired', label: 'Expired' },
  unknown: { status: 'draft', label: 'Unknown' },
};

function Price({ o }: { o: Offer }) {
  return <Value value={o.value} unit={o.unit} className="font-medium" />;
}

/** Where a price comes from: the quote and page it was read on, or the person who entered it. */
function Backing({ o }: { o: Offer }) {
  if (o.source)
    return (
      <span className="grid gap-0.5">
        <span className="break-words">{o.source.title ?? o.source.uri}</span>
        {o.quote ? <span className="text-xs break-words text-muted">“{o.quote}”</span> : null}
      </span>
    );
  return <span>{o.origin === 'owner' ? `Entered by ${o.verifiedBy ?? 'the owner'}` : 'No source'}</span>;
}

/** The product and price table. A price is a fact: it is quotable only once approved, so everything else is shown as waiting. */
export function ProductsPanel({ brandId, bare = false }: { brandId: string; bare?: boolean }) {
  const products = useProducts(brandId);
  return (
    <Async q={products} what="products" rows={4}>
      {(rows) => {
        const conflicts = rows.filter((r) => r.state === 'conflict');
        return (
          <div className="grid gap-5">
            {conflicts.map((r) => (
              <div key={r.id} role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border-2 border-danger/50 bg-panel p-4">
                <p className="min-w-0 flex-1 break-words">
                  Two prices found for {r.name}: {r.rivals.map((o, i) => <span key={o.factId}>{i ? ' and ' : ''}<Price o={o} /> ({o.source?.title ?? 'entered'})</span>)}. Public claims that use the price are blocked until you choose one.
                </p>
                <Link href={`/app/b/${brandId}/brand/review?section=products&status=conflicting`} className="btn btn-secondary">Resolve</Link>
              </div>
            ))}
            {rows.length ? (
              <div className="panel overflow-x-auto">
                <table aria-label="Products and prices" className="w-full min-w-[44rem] border-collapse text-left text-sm">
                  <thead className="border-b border-line text-muted">
                    <tr>
                      {['Product', 'Price', 'Valid until', 'Backed by', 'State', ''].map((h, i) => <th key={i} scope="col" className="px-4 py-2.5 font-medium">{h || <span className="sr-only">Actions</span>}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => <ProductLine key={r.id} brandId={brandId} r={r} />)}
                  </tbody>
                </table>
              </div>
            ) : (
              <StateBlock
                state="empty" title="No products yet"
                action={bare ? undefined : <Link href={`/app/b/${brandId}/brand/sources`} className="btn btn-secondary">Import from website</Link>}
              >
                Add what the brand sells, or import the website. Prachaar writes only about products you have named.
              </StateBlock>
            )}
            <p className="text-sm text-muted">
              Unknown values stay as [ask owner]. Prachaar never fills a price, warranty or certification by guessing, and a price that is not approved is never quoted in a post.{' '}
              <Link href={`/app/b/${brandId}/brand/sources`} className="text-action underline">Import from website or upload a price list</Link>.
            </p>
            <Can need="editor"><AddProduct brandId={brandId} /></Can>
          </div>
        );
      }}
    </Async>
  );
}

function ProductLine({ brandId, r }: { brandId: string; r: Row }) {
  const [open, setOpen] = useState(false);
  const o = r.price;
  const s = STATE[r.state];
  return (
    <>
      <tr data-product={r.name}>
        <th scope="row" className="px-4 py-3 align-top font-medium">
          <span className="break-words">{r.name}</span>
          {r.sku ? <span className="num block text-xs font-normal text-muted">{r.sku}</span> : null}
          {r.description ? <span className="block max-w-[32ch] text-xs font-normal break-words text-muted">{r.description}</span> : null}
        </th>
        <td className="px-4 py-3 align-top">
          {o ? <Price o={o} /> : r.state === 'conflict' ? <span className="text-muted">In conflict</span> : <span className="text-muted">[ask owner]</span>}
        </td>
        <td className="px-4 py-3 align-top">{o?.expiresAt ? <Time iso={o.expiresAt} /> : <span className="text-muted">{o ? 'No end date' : '–'}</span>}</td>
        <td className="px-4 py-3 align-top">{o ? <Backing o={o} /> : <span className="text-muted">Nothing yet</span>}</td>
        <td className="px-4 py-3 align-top"><StatusBadge status={s.status} label={s.label} /></td>
        <td className="px-4 py-3 text-right align-top">
          {r.state === 'conflict' ? null : (
            <Can need="approver" fallback={r.state === 'unverified' ? <span className="text-xs text-muted">An Approver can approve it</span> : null}>
              <button type="button" className="btn btn-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? 'Close' : o ? 'Change price' : 'Set price'}<span className="sr-only"> of {r.name}</span>
              </button>
            </Can>
          )}
        </td>
      </tr>
      {open ? (
        <tr><td colSpan={6} className="bg-[color-mix(in_oklab,var(--theme-ink)_3%,transparent)] px-4 py-4"><SetPrice brandId={brandId} r={r} done={() => setOpen(false)} /></td></tr>
      ) : null}
    </>
  );
}

function SetPrice({ brandId, r, done }: { brandId: string; r: Row; done: () => void }) {
  const client = useQueryClient();
  const brand = useBrand(brandId);
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState(r.price?.unit ?? brand.data?.currency ?? 'NPR');
  const [until, setUntil] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const t = value.trim();
      return unwrap(api.PUT('/api/brands/{brandId}/knowledge/products/{id}/price', {
        params: { path: { brandId, id: r.id } },
        // A plain number is stored as a number; the source's own wording (such as "रु ४,५००") is kept as text and never parsed.
        body: { value: /^\d+(\.\d+)?$/.test(t) ? Number(t) : t, unit: unit.trim(), language: brand.data?.defaultLanguage || 'en', expiresAt: until ? `${until}T23:59:59Z` : null },
      }));
    },
    onSuccess: async () => {
      await refreshAll(client, brandId);
      done();
    },
  });
  return (
    <form className="grid max-w-2xl gap-3" onSubmit={(e) => { e.preventDefault(); if (value.trim() && unit.trim()) save.mutate(); }}>
      <p className="text-sm text-muted">Saving makes this the approved price of {r.name}: posts may quote it until the end date. Enter only a price you have confirmed.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="field"><label htmlFor={`pv-${r.id}`} className="label">Price</label><input id={`pv-${r.id}`} className="input" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required /></div>
        <div className="field"><label htmlFor={`pu-${r.id}`} className="label">Currency</label><input id={`pu-${r.id}`} className="input" value={unit} maxLength={20} onChange={(e) => setUnit(e.target.value)} required /></div>
        <div className="field"><label htmlFor={`pe-${r.id}`} className="label">Valid until <span className="font-normal text-muted">(optional)</span></label><input id={`pe-${r.id}`} className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></div>
      </div>
      <MutationError error={save.error} />
      <div><button type="submit" className="btn btn-primary" disabled={save.isPending || !value.trim() || !unit.trim()}>{save.isPending ? 'Saving…' : 'Save price'}</button></div>
    </form>
  );
}

function AddProduct({ brandId }: { brandId: string }) {
  const client = useQueryClient();
  const brand = useBrand(brandId);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [description, setDescription] = useState('');
  const add = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/api/brands/{brandId}/knowledge/products', {
        params: { path: { brandId } },
        body: { name: name.trim(), language: brand.data?.defaultLanguage || 'en', ...(sku.trim() ? { sku: sku.trim() } : {}), ...(description.trim() ? { description: description.trim() } : {}) },
      })),
    onSuccess: async () => {
      setName(''); setSku(''); setDescription('');
      await refreshAll(client, brandId);
    },
  });
  return (
    <form className="panel grid max-w-2xl gap-4 p-5" aria-label="Add a product" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(); }}>
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Plus className="size-[1.125rem]" aria-hidden /> Add a product</h2>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <div className="field"><label htmlFor="np-name" className="label">Name</label><input id="np-name" className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} required /></div>
        <div className="field"><label htmlFor="np-sku" className="label">SKU <span className="font-normal text-muted">(optional)</span></label><input id="np-sku" className="input" value={sku} maxLength={100} onChange={(e) => setSku(e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="np-desc" className="label">Description <span className="font-normal text-muted">(optional)</span></label><textarea id="np-desc" className="input min-h-20 py-2" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
      <p className="text-sm text-muted">The price is set after the product exists, by an Approver. It is never part of this form.</p>
      <MutationError error={add.error} />
      <div><button type="submit" className="btn btn-primary" disabled={add.isPending || !name.trim()}>{add.isPending ? 'Adding…' : 'Add product'}</button></div>
    </form>
  );
}

export function ProductsScreen({ brandId }: { brandId: string }) {
  return (
    <>
      <PageHeader title="Products and prices" description="What the brand sells and what it costs. A price counts once it is approved, with where it came from and until when it is valid." />
      <ReadOnlyNote need="editor" />
      <ProductsPanel brandId={brandId} />
    </>
  );
}
