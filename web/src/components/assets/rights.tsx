import { StatusBadge } from '@/components/app';
import { formatDateOnly } from '@/lib/time';
import { type Asset, stateName } from './data';

const BADGE = { ok: 'approved', expiring: 'waiting', missing: 'blocked', no_consent: 'blocked', expired: 'blocked' } as const;

/** An asset's rights state as a badge. An expiring licence says when; a blocked one says it cannot be published. */
export function RightsBadge({ asset }: { asset: Pick<Asset, 'rightsView'> }) {
  const v = asset.rightsView;
  const label = v.state === 'expiring' && v.expiresAt ? `Expires ${formatDateOnly(v.expiresAt)}` : stateName(v.state);
  return <StatusBadge status={BADGE[v.state]} label={label} />;
}

/** One line on what the rights state means for use, shared by the card, the detail and Studio's picker. */
export function rightsNote(a: Pick<Asset, 'rightsView' | 'archivedAt'>): string {
  if (a.archivedAt) return 'Archived: no post can use it.';
  const v = a.rightsView;
  if (!v.blocked) return v.state === 'expiring' ? `${v.reason}. Posts that use it are held at approval once it ends.` : 'Posts may use it.';
  return `${v.reason}. Approval is blocked for any post that uses it.`;
}
