'use client';

export const RANGES = [7, 30, 90] as const;

/** The period every Results tab reads: the last 7, 30 or 90 days. */
export function PeriodSelect({ days, onChange }: { days: number; onChange: (d: number) => void }) {
  return (
    <label className="field">
      <span className="sr-only">Period</span>
      <select className="input" value={days} onChange={(e) => onChange(Number(e.target.value))}>
        {RANGES.map((d) => <option key={d} value={d}>Last {d} days</option>)}
      </select>
    </label>
  );
}
