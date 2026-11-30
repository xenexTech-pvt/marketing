// The brand template: the brand book and palette as a JSON file the owner fills in and uploads as a
// source. Built from the catalogue, so it never goes stale. An import reads it here instead of with the
// model, and its facts then go through the same checks as the model's.
import { z } from 'zod';
import type { BrandTemplateOut } from '../../contracts/knowledge.ts';
import { ValidationError } from '../../http/errors.ts';
import { cleanCut, plainText } from '../../text/normalise.ts';
import { jsonLine } from '../sources/index.ts';
import { CATALOGUE, type FieldDef, type SectionDef } from './catalogue.ts';
import type { ProposedFact } from './facts/index.ts';
import { cssHex } from './palette/index.ts';

const ROLES = [['primary', '#0f5257'], ['secondary', '#5f93cc'], ['accent', '#c6a46a'], ['text', '#141414'], ['background', '#f5efe5']] as const;
const SEGMENT_NAME: FieldDef = { key: 'name', label: 'Segment name', type: 'text', multi: false, example: 'Tea lovers in Kathmandu' };
const MAX_ITEMS = 200;
const MAX_COLOURS = 50;
/** As many as a list field holds (validValue). Each value of a several-valued field is a fact, stored in time that grows with their square. */
const MAX_VALUES = 100;
/** A value holding markup is refused, not stored: nothing in a brand book needs a tag. */
const TAG = /<\/?[a-z][^>]*>/i;

const nameDef = (s: SectionDef) => s.fields.find((f) => f.key === 'name') ?? SEGMENT_NAME;
type TemplateField = NonNullable<BrandTemplateOut['brand_book'][string]['fields']>[string];

const blank = (f: FieldDef): TemplateField => ({
  label: f.label,
  type: f.type,
  ...(f.multi ? { several: true } : {}),
  ...(f.options ? { options: f.options } : {}),
  ...(f.example ? { example: f.type === 'list' ? f.example.split(', ') : f.multi ? [f.example] : f.example } : {}),
  ...(f.type === 'money' ? { unit: 'NPR' } : {}),
  value: f.multi || f.type === 'list' ? [] : null,
});
const fieldsOf = (s: SectionDef) => Object.fromEntries(s.fields.filter((f) => s.subject === 'brand' || f.key !== 'name').map((f) => [f.key, blank(f)]));

export const TEMPLATE: BrandTemplateOut = {
  format: 'prachaar-brand-template',
  version: 1,
  about: 'Fill in "value" for each field you know and "hex" for each colour, and leave the rest as they are. Examples only show the format '
    + 'and are never imported. A list, or a field marked several, takes a list: ["one", "two"]. Dates are written YYYY-MM-DD. Copy a '
    + 'product or audience item to add another. Upload the file on Sources and import it: every value waits for your review, and you '
    + 'give each colour its role on Visual identity.',
  brand_book: Object.fromEntries(CATALOGUE.map((s) => [s.key, s.subject === 'brand'
    ? { label: s.label, fields: fieldsOf(s) }
    : { label: s.label, items: [{ name: blank(nameDef(s)), fields: fieldsOf(s) }] }])),
  colours: ROLES.map(([role, example]) => ({ role, example, hex: null })),
};

// What an upload is read as: only the catalogue's sections and fields; zod drops every other key.
const Entry = z.object({
  value: z.unknown().refine((v) => !Array.isArray(v) || v.length <= MAX_VALUES, `A field takes at most ${MAX_VALUES} values`),
  unit: z.unknown(),
}).partial().nullish();
const Fields = (s: SectionDef) => z.object(Object.fromEntries(s.fields.map((f) => [f.key, Entry]))).nullish();
const Filled = z.object({
  brand_book: z.object(Object.fromEntries(CATALOGUE.map((s) => [s.key, (s.subject === 'brand'
    ? z.object({ fields: Fields(s) })
    : z.object({ items: z.array(z.object({ name: Entry, fields: Fields(s) })).max(MAX_ITEMS).nullish() })).nullish()]))).nullish(),
  colours: z.array(z.object({ hex: z.unknown() })).max(MAX_COLOURS).nullish(),
});
type Entry = { value?: unknown; unit?: unknown } | null | undefined;
type Doc = {
  brand_book?: Record<string, { fields?: Record<string, Entry> | null; items?: { name?: Entry; fields?: Record<string, Entry> | null }[] | null } | null> | null;
  colours?: { hex?: unknown }[] | null;
};
type Path = (string | number)[];

