import { describe, expect, it } from 'vitest';
import { briefCsv, checkBrief, isStale, type BriefAnswer } from './brief-check.ts';
import type { BriefItem } from './brief-evidence.ts';

const NOW = new Date('2026-12-15T00:00:00Z');
const item = (ref: string, key: string, o: Partial<BriefItem> = {}): BriefItem => ({
  ref, key, name: `Source ${key}`, type: 'Competitor page', trust: 'high', capturedAt: new Date('2026-12-01T00:00:00Z'), url: 'https://r.example/', detail: 'd', ...o,
});
const ITEMS = [item('e1', 'a'), item('e2', 'b', { trust: 'medium' }), item('e3', 'c', { capturedAt: new Date('2026-01-01T00:00:00Z'), trust: 'low' })];
const f = (o: Partial<BriefAnswer['findings'][number]> = {}) => ({ title: 'Speed', detail: 'Delivery', confidence: 'high' as const, evidence: ['e1', 'e2'], ...o });
const ans = (...findings: BriefAnswer['findings']): BriefAnswer => ({ findings, assumptions: [], limits: [] });

describe('checkBrief', () => {
  it('keeps a finding on two sources at the model confidence, numbers sources in order of citation and takes the weakest trust', () => {
    const r = checkBrief(ans(f()), ITEMS, 6, NOW);
    expect(r.findings).toEqual([{ id: 'F1', title: 'Speed', detail: 'Delivery', confidence: 'high', hypothesis: false, stale: false, sourceIds: ['SRC-01', 'SRC-02'] }]);
    expect(r.sources.map((s) => [s.id, s.trust, s.capturedAt?.slice(0, 10)])).toEqual([['SRC-01', 'high', '2026-12-01'], ['SRC-02', 'medium', '2026-12-01']]);
  });

  it('makes a finding on one source a hypothesis at low confidence, whatever the model said', () => {
    const [x] = checkBrief(ans(f({ evidence: ['e1', 'e1'], confidence: 'high' })), ITEMS, 6, NOW).findings;
    expect(x).toMatchObject({ hypothesis: true, confidence: 'low' });
  });

  it('marks a finding stale and lowers its confidence one step when a source is older than the rule', () => {
    const r = checkBrief(ans(f({ evidence: ['e1', 'e3'] })), ITEMS, 6, NOW);
    expect(r.findings[0]).toMatchObject({ stale: true, confidence: 'medium' });
    expect(r.sources.map((s) => s.stale)).toEqual([false, true]);
  });

  it('drops a finding that cites nothing known, and counts it; refs are compared folded', () => {
    const r = checkBrief(ans(f({ evidence: ['e9'] }), f({ title: 'Kept', evidence: [' E1 ', 'e2'] }), f({ title: '   ', evidence: ['e1'] })), ITEMS, 6, NOW);
    expect(r.findings.map((x) => x.title)).toEqual(['Kept']);
    expect(r.dropped).toBe(2);
  });

  it('keeps at most 8 findings', () => {
    const r = checkBrief(ans(...Array.from({ length: 10 }, (_, i) => f({ title: `T${i}` }))), ITEMS, 6, NOW);
    expect(r.findings).toHaveLength(8);
    expect(r.dropped).toBe(2);
  });

  it('treats an undated source as stale', () => {
    expect(isStale(null, 6, NOW)).toBe(true);
    expect(isStale(new Date('2026-06-14T00:00:00Z'), 6, NOW)).toBe(true);
    expect(isStale(new Date('2026-06-16T00:00:00Z'), 6, NOW)).toBe(false);
  });
});

describe('briefCsv', () => {
  it('quotes cells and makes a formula text', () => {
    const csv = briefCsv({
      question: '=HYPERLINK("x")', findings: [{ id: 'F1', title: 'a, "b"', detail: 'd', confidence: 'low', hypothesis: true, stale: false, sourceIds: ['SRC-01'] }],
      sources: [{ id: 'SRC-01', name: 'S', type: 'T', capturedAt: '2026-12-01T00:00:00.000Z', trust: 'high', stale: false, url: null }], assumptions: ['A'], limits: ['L'],
    });
    expect(csv).toContain(`"Question","'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"F1","a, ""b""","d","low","yes","no","SRC-01"');
    expect(csv).toContain('"SRC-01","S","T","2026-12-01","high","no",""');
    expect(csv).toContain('"Assumption","A"');
    expect(csv).toContain('"Limit","L"');
  });
});
