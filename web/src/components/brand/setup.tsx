'use client';

import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Async, Can, PageHeader, ReadOnlyNote, useBrand, useBrandId } from '@/components/app';
import { AskCard } from './ask';
import { ReadinessCard } from './book';
import { useBook, useImports } from './data';
import { ProductsPanel } from './products';
import { SegmentsPanel } from './segments';
import { SourcesScreen } from './sources';

export const STEPS = [
  ['basics', 'Basics'], ['sources', 'Sources'], ['voice', 'Voice'], ['products', 'Products'], ['audience', 'Audience'], ['channels', 'Channels'], ['review', 'Review'],
] as const;
export type StepKey = (typeof STEPS)[number][0];

const HELP: Record<StepKey, string> = {
  basics: 'The name, website and language you gave. Change them in Settings.',
  sources: 'Give Prachaar the website and files. It reads them and asks before it spends anything.',
  voice: 'How the brand should sound. Every caption uses it.',
  products: 'What the brand sells and what it costs. A price counts only once it is approved.',
  audience: 'Who the brand sells to: their pains and where they spend time.',
  channels: 'Where posts will go. An Owner or Approver connects the accounts in Posts.',
  review: 'How ready the brand is, and what each stage still needs.',
};

/** The steps of the setup, with a tick on each one that is done. `current` is lit; each links to its step. */
export function Stepper({ current, done, href }: { current: StepKey; done: ReadonlySet<StepKey>; href?: (k: StepKey) => string }) {
  return (
    <nav aria-label="Setup steps">
      <ol className="flex flex-wrap gap-x-1 gap-y-2">
        {STEPS.map(([k, label], i) => {
          const here = k === current;
          const body = (
            <>
              <span aria-hidden className={`grid size-6 place-items-center rounded-full text-xs font-semibold ${done.has(k) ? 'bg-success-bg text-success' : here ? 'bg-action text-action-ink' : 'bg-surface text-muted'}`}>
                {done.has(k) ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span>{label}</span>
              {done.has(k) ? <span className="sr-only"> (done)</span> : null}
            </>
          );
          const cls = `flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium ${here ? 'bg-surface text-ink' : 'text-muted hover:text-ink'}`;
          return (
            <li key={k}>
              {href ? <Link href={href(k)} aria-current={here ? 'step' : undefined} className={cls}>{body}</Link> : <span aria-current={here ? 'step' : undefined} className={cls}>{body}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Which steps are done, read from the brand's own data (the readiness criteria and import runs), so leaving and returning loses nothing. */
function useDone(brandId: string): Set<StepKey> {
  const book = useBook(brandId);
  const imports = useImports(brandId);
  const brand = useBrand(brandId);
  const passes = (label: string) => book.data?.readiness.dimensions.flatMap((d) => d.criteria).find((c) => c.label === label)?.pass === true;
  const done = new Set<StepKey>();
  if (brand.data) done.add('basics');
  if (imports.data?.some((r) => r.state === 'completed')) done.add('sources');
  if (passes('Approved voice traits')) done.add('voice');
  if (passes('At least one product')) done.add('products');
  if (passes('A segment with an approved problem and desired outcome') || book.data?.sections.find((s) => s.key === 'audience')?.facts.length) done.add('audience');
  if (book.data && !book.data.readiness.stages.some((s) => s.blocked)) done.add('review');
  return done;
}

/** The setup wizard of a brand that exists: the step is in the address (?step=) and in this browser, so it resumes where it was left. */
export function SetupWizard() {
  const brandId = useBrandId()!;
  const asked = useSearchParams().get('step');
  const [stored, setStored] = useState<string | null>(null);
  const key = `setup-step:${brandId}`;
  useEffect(() => setStored(localStorage.getItem(key)), [key]);
  const step = (STEPS.find(([k]) => k === (asked ?? stored))?.[0] ?? 'basics') as StepKey;
  useEffect(() => { localStorage.setItem(key, step); }, [key, step]);
  const done = useDone(brandId);
  const at = STEPS.findIndex(([k]) => k === step);
  const to = (k: StepKey) => `/app/b/${brandId}/brand/setup?step=${k}`;

  return (
    <>
      <PageHeader title="Set up the brand" description="Tell Prachaar about the business once. It reads your sources, asks about the gaps and scores how ready the brand is. Every change saves at once; leave and come back to the same step." />
      <div className="grid gap-6">
        <Stepper current={step} done={done} href={to} />
        <section aria-labelledby="setup-step" className="grid gap-5">
          <div className="grid gap-1">
            <h2 id="setup-step" className="text-lg font-semibold">Step {at + 1} of {STEPS.length}: {STEPS[at]![1]}</h2>
            <p className="max-w-[65ch] text-muted">{HELP[step]}</p>
          </div>
          <StepBody step={step} brandId={brandId} />
        </section>
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-5">
          {at > 0 ? <Link href={to(STEPS[at - 1]![0])} className="btn btn-quiet"><ArrowLeft className="size-4" aria-hidden /> Back</Link> : null}
          {at < STEPS.length - 1 ? (
            <Link href={to(STEPS[at + 1]![0])} className="btn btn-primary">Continue to {STEPS[at + 1]![1].toLowerCase()} <ArrowRight className="size-4" aria-hidden /></Link>
          ) : (
            <Link href={`/app/b/${brandId}`} className="btn btn-primary">Finish and open Today <ArrowRight className="size-4" aria-hidden /></Link>
          )}
        </div>
      </div>
    </>
  );
}

function StepBody({ step, brandId }: { step: StepKey; brandId: string }) {
  const brand = useBrand(brandId);
  const book = useBook(brandId);
  const review = (s: string) => `/app/b/${brandId}/brand/review?section=${s}`;
  switch (step) {
    case 'basics':
      return (
        <dl className="panel grid max-w-xl gap-x-6 gap-y-2 p-5 sm:grid-cols-[8rem_1fr]">
          <dt className="text-sm text-muted">Name</dt><dd className="break-words">{brand.data?.name ?? '…'}</dd>
          <dt className="text-sm text-muted">Website</dt><dd className="break-all">{brand.data?.website ?? 'None yet'}</dd>
          <dt className="text-sm text-muted">Main language</dt><dd>{brand.data?.defaultLanguage === 'ne' ? 'Nepali' : 'English'}</dd>
          <dt className="text-sm text-muted">Timezone</dt><dd>{brand.data?.timezone ?? '…'}</dd>
        </dl>
      );
    case 'sources':
      return <SourcesScreen embedded />;
    case 'voice':
      return (
        <Async q={book} what="voice setup" rows={2}>
          {(b) => {
            const traits = b.readiness.dimensions.flatMap((d) => d.criteria).find((c) => c.label === 'Approved voice traits');
            return traits?.pass ? (
              <p className="panel max-w-xl p-5">The voice traits are approved. <Link href={review('voice')} className="text-action underline">Change them in Review</Link>, or continue.</p>
            ) : (
              <Can need="editor" fallback={<ReadOnlyNote need="editor" />}>
                <div className="max-w-2xl"><AskCard brandId={brandId} ask={{ section: 'voice', fields: ['traits'], subjectId: null, subjectName: null }} fixPath={review('voice')} /></div>
              </Can>
            );
          }}
        </Async>
      );
    case 'products':
      return <ProductsPanel brandId={brandId} bare />;
    case 'audience':
      return <SegmentsPanel brandId={brandId} />;
    case 'channels':
      return (
        <div className="panel grid max-w-xl gap-3 p-5">
          <p>Channels are the Facebook and Instagram accounts posts go out on. They are connected in Publish, by an Owner, and nothing is sent until a post is approved.</p>
          <Can need="owner" fallback={<ReadOnlyNote need="owner" />}>
            <div><Link href={`/app/b/${brandId}/publish/channels`} className="btn btn-secondary">Open Channels in Publish</Link></div>
          </Can>
        </div>
      );
    case 'review':
      return (
        <Async q={book} what="readiness" rows={4}>
          {(b) => <ReadinessCard r={b.readiness} brandId={brandId} />}
        </Async>
      );
  }
}
