import { Check, Lock } from 'lucide-react';
import Link from 'next/link';
import type { Schemas } from '@/lib/api/client';

type Stage = Schemas['Readiness']['stages'][number];

/** What the brand's setup lets Prachaar do: drafting, approving and publishing, each ready or blocked, and every reason with its fix. */
export function StagesBlock({ stages }: { stages: Stage[] }) {
  return (
    <ul aria-label="What the setup allows" className="grid gap-3 sm:grid-cols-3">
      {stages.map((s) => (
        <li key={s.key} data-stage={s.key} data-blocked={s.blocked} className="panel grid content-start gap-2 p-4">
          <p className="flex items-center gap-2 font-semibold">
            {s.blocked ? <Lock className="size-4 text-danger" aria-hidden /> : <Check className="size-4 text-success" aria-hidden />}
            {s.label}
            <span className={`text-sm font-medium ${s.blocked ? 'text-danger' : 'text-success'}`}>{s.blocked ? 'Blocked' : 'Ready'}</span>
          </p>
          {s.reasons.length ? (
            <ul className="grid gap-1.5 text-sm">
              {s.reasons.map((r) => (
                <li key={r.label} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="min-w-0 break-words">{r.label}</span>
                  <Link href={r.fixPath} className="font-medium text-action underline">Fix<span className="sr-only"> {r.label}</span></Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nothing is missing.</p>}
        </li>
      ))}
    </ul>
  );
}
