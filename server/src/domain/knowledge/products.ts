import type { PriceOfferOut, ProductRowOut, SegmentListOut } from '../../contracts/knowledge.ts';
import type { Tx } from '../../db/tenant.ts';
import { approvedFacts, enterFact, findOrCreateSubject, listFacts, listSubjects, type Fact } from './facts/index.ts';

/** Every current fact of a section, a page at a time. */
async function sectionFacts(tx: Tx, brandId: string, section: 'products' | 'audience'): Promise<Fact[]> {
  const out: Fact[] = [];
  for (let cursor: string | undefined; ;) {
    const page = await listFacts(tx, brandId, { section, cursor, limit: 500 });
    out.push(...page.items);
    if (!page.next) return out;
    cursor = page.next;
  }
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

const offer = (f: Fact): PriceOfferOut => ({
  factId: f.id,
  value: f.value,
  unit: f.unit,
  status: f.status,
  origin: f.origin,
  verifiedBy: f.verifiedBy,
  verifiedAt: f.verifiedAt,
  expiresAt: f.expiresAt,
  source: f.source ? { id: f.source.id, kind: f.source.kind, uri: f.source.uri, title: text(f.source.meta.title) ?? text(f.source.meta.filename) } : null,
  quote: f.quote,
  // Only an approved fact (not `expired`, which is computed from it) may be quoted by a draft.
  citable: f.status === 'approved',
});

/**
 * The product and price table. A price is a fact: it counts as the product's price only while it is approved and unexpired.
 * A price still waiting for approval, in conflict or past its end is shown for the owner to act on, never as citable, and a
 * product with no price fact is `unknown`: nothing here fills a price in.
 */
export async function productTable(tx: Tx, brandId: string): Promise<ProductRowOut[]> {
  const subs = await listSubjects(tx, brandId, 'product');
  const all = (await sectionFacts(tx, brandId, 'products')).filter((f) => f.status !== 'rejected');
  return subs.map((s): ProductRowOut => {
    const mine = all.filter((f) => f.subjectId === s.id);
    const of = (field: string) => mine.filter((f) => f.field === field);
    const approved = (field: string) => of(field).find((f) => f.status === 'approved');
    const prices = of('price');
    const live = prices.find((f) => f.status === 'approved');
    const conflicting = prices.filter((f) => f.status === 'conflicting');
    const waiting = prices.find((f) => f.status === 'unverified' || f.status === 'inferred');
    const expired = prices.find((f) => f.status === 'expired');
    const shown = live ?? waiting ?? expired ?? null;
    return {
      id: s.id,
      name: text(approved('name')?.value) ?? s.name,
      sku: text(approved('sku')?.value),
      description: text(approved('description')?.value),
      state: conflicting.length ? 'conflict' : live ? 'verified' : waiting ? 'unverified' : expired ? 'expired' : 'unknown',
      price: conflicting.length ? null : shown ? offer(shown) : null,
      rivals: conflicting.map(offer),
      claims: of('claims').filter((f) => f.status === 'approved').length,
    };
  });
}

/** A product with its owner-written name, SKU and description. It has no price until an Approver sets one. */
export async function createProduct(
  tx: Tx, brandId: string, i: { name: string; sku?: string; description?: string; language: string },
): Promise<ProductRowOut> {
  const subject = await findOrCreateSubject(tx, brandId, 'product', i.name);
  const enter = (field: string, value: string) => enterFact(tx, brandId, { section: 'products', subjectId: subject.id, field, value, language: i.language });
  await enter('name', i.name.trim());
  if (i.sku) await enter('sku', i.sku);
  if (i.description) await enter('description', i.description);
  return (await productTable(tx, brandId)).find((p) => p.id === subject.id)!;
}

/** The owner's price for a product: an approved fact other modules may cite until `expiresAt`. */
export async function setPrice(
  tx: Tx, brandId: string, subjectId: string, i: { value: string | number; unit: string; expiresAt?: string | null; language: string },
): Promise<ProductRowOut> {
  await enterFact(tx, brandId, { section: 'products', subjectId, field: 'price', value: i.value, unit: i.unit, language: i.language, expiresAt: i.expiresAt ?? null });
  return (await productTable(tx, brandId)).find((p) => p.id === subjectId)!;
}

/**
 * The audience segments Plan may write for: only what is approved and unexpired. A segment with no approved fact is absent, so
 * a model never reads a customer description nobody confirmed.
 */
export async function audienceSegments(tx: Tx, brandId: string): Promise<SegmentListOut> {
  const subs = await listSubjects(tx, brandId, 'segment');
  const approved = await approvedFacts(tx, brandId, { section: 'audience' });
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : []);
  const items = subs.flatMap((s) => {
    const mine = approved.filter((f) => f.subjectId === s.id);
    if (!mine.length) return [];
    const one = (field: string) => mine.find((f) => f.field === field);
    const many = (field: string) => mine.filter((f) => f.field === field).flatMap((f) => list(f.value));
    return [{
      id: s.id, name: s.name,
      description: text(one('description')?.value),
      pains: many('pains'),
      channels: many('channels'),
      problem: text(one('problem')?.value),
      desiredOutcome: text(one('desired_outcome')?.value),
      language: text(one('language')?.value),
      factIds: mine.map((f) => f.id),
    }];
  });
  const waiting = (await sectionFacts(tx, brandId, 'audience')).filter((f) => f.status === 'unverified' || f.status === 'inferred' || f.status === 'conflicting').length;
  return { items, waiting };
}
