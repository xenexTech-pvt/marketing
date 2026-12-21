// The evidence a research brief can answer from: what the brand already holds (approved facts, competitor changes,
// profiles and discovery rows), each item dated and tied to a source the register can list.
import { desc, eq } from 'drizzle-orm';
import { competitorProfiles, discoveryColumns, type DiscoveryColumn } from '../../db/schema/research.ts';
import type { Tx } from '../../db/tenant.ts';
import { cleanCut } from '../../text/normalise.ts';
import { listCompetitors } from '../brands/index.ts';
import { approvedFacts } from '../knowledge/index.ts';
import { listCandidates } from './discovery/candidates.ts';
import { listObservations } from './observations.ts';

export type Trust = 'low' | 'medium' | 'high';
export type BriefItem = {
  ref: string;
  /** Items of one source share a key: one register row. */
  key: string;
  name: string;
  type: string;
  trust: Trust;
  capturedAt: Date | null;
  url: string | null;
  detail: string;
  quote?: string;
};

export const MAX_ITEMS = 120;
const DETAIL_MAX = 600;
const DAY = 86_400_000;
const COLUMN: Record<DiscoveryColumn, string> = {
  kind: 'Kind', sells: 'Sells', sellsTo: 'Sells to', priceLevel: 'Price level', where: 'Where', pitch: 'Pitch', overlap: 'Overlap',
};
const web = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

/** Approved facts first, then competitor changes (a year, 40 newest), profiles and discovery rows; at most MAX_ITEMS, refs e1, e2, … */
export async function buildBriefEvidence(tx: Tx, brandId: string): Promise<BriefItem[]> {
  const items: Omit<BriefItem, 'ref'>[] = [];
  for (const f of await approvedFacts(tx, brandId)) {
    const value = typeof f.value === 'string' ? f.value : JSON.stringify(f.value);
    items.push({
      key: `fact:${f.section}`, name: `Approved brand facts: ${f.section}`, type: 'First party', trust: 'high', capturedAt: new Date(f.verifiedAt), url: null,
      detail: cleanCut(`${f.subjectName ? `${f.subjectName} ` : ''}${f.field}: ${value}${f.unit ? ` ${f.unit}` : ''}`, DETAIL_MAX),
    });
  }
  const since = new Date(Date.now() - 365 * DAY).toISOString();
  for (const o of (await listObservations(tx, brandId, { since })).slice(0, 40)) {
    const who = cleanCut(o.competitorName ?? 'Removed competitor', 100);
    items.push({
      key: `obs:${o.competitorId}`, name: `${who}, page changes`, type: 'Competitor page', trust: o.confidence, capturedAt: o.observedAt, url: web(o.url),
      detail: cleanCut(o.summary, DETAIL_MAX), quote: cleanCut(o.after.quote, DETAIL_MAX),
    });
  }
  const latest = new Map(
    (await tx.selectDistinctOn([competitorProfiles.competitorId]).from(competitorProfiles)
      .where(eq(competitorProfiles.brandId, brandId)).orderBy(competitorProfiles.competitorId, desc(competitorProfiles.createdAt)))
      .map((p) => [p.competitorId, p]),
  );
  for (const c of await listCompetitors(tx, brandId)) {
    const p = latest.get(c.id);
    for (const e of p?.profile.entries.slice(0, 12) ?? [])
      items.push({
        key: `profile:${c.id}`, name: `${cleanCut(c.name, 100)}, profile`, type: 'Competitor profile', trust: 'medium', capturedAt: p!.createdAt, url: web(c.site),
        detail: cleanCut(e.price ? `${e.text} (${e.price})` : e.text, DETAIL_MAX), quote: cleanCut(e.quote, DETAIL_MAX),
      });
  }
  for (const c of (await listCandidates(tx, brandId)).slice(0, 30))
    for (const col of discoveryColumns) {
      const cell = c.cells[col];
      if (!cell) continue;
      items.push({
        key: `cand:${c.id}`, name: `${cleanCut(c.name, 100)}, search listing`, type: 'Search result', trust: cell.basis === 'quoted' ? 'medium' : 'low',
        capturedAt: c.lastFoundAt, url: web(c.site),
        detail: cleanCut(`${COLUMN[col]}: ${cell.value}${cell.basis === 'inferred' ? ` (inferred: ${cell.reason})` : ''}`, DETAIL_MAX),
        ...(cell.basis === 'quoted' ? { quote: cleanCut(cell.quote, DETAIL_MAX) } : {}),
      });
    }
  return items.slice(0, MAX_ITEMS).map((x, i) => ({ ...x, ref: `e${i + 1}` }));
}
