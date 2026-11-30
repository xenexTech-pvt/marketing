import { describe, expect, it } from 'vitest';
import { BrandTemplate } from '../../contracts/knowledge.ts';
import { ValidationError } from '../../http/errors.ts';
import { extractText } from '../sources/extract-text.ts';
import { verifyQuote } from '../sources/index.ts';
import { CATALOGUE } from './catalogue.ts';
import { validValue } from './facts/values.ts';
import { TEMPLATE, templateFacts } from './template.ts';

const SRC = '01900000-0000-7000-8000-000000000001';
const filled = () => structuredClone(TEMPLATE) as any;
/** The source text the upload stores, as completeUpload would. */
const textOf = async (doc: unknown) => (await extractText(new TextEncoder().encode(JSON.stringify(doc)), 'application/json')).text!;

describe('the brand template', () => {
  it('has every catalogue field with its label, type and example, and an empty value; products and audience as items', () => {
    expect(BrandTemplate.safeParse(TEMPLATE).success).toBe(true);
    for (const s of CATALOGUE) {
      const part = TEMPLATE.brand_book[s.key]!;
      expect(part.label).toBe(s.label);
      const fields = s.subject === 'brand' ? part.fields! : { ...part.items![0]!.fields, ...(s.key === 'products' ? { name: part.items![0]!.name } : {}) };
      expect(Object.keys(fields).sort(), s.key).toEqual(s.fields.map((f) => f.key).sort());
      for (const f of s.fields) {
        const t = fields[f.key]!;
        expect(t).toMatchObject({ label: f.label, type: f.type });
        expect(t.value).toEqual(f.multi || f.type === 'list' ? [] : null);
        if (f.example) expect([t.example].flat().join(', ')).toBe(f.example);
      }
    }
    expect(TEMPLATE.brand_book.audience!.items![0]!.name).toMatchObject({ label: 'Segment name', value: null });
    expect(TEMPLATE.colours.map((c) => [c.role, c.hex])).toEqual([['primary', null], ['secondary', null], ['accent', null], ['text', null], ['background', null]]);
  });

  it('gives a list its example as a list and a several-valued field one item', () => {
    expect(TEMPLATE.brand_book.business_model!.fields!.geography!.example).toEqual(['Kathmandu Valley', 'Pokhara', 'Ilam']);
    expect(TEMPLATE.brand_book.identity!.fields!.contacts).toMatchObject({ several: true, example: ['Orders: orders@ilamleaf.com.np, 01-5551234'], value: [] });
    expect(TEMPLATE.brand_book.products!.items![0]!.fields.price).toMatchObject({ type: 'money', example: '1200', unit: 'NPR', value: null });
  });

  it('yields nothing from the untouched template: an example never becomes a fact', () => {
    expect(templateFacts(SRC, filled())).toEqual({ facts: [], colours: [], dropped: 0 });
    expect(templateFacts(SRC, {})).toEqual({ facts: [], colours: [], dropped: 0 });
  });
});

