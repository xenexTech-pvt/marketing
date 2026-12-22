'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useBrand } from '@/components/app';
import { useChannels } from '@/components/publish/lib';
import { label } from '@/lib/labels';
import { clockOf, dayKey, wallToIso } from '@/lib/time';

export type Destination = { channelId: string; scheduledAt: string };

/** The account and the exact time an approval is given for. Publish sends nowhere else and at no other time. */
export function useDestination(brandId: string, platform: string, day: string, platforms = [platform]) {
  const tz = useBrand(brandId).data?.timezone ?? 'UTC';
  const channels = useChannels(brandId);
  const usable = (channels.data ?? []).filter((c) => platforms.includes(c.platform) && c.status === 'connected');
  const [channelId, setChannel] = useState<string>('');
  // An own post may go to several accounts. A platform's only account starts ticked; where there are several, the approver picks.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const ticked = (id: string) => { const c = usable.find((x) => x.id === id); return ticks[id] ?? usable.filter((x) => x.platform === c?.platform).length === 1; };
  const accounts = usable.filter((c) => ticked(c.id)).map((c) => c.id);
  const tick = (id: string, on: boolean) => setTicks((t) => ({ ...t, [id]: on }));
  const [date, setDate] = useState(() => { const today = dayKey(new Date(), tz); return day >= today ? day : today; });
  const [time, setTime] = useState('10:00');
  const chosen = usable.find((c) => c.id === channelId) ?? usable[0];
  const dest: Destination | null = chosen && date && time ? { channelId: chosen.id, scheduledAt: wallToIso(date, time, tz) } : null;
  /** Today, five minutes from now: the approval is bound to this time, so Publish must send within it. */
  const postNow = () => { const at = new Date(Date.now() + 5 * 60_000); setDate(dayKey(at, tz)); setTime(clockOf(at, tz)); };
  return { tz, postNow, accounts, tick, usable, loading: channels.isPending, chosen, dest, date, time, setChannel, setDate, setTime };
}

/** `many`: ticks for several accounts at one time, for an own post. */
export function DestinationFields({ brandId, platform, u, many = false }: { brandId: string; platform: string; many?: boolean; u: ReturnType<typeof useDestination> }) {
  return (
    <fieldset className="grid gap-3">
      <legend className="label pb-1">Goes to</legend>
      {u.loading ? <p className="text-sm text-muted">Loading accounts…</p> : u.usable.length === 0 ? (
        <p className="text-sm break-words text-danger">No connected {label(platform)} account. <Link className="underline" href={`/app/b/${brandId}/publish/channels`}>Connect one in Publish</Link>, then approve.</p>
      ) : (
        <>
          {many ? (
            <div role="group" aria-label="Accounts" className="grid gap-2">
              {u.usable.map((c) => (
                <label key={c.id} className="flex items-center gap-2.5 text-sm"><input type="checkbox" className="size-4" checked={u.accounts.includes(c.id)} onChange={(e) => u.tick(c.id, e.target.checked)} />{label(c.platform)} · {c.accountName}</label>
              ))}
              {u.accounts.length ? null : <p className="text-sm text-danger">Tick at least one account.</p>}
            </div>
          ) : <div className="field">
            <label className="label" htmlFor="dest-account">Account</label>
            <select id="dest-account" className="input" value={u.chosen?.id ?? ''} onChange={(e) => u.setChannel(e.target.value)}>
              {u.usable.map((c) => <option key={c.id} value={c.id}>{label(c.platform)} · {c.accountName}</option>)}
            </select>
          </div>}
          <div className="grid grid-cols-2 gap-3">
            <div className="field"><label className="label" htmlFor="dest-date">Day</label><input id="dest-date" type="date" className="input" value={u.date} onChange={(e) => u.setDate(e.target.value)} /></div>
            <div className="field"><label className="label" htmlFor="dest-time">Time ({u.tz})</label><input id="dest-time" type="time" className="input" value={u.time} onChange={(e) => u.setTime(e.target.value)} /></div>
          </div>
          {many ? null : <div><button type="button" className="btn btn-secondary" onClick={u.postNow}>Post now</button><span className="hint ml-3">Sets the time to five minutes from now.</span></div>}
          <p className="hint">{many ? 'The approval is for these accounts and this exact time. Moving the post or adding an account later needs a new approval.' : 'The approval is for this account and this exact time. Moving the post or switching the account later needs a new approval.'}</p>
        </>
      )}
    </fieldset>
  );
}
