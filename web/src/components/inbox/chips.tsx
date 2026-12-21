import { CATEGORY, HUMAN_ONLY_LABEL, slaLabel, type Item } from './lib';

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

/** What an item is, in words: its category (or "Not classified yet"), a human-only mark, and its answer time. */
export function ItemChips({ item, now }: { item: Item; now: number }) {
  const cat = item.category ? CATEGORY[item.category] : null;
  const sla = item.slaDueAt && item.status !== 'done' ? slaLabel(item.slaDueAt, now) : null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {item.humanOnly ? <Chip tone="danger">{HUMAN_ONLY_LABEL[item.humanOnly]} · human only</Chip> : cat ? <Chip tone={cat.tone}>{cat.label}</Chip> : <Chip tone="neutral">Not classified yet</Chip>}
      {item.escalatedAt ? <Chip tone="warn">Escalated</Chip> : null}
      {sla ? <Chip tone={sla.late ? 'danger' : 'warn'}>{sla.text}</Chip> : null}
    </span>
  );
}
