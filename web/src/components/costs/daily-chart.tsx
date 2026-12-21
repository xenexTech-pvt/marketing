import { groupNpr } from '@/lib/money';
import { maxNpr, ratio } from './lib';

/** Spend per UTC day of the month, as bars with a table behind them for screen readers. */
export function DailyChart({ dates, spend, today }: { dates: string[]; spend: Map<string, string>; today: string | null }) {
  const max = maxNpr([...spend.values()]);
  const W = 560, H = 190, left = 8, top = 22, bottom = 22;
  const plot = H - top - bottom;
  const step = (W - left) / dates.length;
  return (
    <figure className="grid gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Daily spend this month, NPR">
        {dates.map((d, i) => {
          const v = spend.get(d) ?? '0';
          const h = ratio(v, max === '0' ? '1' : max) / 100 * plot;
          const x = left + i * step;
          const isToday = d === today;
          return (
            <g key={d}>
              <rect x={x + step * 0.15} y={top + plot - h} width={step * 0.7} height={Math.max(h, v === '0' ? 0 : 1)} rx={2} className={isToday ? 'fill-brand' : 'fill-brand/55'}>
                <title>{`${d}: NPR ${groupNpr(v)}`}</title>
              </rect>
              {i % 5 === 0 || isToday ? (
                <text x={x + step / 2} y={H - 6} textAnchor="middle" className="fill-muted text-[10px]">{d.slice(8)}</text>
              ) : null}
            </g>
          );
        })}
        <line x1={left} x2={W} y1={top + plot} y2={top + plot} className="stroke-line-strong" />
        <text x={left} y={12} className="fill-muted text-[10px]">Highest day NPR {groupNpr(max)}</text>
      </svg>
      <table className="sr-only">
        <caption>Daily spend this month</caption>
        <thead><tr><th>Day</th><th>NPR</th></tr></thead>
        <tbody>{dates.filter((d) => spend.has(d)).map((d) => <tr key={d}><td>{d}</td><td>{spend.get(d)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
