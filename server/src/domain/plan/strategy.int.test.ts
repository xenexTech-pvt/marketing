import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { withBrand } from '../../db/tenant.ts';
import { approveStrategy, checkStrategy, getStrategy, saveStrategy, spendBlocker, type StrategyInput } from './strategy.ts';

let t: TestDb;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

const base = (over: Partial<StrategyInput> = {}): StrategyInput => ({
  goal: 'Winter revenue', goalOwner: 'R', startsOn: '2026-12-15', endsOn: '2026-12-31',
  kpis: [
    { id: 'g', parentId: null, name: 'Revenue', target: 'NPR 600,000', baseline: null, note: '', role: 'goal' },
    { id: 'l', parentId: 'g', name: 'Qualified leads', target: '120', baseline: '31', note: '', role: 'primary' },
  ],
  category: 'Tea', promise: 'Warm', differentiators: ['Single origin', ' '], prohibitedClaims: ['Organic'], offer: 'Gift box', offerTerms: 'By 31 Dec', marginFloorPct: '35',
  totalBudgetNpr: '40000', paidMediaNpr: '0', aiCapNpr: '11000', ...over,
});

describe('checkStrategy', () => {
  it('refuses a tree that is not a tree, two primaries and budgets that do not add up', () => {
    const k = base().kpis;
    expect(() => checkStrategy(base({ kpis: [{ ...k[1]!, parentId: 'g' }, k[0]!] }))).toThrow(/must come after/);
    expect(() => checkStrategy(base({ kpis: [...k, { ...k[1]!, id: 'x' }] }))).toThrow(/Only one row can be the primary/);
    expect(() => checkStrategy(base({ kpis: [k[0]!, { ...k[0]!, id: 'g' }] }))).toThrow(/twice/);
    expect(() => checkStrategy(base({ paidMediaNpr: '30000' }))).toThrow(/more than the total/);
    expect(() => checkStrategy(base({ totalBudgetNpr: null }))).toThrow(/total marketing budget first/);
    expect(() => checkStrategy(base({ marginFloorPct: '120' }))).toThrow(/0 to 100/);
    expect(() => checkStrategy(base({ endsOn: '2026-12-01' }))).toThrow(/before the start/);
  });
});

describe('strategy', () => {
  it('saves, approves, and goes back to draft only when a budget figure changes', async () => {
    const b = await t.makeBrand();
    expect(await withBrand(b, (tx) => getStrategy(tx, b))).toBeNull();
    const s1 = await withBrand(b, (tx) => saveStrategy(tx, b, base()));
    expect(s1).toMatchObject({ status: 'draft', version: 1, differentiators: ['Single origin'] });
    await expect(withBrand(b, (tx) => approveStrategy(tx, b, 99))).rejects.toMatchObject({ status: 409 });
    const ok = await withBrand(b, (tx) => approveStrategy(tx, b, s1.version));
    expect(ok).toMatchObject({ status: 'approved', budgetChange: null });
    await expect(withBrand(b, (tx) => approveStrategy(tx, b, ok.version))).rejects.toMatchObject({ status: 409 });

    // Words change: still approved.
    const words = await withBrand(b, (tx) => saveStrategy(tx, b, base({ promise: 'Warmer' })));
    expect(words.status).toBe('approved');
    // 40000 written as 40000.00 is not a change.
    expect((await withBrand(b, (tx) => saveStrategy(tx, b, base({ promise: 'Warmer', totalBudgetNpr: '40000.00' })))).status).toBe('approved');
    // Budget moves: back to draft, with the before and after, and one audit row.
    const moved = await withBrand(b, (tx) => saveStrategy(tx, b, base({ promise: 'Warmer', totalBudgetNpr: '50000' })));
    expect(moved).toMatchObject({ status: 'draft', budgetChange: { from: '40000.00', to: '50000.00' } });
    const audits = await t.adminQuery(`select action from audit_events where brand_id = $1 and action like 'plan.strategy.%' order by seq`, [b]);
    expect(audits.map((a) => a.action)).toContain('plan.strategy.return_to_draft');
    // Approving again clears the note.
    expect((await withBrand(b, (tx) => approveStrategy(tx, b, moved.version)))).toMatchObject({ status: 'approved', budgetChange: null });
  });

  it('spendBlocker: no strategy is free; a budget-returned draft blocks; the AI cap blocks', async () => {
    const b = await t.makeBrand();
    await withBrand(b, (tx) => spendBlocker(tx, b, '5.00'));
    const s = await withBrand(b, (tx) => saveStrategy(tx, b, base({ aiCapNpr: '10' })));
    await withBrand(b, (tx) => spendBlocker(tx, b, '50.00')); // a plain draft does not enforce the cap
    await withBrand(b, (tx) => approveStrategy(tx, b, s.version));
    await withBrand(b, (tx) => spendBlocker(tx, b, '9.00'));
    await expect(withBrand(b, (tx) => spendBlocker(tx, b, '11.00'))).rejects.toMatchObject({ status: 402, message: expect.stringContaining('AI cap') });
    await withBrand(b, (tx) => saveStrategy(tx, b, base({ aiCapNpr: '10', totalBudgetNpr: '60000' })));
    await expect(withBrand(b, (tx) => spendBlocker(tx, b, '1.00'))).rejects.toMatchObject({ status: 402, message: expect.stringContaining('Approve the strategy again') });
  });
});