describe('templateFacts', () => {
  it('turns filled values into stated facts quoted from the stored text, products under their name, colours as hex', async () => {
    const doc = filled();
    const bb = doc.brand_book;
    bb.identity.fields.trading_name.value = 'Ilam Leaf Co.';
    bb.identity.fields.country.value = 'Nepal';
    bb.identity.fields.company_stage.value = 'growth';
    bb.positioning.fields.differentiators.value = ['No middlemen', '', 'Hand-rolled in Ilam'];
    bb.voice.fields.traits.value = ['Warm', 'Plain'];
    bb.visual.fields.fonts.value = ['Mukta'];
    bb.legal.fields.refund.value = `Refund within 7 days.\n${'Every tin is checked. '.repeat(40)}`;
    bb.products.items[0].name.value = 'Ilam Green Tea 250 g';
    bb.products.items[0].fields.price.value = 1200;
    bb.audience.items[0].name.value = 'Tea lovers in Kathmandu';
    bb.audience.items[0].fields.problem.value = 'Cannot find fresh loose-leaf tea.';
    doc.colours[0].hex = '#0F5257';
    doc.colours[3].hex = '#141414';
    doc.unknown_key = { value: 'ignored' };
    bb.identity.fields.not_a_field = { value: 'ignored' };

    const { facts, colours, dropped } = templateFacts(SRC, doc);
    expect(dropped).toBe(0);
    expect(colours).toEqual(['#0f5257', '#141414']);
    const shown = facts.map((f) => [f.section, f.subjectName ?? null, f.field, f.value, f.unit ?? null]);
    expect(shown).toEqual([
      ['identity', null, 'trading_name', 'Ilam Leaf Co.', null],
      ['identity', null, 'country', 'Nepal', null],
      ['identity', null, 'company_stage', 'growth', null],
      ['products', 'Ilam Green Tea 250 g', 'name', 'Ilam Green Tea 250 g', null],
      ['products', 'Ilam Green Tea 250 g', 'price', 1200, 'NPR'],
      ['audience', 'Tea lovers in Kathmandu', 'problem', 'Cannot find fresh loose-leaf tea.', null],
      ['positioning', null, 'differentiators', 'No middlemen', null],
      ['positioning', null, 'differentiators', 'Hand-rolled in Ilam', null],
      ['voice', null, 'traits', ['Warm', 'Plain'], null],
      ['visual', null, 'fonts', 'Mukta', null],
      ['legal', null, 'refund', bb.legal.fields.refund.value.trim(), null],
    ]);

    const text = await textOf(doc);
    for (const f of facts) {
      expect(f).toMatchObject({ origin: 'stated', sourceId: SRC, language: 'und', confidence: 1 });
      expect(verifyQuote(text, f.quote!), f.quote).toBe(true);
    }
    expect(facts.find((f) => f.field === 'country')!.quote).toBe('brand_book.identity.fields.country.value: Nepal');
    expect(facts.find((f) => f.field === 'traits')!.quote).toBe('brand_book.voice.fields.traits.value.0: Warm brand_book.voice.fields.traits.value.1: Plain');
    expect([...facts.find((f) => f.field === 'refund')!.quote!]).toHaveLength(300);
    expect(facts.some((f) => f.value === 'ignored')).toBe(false);
  });

  it('passes a value of the wrong type on for proposeFacts to drop, and drops a bad colour itself', () => {
    const doc = filled();
    doc.brand_book.identity.fields.website.value = 42;
    doc.brand_book.identity.fields.company_stage.value = 'unicorn';
    doc.brand_book.voice.fields.traits.value = 'Warm';
    doc.brand_book.audience.items[0].name.value = 'Gift buyers';
    doc.brand_book.audience.items[0].fields.last_validated.value = '30/11/2026';
    doc.colours[0].hex = 'teal-ish';
    doc.colours[1].hex = 7;
    const { facts, colours, dropped } = templateFacts(SRC, doc);
    expect(colours).toEqual([]);
    expect(dropped).toBe(2);
    // Each reaches proposeFacts, whose validValue drops it and counts it, as it does a model's answer.
    const def = (s: string, k: string) => CATALOGUE.find((x) => x.key === s)!.fields.find((f) => f.key === k)!;
    expect(facts.map((f) => f.field)).toEqual(['website', 'company_stage', 'last_validated', 'traits']);
    expect(facts.map((f) => validValue(def(f.section, f.field), f.value))).toEqual([false, false, false, false]);
  });

  it('leaves a product or segment without a name unnamed, so proposeFacts drops its facts', () => {
    const doc = filled();
    doc.brand_book.products.items[0].fields.price.value = 1200;
    expect(templateFacts(SRC, doc).facts).toEqual([expect.objectContaining({ field: 'price', subjectName: undefined })]);
  });

  it('cleans control and bidi characters out of values, and drops a value that holds markup', async () => {
    const doc = filled();
    doc.brand_book.identity.fields.trading_name.value = 'Ilam\u0000 Leaf\u0007 Co.‮';
    doc.brand_book.identity.fields.owner.value = '<script>alert(1)</script>';
    doc.brand_book.voice.fields.vocabulary.value = ['tea garden', '<img src=x onerror=alert(1)>'];
    doc.brand_book.products.items[0].name.value = 'Tea <b>250 g</b>';
    doc.brand_book.products.items[0].fields.price.value = 1200;
    const { facts, dropped } = templateFacts(SRC, doc);
    expect(dropped).toBe(3); // owner, vocabulary and the product's name
    expect(facts.map((f) => [f.field, f.value, f.subjectName])).toEqual([['trading_name', 'Ilam Leaf Co.', undefined], ['price', 1200, undefined]]);
    expect(verifyQuote(await textOf(doc), facts[0]!.quote!)).toBe(true);
  });

  it('refuses a file that does not follow the template, and caps how many items it reads', () => {
    expect(() => templateFacts(SRC, { brand_book: [] })).toThrow(ValidationError);
    expect(() => templateFacts(SRC, { brand_book: { identity: { fields: { owner: 'Sunita' } } } })).toThrow(/does not follow the brand template/);
    expect(() => templateFacts(SRC, { colours: 'red' })).toThrow(ValidationError);
    expect(() => templateFacts(SRC, { brand_book: { products: { items: Array.from({ length: 201 }, () => ({})) } } })).toThrow(ValidationError);
  });

  it('caps how many values one field reads: each is a fact, and storing them takes time that grows with their square', () => {
    const doc = (n: number) => ({ brand_book: { identity: { fields: { contacts: { value: Array.from({ length: n }, (_, i) => `Contact ${i}`) } } } } });
    expect(templateFacts(SRC, doc(100)).facts).toHaveLength(100);
    expect(() => templateFacts(SRC, doc(101))).toThrow(ValidationError);
  });
});
