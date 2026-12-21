'use client';

import { Can, MutationError } from '@/components/app';
import { api, unwrap } from '@/lib/api/client';
import { useAct, useSettings } from './lib';

/** Pause all or Resume, for the page header. Nothing is sent while the brand is paused; scheduling still works. */
export function PauseButton({ brandId }: { brandId: string }) {
  const q = useSettings(brandId);
  const set = useAct(brandId, (paused: boolean) => unwrap(api.POST('/api/brands/{brandId}/publish/pause', { params: { path: { brandId } }, body: { paused } })));
  if (!q.data) return null;
  const paused = q.data.paused;
  return (
    <Can need="approver">
      <button type="button" className={paused ? 'btn btn-primary' : 'btn btn-danger'} disabled={set.isPending} onClick={() => set.mutate(!paused)}>
        {paused ? 'Resume publishing' : 'Pause all'}
      </button>
      <MutationError error={set.error} />
    </Can>
  );
}

/** Shown above a publishing screen while the brand is paused. */
export function PausedBanner({ brandId }: { brandId: string }) {
  const q = useSettings(brandId);
  if (!q.data?.paused) return null;
  return (
    <p role="status" className="panel mb-6 border-danger p-3 text-sm">
      <strong>Publishing is paused.</strong> Nothing is sent, on any channel, until you resume. Posts whose time passes while paused go out on resume, unless they are over 24 hours late; those are blocked. You can still schedule.
    </p>
  );
}
