// Tags on competitors, and what the watch found new since yesterday. Both read what Research already holds.
import { and, asc, eq } from 'drizzle-orm';
import { competitorTags } from '../../db/schema/research.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { NotFoundError, ValidationError } from '../../http/errors.ts';
import { cleanCut, foldText, stripInvisible } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { listCompetitors } from '../brands/index.ts';
import { listObservations, type ObservationRow } from './observations.ts';
import { currentActor } from '../../auth/context.ts';

export const TAG_MAX = 30;
export const TAGS_PER_COMPETITOR = 8;
const DAY = 86_400_000;

/** One tag as stored: invisible characters out, whitespace collapsed, lower case, at most 30 characters. */
export const cleanTag = (raw: string): string => cleanCut(foldText(stripInvisible(raw)).replace(/\s+/g, ' '), TAG_MAX);

/** Every competitor's tags, as competitorId → tags in alphabetical order. */
export async function listTags(tx: Tx, brandId: string): Promise<Record<string, string[]>> {
  const rows = await tx.select().from(competitorTags).where(eq(competitorTags.brandId, brandId)).orderBy(asc(competitorTags.tag));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.competitorId] ??= []).push(r.tag);
  return out;
}

/** Replaces a competitor's tags with the given list (duplicates and blanks dropped). */
export async function setTags(tx: Tx, brandId: string, competitorId: string, raw: string[]): Promise<string[]> {
  if (!isUuid(competitorId) || !(await listCompetitors(tx, brandId)).some((c) => c.id === competitorId)) throw new NotFoundError('competitor', competitorId);
  const tags = [...new Set(raw.map(cleanTag).filter(Boolean))].sort();
  if (tags.length > TAGS_PER_COMPETITOR) throw new ValidationError(`A competitor can have at most ${TAGS_PER_COMPETITOR} tags`);
  await tx.delete(competitorTags).where(and(eq(competitorTags.brandId, brandId), eq(competitorTags.competitorId, competitorId)));
  if (tags.length) await tx.insert(competitorTags).values(tags.map((tag) => ({ brandId, competitorId, tag })));
  await audit(tx, { brandId, actor: currentActor(), action: 'research.competitor.tags', objectType: 'competitor', objectId: competitorId, result: 'ok', reason: tags.join(', ') || 'none' });
  return tags;
}

export type Changed = { competitorId: string; name: string | null; count: number; latestAt: string; latestSummary: string; latestType: ObservationRow['type'] };

/**
 * The competitors whose pages changed in the last `hours` (default a day): what the watch found new since yesterday, read from
 * the observations. A deleted competitor's observations are left out. Newest change first.
 */
export async function changedSince(tx: Tx, brandId: string, now = new Date(), hours = 24): Promise<{ since: string; competitors: Changed[] }> {
  const since = new Date(now.getTime() - hours * (DAY / 24));
  const rows = (await listObservations(tx, brandId, { since: since.toISOString() })).filter((o) => o.competitorName != null);
  const by = new Map<string, Changed>();
  for (const o of rows) { // newest first, so the first row of a competitor is its latest
    const have = by.get(o.competitorId);
    if (have) have.count += 1;
    else by.set(o.competitorId, { competitorId: o.competitorId, name: o.competitorName, count: 1, latestAt: o.observedAt.toISOString(), latestSummary: o.summary, latestType: o.type });
  }
  return { since: since.toISOString(), competitors: [...by.values()] };
}

/** Observation counts per competitor in a range, for Results' share of voice. */
export async function activityByCompetitor(tx: Tx, brandId: string, from: Date): Promise<{ competitorId: string; name: string; observations: number; types: Record<string, number> }[]> {
  const rows = (await listObservations(tx, brandId, { since: from.toISOString() })).filter((o) => o.competitorName != null);
  const by = new Map<string, { competitorId: string; name: string; observations: number; types: Record<string, number> }>();
  for (const o of rows) {
    const e = by.get(o.competitorId) ?? { competitorId: o.competitorId, name: o.competitorName!, observations: 0, types: {} };
    e.observations += 1;
    e.types[o.type] = (e.types[o.type] ?? 0) + 1;
    by.set(o.competitorId, e);
  }
  return [...by.values()].sort((a, b) => b.observations - a.observations || a.name.localeCompare(b.name));
}
