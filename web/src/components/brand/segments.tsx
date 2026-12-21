'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Async, Can, MutationError, PageHeader, ReadOnlyNote, StateBlock, useBrand } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { refreshAll, useSegments } from './data';

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

/** The audience segments Plan writes for: only what is approved. */
export function SegmentsPanel({ brandId }: { brandId: string }) {
  const segments = useSegments(brandId);
  return (
    <Async q={segments} what="audience segments" rows={3}>
      {({ items, waiting }) => (
        <div className="grid gap-5">
          {waiting ? (
            <p className="text-sm">
              {waiting} audience {waiting === 1 ? 'fact is' : 'facts are'} waiting for approval and not used yet.{' '}
              <Link href={`/app/b/${brandId}/brand/review?section=audience`} className="font-medium text-action underline">Review them</Link>
            </p>
          ) : null}
          {items.length ? (
            <ul aria-label="Audience segments" className="grid gap-3 md:grid-cols-2">
              {items.map((s) => (
                <li key={s.id} data-segment={s.name} className="panel grid content-start gap-3 p-4">
                  <h3 className="font-semibold break-words">{s.name}</h3>
                  {s.description ? <p className="text-sm break-words">{s.description}</p> : null}
                  {s.pains.length || s.problem ? (
                    <div className="grid gap-1">
                      <p className="text-sm font-medium">Pains</p>
                      <ul className="grid list-disc gap-0.5 pl-5 text-sm">{(s.pains.length ? s.pains : [s.problem!]).map((p) => <li key={p} className="break-words">{p}</li>)}</ul>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="font-medium">Channels</span>
                    {s.channels.length ? s.channels.map((c) => <span key={c} className="rounded-full bg-surface px-2.5 py-0.5">{c}</span>) : <span className="text-muted">None named</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <StateBlock state="empty" title="No audience segments yet">
              Describe who the brand sells to: their pains and where they spend time. Plan writes for approved segments only.
            </StateBlock>
          )}
          <Can need="editor"><AddSegment brandId={brandId} /></Can>
        </div>
      )}
    </Async>
  );
}

function AddSegment({ brandId }: { brandId: string }) {
  const client = useQueryClient();
  const brand = useBrand(brandId);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [pains, setPains] = useState('');
  const [channels, setChannels] = useState('');
  const add = useMutation({
    mutationFn: async () => {
      const language = brand.data?.defaultLanguage || 'en';
      const subject = await unwrap(api.POST('/api/brands/{brandId}/knowledge/subjects', { params: { path: { brandId } }, body: { type: 'segment', name: name.trim() } }));
      const put = (field: string, value: string | string[]) =>
        unwrap(api.POST('/api/brands/{brandId}/knowledge/facts', { params: { path: { brandId } }, body: { section: 'audience', subjectId: subject.id, field, value, language } }));
      if (description.trim()) await put('description', description.trim());
      for (const p of lines(pains)) await put('pains', p);
      if (lines(channels).length) await put('channels', lines(channels));
    },
    onSuccess: async () => {
      setName(''); setDescription(''); setPains(''); setChannels('');
      await refreshAll(client, brandId);
    },
  });
  const ready = name.trim() && (description.trim() || lines(pains).length || lines(channels).length);
  return (
    <form className="panel grid max-w-2xl gap-4 p-5" aria-label="Add a segment" onSubmit={(e) => { e.preventDefault(); if (ready) add.mutate(); }}>
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Plus className="size-[1.125rem]" aria-hidden /> Add a segment</h2>
      <div className="field"><label htmlFor="sg-name" className="label">Who are these customers?</label><input id="sg-name" className="input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} required /><p className="hint">Example: Tea lovers in Kathmandu</p></div>
      <div className="field"><label htmlFor="sg-desc" className="label">Description</label><textarea id="sg-desc" className="input min-h-20 py-2" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
      <div className="field"><label htmlFor="sg-pains" className="label">Pains</label><textarea id="sg-pains" className="input min-h-20 py-2" value={pains} onChange={(e) => setPains(e.target.value)} aria-describedby="sg-pains-h" /><p id="sg-pains-h" className="hint">What frustrates them today. One per line.</p></div>
      <div className="field"><label htmlFor="sg-ch" className="label">Channels</label><textarea id="sg-ch" className="input min-h-16 py-2" value={channels} onChange={(e) => setChannels(e.target.value)} aria-describedby="sg-ch-h" /><p id="sg-ch-h" className="hint">Where they spend time. One per line.</p></div>
      <p className="text-sm text-muted">Saving approves it as your answer. You can change it later in Review.</p>
      <MutationError error={add.error} />
      <div><button type="submit" className="btn btn-primary" disabled={add.isPending || !ready}>{add.isPending ? 'Saving…' : 'Save segment'}</button></div>
    </form>
  );
}

export function SegmentsScreen({ brandId }: { brandId: string }) {
  return (
    <>
      <PageHeader title="Audience segments" description="The groups of customers the brand writes for. Plan uses approved segments only." />
      <ReadOnlyNote need="editor" />
      <SegmentsPanel brandId={brandId} />
    </>
  );
}
