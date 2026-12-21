// What the model's answer to a research brief becomes: only findings tied to evidence the brand holds, a source
// register built from what they cite, and the labels the server decides (hypothesis, stale, confidence).
import { z } from 'zod';
import type { BriefFinding, BriefSource } from '../../db/schema/research.ts';
import { cleanCut, foldText } from '../../text/normalise.ts';
import type { BriefItem, Trust } from './brief-evidence.ts';

const Level = z.enum(['low', 'medium', 'high']);
export const BriefAnswer = z.object({
  findings: z.array(z.object({ title: z.string(), detail: z.string(), confidence: Level, hypothesis: z.boolean().optional(), evidence: z.array(z.string()) })),
  assumptions: z.array(z.string()).default([]),
  limits: z.array(z.string()).default([]),
});
export type BriefAnswer = z.infer<typeof BriefAnswer>;

export const MAX_FINDINGS = 8;
const MAX_NOTES = 6;
const TITLE_MAX = 140;
const TEXT_MAX = 600;
const RANK: Record<Trust, number> = { low: 0, medium: 1, high: 2 };
const LEVELS: Trust[] = ['low', 'medium', 'high'];

/** More than `months` months before `now`; a source with no date cannot be shown to be fresh. */
export const isStale = (at: Date | null, months: number, now: Date): boolean => {
  if (!at) return true;
  const cut = new Date(now);
  cut.setMonth(cut.getMonth() - months);
  return at < cut;
};

export type Checked = { findings: BriefFinding[]; sources: BriefSource[]; assumptions: string[]; limits: string[]; dropped: number };

/**
 * Keeps the findings that cite at least one known evidence ref. A finding resting on fewer than two sources is a
 * hypothesis whatever the model said, and a hypothesis is never above low confidence; one resting on a stale source is
 * marked stale and loses a confidence step. Sources are numbered SRC-01… in order of first citation; a source's trust is
 * its weakest cited item's, its date its newest.
 */
export function checkBrief(answer: BriefAnswer, items: BriefItem[], months: number, now = new Date()): Checked {
  const byRef = new Map(items.map((i) => [i.ref, i]));
  const meta = new Map<string, { id: string; name: string; type: string; url: string | null; trust: Trust; at: Date | null }>();
  const findings: BriefFinding[] = [];
  const keysOf: string[][] = [];
  let dropped = 0;
  for (const f of answer.findings) {
    const cited = [...new Set(f.evidence.map(foldText))].flatMap((r) => byRef.get(r) ?? []);
    const title = cleanCut(f.title, TITLE_MAX);
    if (!cited.length || !title || findings.length === MAX_FINDINGS) {
      dropped++;
      continue;
    }
    for (const c of cited) {
      const cur = meta.get(c.key);
      meta.set(c.key, {
        id: cur?.id ?? `SRC-${String(meta.size + 1).padStart(2, '0')}`, name: c.name, type: c.type, url: cur?.url ?? c.url,
        trust: cur && RANK[cur.trust] < RANK[c.trust] ? cur.trust : c.trust,
        at: !cur?.at || (c.capturedAt && c.capturedAt > cur.at) ? c.capturedAt ?? cur?.at ?? null : cur.at,
      });
    }
    const keys = [...new Set(cited.map((c) => c.key))];
    const hypothesis = !!f.hypothesis || keys.length < 2;
    findings.push({
      id: `F${findings.length + 1}`, title, detail: cleanCut(f.detail, TEXT_MAX), confidence: hypothesis ? 'low' : f.confidence, hypothesis, stale: false,
      sourceIds: keys.map((k) => meta.get(k)!.id),
    });
    keysOf.push(keys);
  }
  // Staleness is judged once every citation has set each source's newest date.
  findings.forEach((f, i) => {
    if (!keysOf[i]!.some((k) => isStale(meta.get(k)!.at, months, now))) return;
    f.stale = true;
    f.confidence = LEVELS[Math.max(0, RANK[f.confidence] - 1)]!;
  });
  const register: BriefSource[] = [...meta.values()].map(({ at, ...s }) => ({ ...s, capturedAt: at?.toISOString() ?? null, stale: isStale(at, months, now) }));
  const notes = (xs: string[]) => xs.map((x) => cleanCut(x, TEXT_MAX)).filter(Boolean).slice(0, MAX_NOTES);
  return { findings, sources: register, assumptions: notes(answer.assumptions), limits: notes(answer.limits), dropped };
}

/** One CSV cell: quoted, and a leading = + - @ or tab/CR made text so a spreadsheet does not run it as a formula. */
const cell = (v: string | number | boolean | null): string => {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
};

/** The brief as CSV: findings, then the source register, then assumptions and limits. */
export function briefCsv(b: { question: string; findings: BriefFinding[]; sources: BriefSource[]; assumptions: string[]; limits: string[] }): string {
  const rows: (string | number | boolean | null)[][] = [
    ['Question', b.question], [],
    ['Finding', 'Title', 'Detail', 'Confidence', 'Hypothesis', 'Stale', 'Sources'],
    ...b.findings.map((f) => [f.id, f.title, f.detail, f.confidence, f.hypothesis ? 'yes' : 'no', f.stale ? 'yes' : 'no', f.sourceIds.join(' ')]),
    [],
    ['Source', 'Name', 'Type', 'Captured', 'Trust', 'Stale', 'Link'],
    ...b.sources.map((s) => [s.id, s.name, s.type, s.capturedAt?.slice(0, 10) ?? '', s.trust, s.stale ? 'yes' : 'no', s.url ?? '']),
    [],
    ...b.assumptions.map((a) => ['Assumption', a]),
    ...b.limits.map((l) => ['Limit', l]),
  ];
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