const clean = (v: unknown): unknown =>
  typeof v === 'string' ? cleanCut(v, Infinity) : Array.isArray(v) ? v.map(clean).filter((x) => x !== '') : v;
const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const hasTag = (v: unknown) => [v].flat().some((x) => typeof x === 'string' && TAG.test(x));

/** The value's lines in the file's stored text (see jsonText in sources), as a quote of at most 300 characters. */
function quoteOf(v: unknown, at: Path): string {
  const leaf = (x: unknown): x is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof x) && cleanCut(String(x), Infinity) !== '';
  const lines = Array.isArray(v) ? v.flatMap((x, i) => (leaf(x) ? [jsonLine([...at, i], x)] : [])) : leaf(v) ? [jsonLine(at, v)] : [];
  return [...plainText(lines.join('\n'))].slice(0, 300).join('');
}

/**
 * The facts and colours a filled-in template states, as the model step would propose them: stated, quoted
 * from the file's text, for proposeFacts to check and store for review. Values are cleaned like stored model
 * text; a value of the wrong type is passed on for proposeFacts to drop and count. A value holding markup and
 * a colour that is not one are dropped here and counted. ValidationError when the file is not the template.
 */
export function templateFacts(sourceId: string, raw: unknown): { facts: ProposedFact[]; colours: string[]; dropped: number } {
  const parsed = Filled.safeParse(raw);
  if (!parsed.success) throw new ValidationError(`The file does not follow the brand template: ${z.prettifyError(parsed.error)}`);
  const doc = parsed.data as Doc;
  const facts: ProposedFact[] = [];
  let dropped = 0;

  const add = (s: SectionDef, def: FieldDef, at: Path, e: Entry, subjectName?: string) => {
    const v = e?.value;
    const items: [unknown, Path][] = def.multi && Array.isArray(v) ? v.map((x, i) => [x, [...at, 'value', i]]) : [[v, [...at, 'value']]];
    for (const [x, path] of items) {
      const value = clean(x);
      if (isEmpty(value)) continue;
      if (hasTag(value)) {
        dropped++;
        continue;
      }
      const unit = def.type === 'money' && typeof e?.unit === 'string' ? cleanCut(e.unit, 20) : undefined;
      facts.push({
        section: s.key, subjectName, field: def.key, value, ...(unit ? { unit } : {}), language: 'und', origin: 'stated', sourceId,
        quote: quoteOf(x, path), confidence: 1,
      });
    }
  };

  for (const s of CATALOGUE) {
    const part = doc.brand_book?.[s.key];
    if (s.subject === 'brand') {
      for (const f of s.fields) add(s, f, ['brand_book', s.key, 'fields', f.key], part?.fields?.[f.key]);
      continue;
    }
    (part?.items ?? []).forEach((item, i) => {
      const at = ['brand_book', s.key, 'items', i];
      const raw = item.name?.value;
      // Without a usable name the item's facts have no subject, and proposeFacts drops them.
      const name = typeof raw === 'string' && !TAG.test(raw) ? cleanCut(raw, 200) || undefined : undefined;
      if (s.fields.some((f) => f.key === 'name')) add(s, nameDef(s), [...at, 'name'], item.name, name);
      for (const f of s.fields) if (f.key !== 'name') add(s, f, [...at, 'fields', f.key], item.fields?.[f.key], name);
    });
  }

  const colours: string[] = [];
  for (const c of doc.colours ?? []) {
    if (isEmpty(c.hex)) continue;
    const hex = typeof c.hex === 'string' ? cssHex(c.hex) : null;
    if (hex) colours.push(hex);
    else dropped++;
  }
  return { facts, colours, dropped };
}
