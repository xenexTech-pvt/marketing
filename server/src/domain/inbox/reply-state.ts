// A reply in `sending` for longer than a send can take is an unknown outcome, so a crashed send never reads as still in flight.
export const STALL_MS = 15 * 60_000;
export type ItemRow = { state: string; claimedAt: Date | null };
export const effectiveState = (r: ItemRow, now: Date): string =>
  r.state === 'sending' && r.claimedAt && now.getTime() - r.claimedAt.getTime() > STALL_MS ? 'unknown' : r.state;
