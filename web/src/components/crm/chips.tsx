import { CHANNEL_LABEL, SLA_LABEL, STAGE_LABEL, type Contact } from './lib';

const TONE = {
  info: 'text-brand bg-[color-mix(in_oklab,var(--theme-brand)_12%,transparent)]',
  danger: 'text-danger bg-[color-mix(in_oklab,var(--theme-danger)_11%,transparent)]',
  good: 'text-success bg-success-bg',
  neutral: 'text-muted bg-[color-mix(in_oklab,var(--theme-ink)_7%,transparent)]',
  warn: 'text-ink bg-[color-mix(in_oklab,var(--theme-highlight)_32%,transparent)]',
};
export const Chip = ({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) => (
  <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap ${TONE[tone]}`}>{children}</span>
);

export const StageChip = ({ stage }: { stage: Contact['stage'] }) => <Chip tone={stage === 'customer' ? 'good' : stage === 'disqualified' ? 'neutral' : 'info'}>{STAGE_LABEL[stage]}</Chip>;

/** The consent of one contact in words, a channel at a time; no record reads "None yet". */
export function ConsentChips({ consent }: { consent: Contact['consent'] }) {
  if (consent.length === 0) return <Chip tone="warn">None yet</Chip>;
  return (
    <span className="flex flex-wrap gap-1">
      {consent.map((c) => <Chip key={c.channel} tone={c.status === 'granted' ? 'good' : 'neutral'}>{CHANNEL_LABEL[c.channel]} {c.status === 'granted' ? 'yes' : 'withdrawn'}</Chip>)}
    </span>
  );
}

export function SlaChip({ sla }: { sla: Contact['sla'] }) {
  if (sla.state === 'none') return <span className="text-muted">None</span>;
  return <Chip tone={sla.state === 'breach' ? 'danger' : sla.state === 'due_soon' ? 'warn' : 'good'}>{SLA_LABEL[sla.state]}</Chip>;
}
