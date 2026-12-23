'use client';

import Link from 'next/link';
import { Async, Can, PageHeader, StateBlock, useBrandId } from '@/components/app';
import { JobRow } from './job-row';
import { PausedBanner, PauseButton } from './pause';
import { STATE, useSummary, type Job, type JobState } from './lib';

const COUNTED: JobState[] = ['scheduled', 'awaiting_manual', 'unknown', 'blocked', 'failed', 'published'];

export function Dashboard() {
  const brandId = useBrandId()!;
  const q = useSummary(brandId);
  return (
    <>
      <PageHeader
        title="Posts"
        description="Everything you have posted, and what goes out next."
        actions={<><PauseButton brandId={brandId} /><Can need="editor"><Link href={`/app/b/${brandId}/publish/new`} className="btn btn-primary">Create a post</Link></Can></>}
      />
      <PausedBanner brandId={brandId} />
      <Async q={q} what="publishing overview">
        {(s) => {
          if (!s.hasChannels) {
            return (
              <StateBlock state="empty" title="Connect an account to start" action={<Link href={`/app/b/${brandId}/publish/channels`} className="btn btn-primary">Connect an account</Link>}>
                Connect your Facebook Page or Instagram, then you can post to it from here.
              </StateBlock>
            );
          }
          const counted = COUNTED.filter((st) => s.counts[st] > 0);
          return (
            <div className="grid gap-10">
              {counted.length ? (
                <dl className="flex flex-wrap gap-2" aria-label="Jobs by state">
                  {counted.map((st) => (
                    <div key={st} className="panel flex min-w-[7.5rem] flex-col px-3 py-2">
                      <dt className="text-xs text-muted">{STATE[st].label}</dt>
                      <dd className="num text-xl font-semibold">{s.counts[st]}</dd>
                    </div>
                  ))}
                </dl>
              ) : <StateBlock state="empty" title="No posts yet">Press Create a post to make your first one.</StateBlock>}
              <Section id="now" title="Post by hand now" jobs={s.manualNow} tz={s.timezone} brandId={brandId} cta="Open and post" />
              <Section id="attention" title="Needs your attention" jobs={s.attention} tz={s.timezone} brandId={brandId} cta="Resolve" />
              <Section id="soon" title="Coming up in the next seven days" jobs={s.upcoming} tz={s.timezone} brandId={brandId} />
              <Section id="out" title="Went out" jobs={s.published} tz={s.timezone} brandId={brandId} showNext={false} />
            </div>
          );
        }}
      </Async>
    </>
  );
}

/** One kind of post; nothing when there are none. */
function Section({ id, title, jobs, tz, brandId, cta, showNext }: { id: string; title: string; jobs: Job[]; tz: string; brandId: string; cta?: string; showNext?: boolean }) {
  if (!jobs.length) return null;
  return (
    <section aria-labelledby={`${id}-h`} className="grid gap-3">
      <h2 id={`${id}-h`} className="text-xl font-semibold">{title}</h2>
      <ul className="grid gap-3">{jobs.map((j) => <JobRow key={j.id} job={j} tz={tz} brandId={brandId} cta={cta} showNext={showNext} />)}</ul>
    </section>
  );
}
