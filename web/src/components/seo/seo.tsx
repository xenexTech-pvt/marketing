'use client';

import { useState } from 'react';
import { Async, PageHeader, ReadOnlyNote, useBrandId } from '@/components/app';
import { Geo } from './geo';
import { useOverview } from './lib';
import { Technical } from './technical';
import { Topics } from './topics';

const TABS = [['technical', 'Technical SEO'], ['topics', 'Keywords and content'], ['geo', 'AI search visibility']] as const;
type Tab = (typeof TABS)[number][0];

export function Seo() {
  const brandId = useBrandId()!;
  const [tab, setTab] = useState<Tab>('technical');
  const q = useOverview(brandId);
  return (
    <>
      <PageHeader
        title="SEO and GEO"
        description="What stops search and AI assistants from finding and quoting the brand correctly, from its own site and its approved facts. Nothing here is a ranking: numbers are measured or counted, and unknown stays unknown."
      />
      <ReadOnlyNote need="editor" />
      <Async q={q} what="SEO and GEO workspace">
        {(o) => (
          <div className="grid gap-6">
            <div role="tablist" aria-label="SEO and GEO" className="flex flex-wrap gap-1 border-b border-line">
              {TABS.map(([id, label]) => (
                <button
                  key={id} type="button" role="tab" aria-selected={tab === id}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {tab === 'technical' ? <Technical brandId={brandId} o={o} /> : tab === 'topics' ? <Topics brandId={brandId} o={o} /> : <Geo brandId={brandId} o={o} />}
          </div>
        )}
      </Async>
    </>
  );
}
