// Sums of a campaign's daily results. A count nobody reported stays null, never zero.
import type { adResults } from '../../db/schema/paid.ts';

type Row = Pick<typeof adResults.$inferSelect, 'spendNpr' | 'impressions' | 'clicks' | 'leads' | 'conversions'>;
export type Totals = {
  spendNpr: number; impressions: number | null; clicks: number | null; leads: number | null; conversions: number | null;
  costPerLeadNpr: number | null; costPerConversionNpr: number | null; days: number;
};

const sum = (rows: Row[], k: 'impressions' | 'clicks' | 'leads' | 'conversions') => {
  const have = rows.filter((r) => r[k] != null);
  return have.length ? have.reduce((s, r) => s + r[k]!, 0) : null;
};

export function summarise(rows: Row[]): Totals {
  const spendNpr = rows.reduce((s, r) => s + r.spendNpr, 0);
  const leads = sum(rows, 'leads');
  const conversions = sum(rows, 'conversions');
  return {
    spendNpr, impressions: sum(rows, 'impressions'), clicks: sum(rows, 'clicks'), leads, conversions,
    costPerLeadNpr: leads ? Math.round(spendNpr / leads) : null, costPerConversionNpr: conversions ? Math.round(spendNpr / conversions) : null, days: rows.length,
  };
}

/** The total budget is spent. */
export const capReached = (c: { totalBudgetNpr: number }, spendNpr: number) => spendNpr > 0 && spendNpr >= c.totalBudgetNpr;

/** What a person should do now, if anything. It only advises: a pause is a button an approver presses. */
export function advice(c: { totalBudgetNpr: number; allowedCostNpr: number | null; objective: string }, t: Totals): { kind: 'pause' | 'stop'; message: string } | null {
  if (capReached(c, t.spendNpr)) return { kind: 'stop', message: `The total budget of NPR ${c.totalBudgetNpr.toLocaleString('en')} is spent. Stop it in the ad platform.` };
  const cost = c.objective === 'leads' ? t.costPerLeadNpr : t.costPerConversionNpr;
  if (c.allowedCostNpr && cost != null && cost > c.allowedCostNpr * 2 && t.spendNpr >= c.totalBudgetNpr / 4)
    return { kind: 'pause', message: `Each result costs NPR ${cost}, more than twice the allowed NPR ${c.allowedCostNpr}, after NPR ${t.spendNpr} spent. Pause it and look at the creative or audience.` };
  return null;
}
