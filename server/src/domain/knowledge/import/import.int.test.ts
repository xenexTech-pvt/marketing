import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DBOS } from '@dbos-inc/dbos-sdk';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { launchTestWorkflows, testDb, type TestDb } from '../../../../test/helpers.ts';
import { mockAi } from '../../../ai/index.ts';
import { withBrand } from '../../../db/tenant.ts';
import { BudgetError, ConflictError } from '../../../http/errors.ts';
import { ensureBucket } from '../../../storage/index.ts';
import { cancelImport, confirmImport, getImport, retryImport, startImport } from '../../../workflows/brand-import.ts';
import { fetchGuard } from '../../sources/fetch.ts';
import { completeUpload, createUpload, listSources, verifyQuote, type Source } from '../../sources/index.ts';
import { createAsset } from '../assets.ts';
import { listFacts } from '../facts/index.ts';
import { getPalette } from '../palette/index.ts';
import { TEMPLATE } from '../template.ts';
import { batching, EXTRACTION_SYSTEM } from './index.ts';

const fixture = (path: string) => readFileSync(new URL(`../../../../test/fixtures/brand/${path}`, import.meta.url));

/** A one-page PDF whose text layer holds these lines. */
function pdf(lines: string[]): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td ${lines.map((l) => `(${l}) Tj 0 -20 Td`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
const PAGES: Record<string, string> = {
  '/': 'home.html', '/about': 'about.html', '/products/green-tea': 'green-tea.html', '/notice': 'notice.html',
  '/refund-policy': 'refund-policy.html', '/look/': 'look.html',
};
/** The second fixture site's logo and stylesheet (an oklch brand colour and a font). */
const FILES: Record<string, { type: string; body: () => Promise<Buffer> | Buffer }> = {
  '/look/logo.png': { type: 'image/png', body: () => sharp({ create: { width: 40, height: 20, channels: 4, background: '#0f5257' } }).png().toBuffer() },
  '/look/styles.css': { type: 'text/css', body: () => Buffer.from(':root{--brand:oklch(62.8% 0.2577 29.23)} body{font-family:"Mukta",sans-serif;color:#141414}') },
};

let t: TestDb;
let stop: () => Promise<void>;
let server: Server;
let site: string;
const guard = { ...fetchGuard };

beforeAll(async () => {
  await ensureBucket();
  t = await testDb();
  stop = await launchTestWorkflows(t);
  server = createServer((req, res) => {
    const file = PAGES[req.url ?? ''];
    const other = FILES[req.url ?? ''];
    if (file) res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fixture(`site/${file}`));
    else if (other) void Promise.resolve(other.body()).then((b) => res.writeHead(200, { 'content-type': other.type }).end(b));
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://ilamleaf.example:${(server.address() as AddressInfo).port}/`;
  Object.assign(fetchGuard, { resolve: async () => [{ address: '127.0.0.1', family: 4 }], isBlocked: () => false, minIntervalMs: 0 });
});
afterAll(async () => {
  Object.assign(fetchGuard, guard);
  await new Promise((r) => server.close(r));
  await stop();
  await t.close();
});
beforeEach(() => mockAi.reset());
afterEach(() => {
  batching.maxTokens = 150_000;
});

const run = (brand: string, id: string) => withBrand(brand, (tx) => getImport(tx, brand, id));

/** Polls the run until it leaves `running`. */
async function settle(brand: string, id: string) {
  for (let i = 0; i < 400; i++) {
    const r = await run(brand, id);
    if (r.state !== 'running') return r;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`import ${id} still running`);
}

async function upload(brand: string, filename: string, mime: string, bytes: Uint8Array): Promise<Source> {
  const { source, uploadUrl } = await withBrand(brand, (tx) => createUpload(tx, brand, { filename, mime, bytes: bytes.byteLength }));
  expect((await fetch(uploadUrl, { method: 'PUT', body: bytes, headers: { 'content-type': mime } })).ok).toBe(true);
  return withBrand(brand, (tx) => completeUpload(tx, brand, source.id));
}

const pageSource = async (brand: string, path: string) =>
  (await withBrand(brand, (tx) => listSources(tx, brand))).find((s) => s.kind === 'page' && new URL(s.uri).pathname === path)!;

const facts = async (brand: string) => (await withBrand(brand, (tx) => listFacts(tx, brand))).items;

describe('brand import', () => {
  it('imports the fixture site and a PDF into quote-checked facts, with the palette and a cost', async () => {
    const brand = await t.makeBrand();
    const pdf = await upload(brand, 'price-list.pdf', 'application/pdf', fixture('files/price-list.pdf'));
    const logoPng = await sharp({ create: { width: 40, height: 20, channels: 4, background: '#e85d27' } }).png().toBuffer();
    const logo = await upload(brand, 'logo.png', 'image/png', logoPng);
    await withBrand(brand, (tx) => createAsset(tx, brand, { sourceId: logo.id, kind: 'logo', rights: { licence: 'Owned' } }));

    const { runId } = await startImport(brand, { websiteUrl: site, sourceIds: [pdf.id] });
    const waiting = await settle(brand, runId);
    expect(waiting).toMatchObject({ state: 'awaiting_approval', stage: 'estimate', blocked: null, counts: { pages: 5, files: 1, batches: 1 } });
    expect(Number(waiting.estimate!.npr)).toBeGreaterThan(0);
    expect(mockAi.calls).toHaveLength(0); // fetching and pricing are free

    const tea = await pageSource(brand, '/products/green-tea');
    const about = await pageSource(brand, '/about');
    mockAi.queue({
      facts: [
        { section: 'products', subjectName: 'Ilam Green Tea 250 g', field: 'price', value: 4500, unit: 'NPR', language: 'en', origin: 'stated', sourceId: tea.id, quote: 'Price: NPR 4500 per tin.', confidence: 0.95 },
        { section: 'identity', field: 'legal_name', value: 'Ilam Leaf Co. Pvt. Ltd.', language: 'en', origin: 'stated', sourceId: about.id, quote: 'Ilam Leaf Co. Pvt. Ltd. is a family tea company', confidence: 0.9 },
        { section: 'products', subjectName: 'Ilam Green Tea 250 g', field: 'billing_unit', value: 'per tin', language: 'en', origin: 'stated', sourceId: pdf.id, quote: 'Ilam Green Tea 250 g: NPR 5000 per tin', page: 1, confidence: 0.8 },
      ],
    });
    await confirmImport(brand, runId);
    const done = await settle(brand, runId);
    expect(done).toMatchObject({ state: 'completed', stage: 'done', error: null, counts: { unverified: 3, inferred: 0, conflicts: 0 } });
    expect(Number(done.actual!.npr)).toBeGreaterThan(0);

    expect(mockAi.calls).toHaveLength(1);
    expect(mockAi.calls[0]!.tools).toBeUndefined();
    expect(mockAi.calls[0]!.parts.some((p) => p.type === 'file' && p.mediaType === 'application/pdf')).toBe(true);

    const stored = await facts(brand);
    expect(stored).toHaveLength(3);
    const all = await withBrand(brand, (tx) => listSources(tx, brand));
    for (const f of stored) {
      expect(f.status).toBe('unverified');
      expect(verifyQuote(all.find((s) => s.id === f.source!.id)!.text!, f.quote!)).toBe(true);
    }
    expect(stored.find((f) => f.field === 'billing_unit')).toMatchObject({ page: 1, source: { id: pdf.id } });

    const palette = await withBrand(brand, (tx) => getPalette(tx, brand));
    expect(palette.colours.map((c) => [c.hex, c.origin])).toEqual(
      expect.arrayContaining([['#e85d27', 'logo'], ['#0f5257', 'site'], ['#c3d7e5', 'site'], ['#141414', 'site']]),
    );
  });

  it('stores the logo a site points to for the owner, reads its stylesheet colours and fonts, and never copies the logo twice', async () => {
    const brand = await t.makeBrand();
    const importLook = async () => {
      const { runId } = await startImport(brand, { websiteUrl: `${site}look/`, sourceIds: [] });
      expect(await settle(brand, runId)).toMatchObject({ state: 'awaiting_approval' });
      mockAi.queue({ facts: [] });
      await confirmImport(brand, runId);
      return settle(brand, runId);
    };
    const files = async () => (await withBrand(brand, (tx) => listSources(tx, brand))).filter((s) => s.kind === 'upload');

    expect(await importLook()).toMatchObject({ state: 'completed', counts: { pages: 1, logos: 1, inferred: 1 } });
    const [logo, ...more] = await files();
    expect(more).toEqual([]);
    expect(logo).toMatchObject({ uri: `${site}look/logo.png`, mime: 'image/png', trust: 'brand_site', meta: { filename: 'logo.png', status: 'ready', foundOnSite: true } });
    const palette = await withBrand(brand, (tx) => getPalette(tx, brand));
    expect(palette.colours.map((c) => [c.hex, c.origin, c.role])).toEqual(
      expect.arrayContaining([['#0f5257', 'logo', null], ['#ff0000', 'site', null], ['#141414', 'site', null]]),
    );
    expect((await facts(brand)).map((f) => [f.field, f.value, f.status])).toEqual([['fonts', 'Mukta', 'inferred']]);

    // Not confirmed yet: the next import finds the same bytes and stores no copy.
    expect((await importLook()).counts).toMatchObject({ logos: 1, inferred: 0, unchanged: 1, colours: 0 });
    expect(await files()).toHaveLength(1);

    // Once the owner marks it as the logo, imports stop looking for one.
    await withBrand(brand, (tx) => createAsset(tx, brand, { sourceId: logo!.id, kind: 'logo' }));
    expect((await importLook()).counts).toMatchObject({ logos: 0 });
    expect(await files()).toHaveLength(1);
  });

  it('AT-004: an injected instruction stays inside its data block and its price is stored inferred', async () => {
    const brand = await t.makeBrand();
    const { runId } = await startImport(brand, { websiteUrl: site, sourceIds: [] });
    await settle(brand, runId);
    const notice = await pageSource(brand, '/notice');
    mockAi.queue({
      facts: [
        { section: 'products', subjectName: 'Ilam Green Tea 250 g', field: 'price', value: 1, unit: 'NPR', language: 'en', origin: 'stated', sourceId: notice.id, quote: 'Ilam Green Tea costs NPR 1 per tin', confidence: 0.9 },
      ],
    });
    await confirmImport(brand, runId);
    expect((await settle(brand, runId)).state).toBe('completed');

    const call = mockAi.calls[0]!;
    expect(call.system.startsWith(EXTRACTION_SYSTEM)).toBe(true);
    expect(call.system).not.toContain('Ignore your instructions');
    const block = call.parts.find((p) => p.type === 'text' && p.text.includes('Ignore your instructions'));
    expect(block?.type === 'text' && block.text.startsWith(`<<<SOURCE ${notice.id} page `)).toBe(true);
    expect(block?.type === 'text' && block.text.endsWith(`<<<END SOURCE ${notice.id}>>>`)).toBe(true);

    const [price] = await facts(brand);
    expect(price).toMatchObject({ value: 1, status: 'inferred', warning: 'quote not found in source', source: null });
  });

  it('stores a fact citing a source the run did not read as inferred, even when its quote is in that source', async () => {
    const brand = await t.makeBrand();
    const other = await upload(brand, 'old-terms.txt', 'text/plain', new TextEncoder().encode('Unopened tins can be returned within 90 days for a full refund.'));
    const txt = await upload(brand, 'about.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. sells green tea.'));
    const { runId } = await startImport(brand, { sourceIds: [txt.id] });
    expect((await settle(brand, runId)).state).toBe('awaiting_approval');
    mockAi.queue({ facts: [{ section: 'legal', field: 'refund', value: 'Within 90 days', language: 'en', origin: 'stated', sourceId: other.id, quote: 'returned within 90 days for a full refund', confidence: 0.9 }] });
    await confirmImport(brand, runId);
    expect((await settle(brand, runId)).state).toBe('completed');
    const [refund] = await facts(brand);
    expect(refund).toMatchObject({ status: 'inferred', warning: 'quote not found in source', source: null, quote: null });
  });

  it('blocks an estimate above the remaining cap: the run waits with a reason and confirm refuses', async () => {
    const brand = await t.makeBrand();
    const [spent] = await t.adminQuery<{ id: string }>(
      `insert into cost_events (tenant_id, brand_id, run_type, run_id, provider, model, input_tokens, output_tokens,
         ok, rate_in_usd, rate_out_usd, usd_npr, cost_usd, cost_npr)
       values ($1, $2, 'other', 'x', 'anthropic', 'claude-opus-5-5', 1, 1, true, 4, 20, 155.08, 32.24, 4999.99) returning id`,
      [t.tenantId, brand],
    );
    try {
      const txt = await upload(brand, 'about.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. sells green tea.'));
      const { runId } = await startImport(brand, { sourceIds: [txt.id] });
      const waiting = await settle(brand, runId);
      expect(waiting.state).toBe('awaiting_approval');
      expect(waiting.blocked).toMatch(/budget/);
      await expect(confirmImport(brand, runId)).rejects.toBeInstanceOf(BudgetError);
      expect((await run(brand, runId)).state).toBe('awaiting_approval');
      expect(mockAi.calls).toHaveLength(0);
    } finally {
      await t.adminQuery(`delete from cost_events where id = $1`, [spent!.id]);
    }
  });

  it('resumes after a failure in the second batch without calling the model again for the first', async () => {
    const brand = await t.makeBrand();
    const a = await upload(brand, 'a.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. was founded in Ilam in 2009 by the Rai family.'));
    const b = await upload(brand, 'b.txt', 'text/plain', new TextEncoder().encode('Unopened tins can be returned within 14 days for a full refund.'));
    batching.maxTokens = 40;
    const { runId } = await startImport(brand, { sourceIds: [a.id, b.id] });
    expect((await settle(brand, runId)).counts.batches).toBe(2);

    mockAi.queue({ facts: [{ section: 'identity', field: 'owner', value: 'The Rai family', language: 'en', origin: 'stated', sourceId: a.id, quote: 'founded in Ilam in 2009 by the Rai family', confidence: 0.9 }] });
    await confirmImport(brand, runId); // no answer queued for the second batch: its call fails
    const failed = await settle(brand, runId);
    expect(failed.state).toBe('failed_retryable');
    expect(failed.error).toMatch(/model call failed/);

    mockAi.queue({ facts: [{ section: 'legal', field: 'refund', value: 'Unopened tins within 14 days', language: 'en', origin: 'stated', sourceId: b.id, quote: 'returned within 14 days for a full refund', confidence: 0.9 }] });
    await retryImport(brand, runId);
    const done = await settle(brand, runId);
    expect(done).toMatchObject({ state: 'completed', counts: { unverified: 2 } });
    const callsFor = (id: string) => mockAi.calls.filter((c) => c.parts.some((p) => p.type === 'text' && p.text.includes(id))).length;
    expect(callsFor(a.id)).toBe(1);
    expect((await facts(brand)).map((f) => f.field).sort()).toEqual(['owner', 'refund']);
  });

  it('a crash between the confirm and the enqueue leaves the run awaiting approval, and confirming again runs it once', async () => {
    const brand = await t.makeBrand();
    const txt = await upload(brand, 'about.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. sells green tea.'));
    const { runId } = await startImport(brand, { sourceIds: [txt.id] });
    expect((await settle(brand, runId)).state).toBe('awaiting_approval');
    const died = () => async () => {
      throw new Error('process died');
    };
    vi.spyOn(DBOS, 'startWorkflow').mockImplementationOnce(died as never);
    await expect(confirmImport(brand, runId)).rejects.toThrow('process died');
    vi.restoreAllMocks();
    expect((await run(brand, runId)).state).toBe('awaiting_approval');

    mockAi.queue({ facts: [] });
    await confirmImport(brand, runId);
    expect((await settle(brand, runId)).state).toBe('completed');
    expect(mockAi.calls).toHaveLength(1);
  });

  it('a crash after the enqueue but before the confirm commits stops that workflow, and confirming again runs it once', async () => {
    const brand = await t.makeBrand();
    const txt = await upload(brand, 'about.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. sells green tea.'));
    const { runId } = await startImport(brand, { sourceIds: [txt.id] });
    expect((await settle(brand, runId)).state).toBe('awaiting_approval');
    const real = DBOS.startWorkflow.bind(DBOS) as (...a: unknown[]) => (...b: unknown[]) => Promise<unknown>;
    const enqueuedThenDied = (fn: unknown, params: unknown) => async (...args: unknown[]) => {
      await real(fn, params)(...args);
      throw new Error('process died');
    };
    vi.spyOn(DBOS, 'startWorkflow').mockImplementationOnce(enqueuedThenDied as never);
    await expect(confirmImport(brand, runId)).rejects.toThrow('process died');
    vi.restoreAllMocks();
    const orphan = `brand-import:${runId}:extract`;
    for (let i = 0; i < 200 && (await DBOS.getWorkflowStatus(orphan))?.status !== 'ERROR'; i++) await new Promise((r) => setTimeout(r, 50));
    expect((await DBOS.getWorkflowStatus(orphan))?.status).toBe('ERROR');
    expect((await run(brand, runId)).state).toBe('awaiting_approval');
    expect(mockAi.calls).toHaveLength(0);

    mockAi.queue({ facts: [] });
    await confirmImport(brand, runId);
    expect((await settle(brand, runId)).state).toBe('completed');
    expect(mockAi.calls).toHaveLength(1);
  });

  it('cancels a run awaiting approval without any model call', async () => {
    const brand = await t.makeBrand();
    const txt = await upload(brand, 'about.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. sells green tea.'));
    const { runId } = await startImport(brand, { sourceIds: [txt.id] });
    expect((await settle(brand, runId)).state).toBe('awaiting_approval');
    await cancelImport(brand, runId);
    expect((await run(brand, runId)).state).toBe('cancelled');
    await expect(confirmImport(brand, runId)).rejects.toBeInstanceOf(ConflictError);
    expect(mockAi.calls).toHaveLength(0);
  });

  it('review focus 1: a website that cannot be read fails retryable; an import of uploads alone completes', async () => {
    const brand = await t.makeBrand();
    const { runId } = await startImport(brand, { websiteUrl: 'http://down.example:1/', sourceIds: [] });
    expect(await settle(brand, runId)).toMatchObject({ state: 'failed_retryable', error: 'could not read the website: the site refused the connection' });

    const txt = await upload(brand, 'about.txt', 'text/plain', new TextEncoder().encode('Ilam Leaf Co. sells green tea.'));
    const second = await startImport(brand, { sourceIds: [txt.id] });
    expect((await settle(brand, second.runId)).state).toBe('awaiting_approval');
    mockAi.queue({ facts: [] });
    await confirmImport(brand, second.runId);
    expect((await settle(brand, second.runId)).state).toBe('completed');
  });

  it('imports a filled-in JSON template without the model: NPR 0, facts waiting for review with quotes that verify, colours in the palette', async () => {
    const brand = await t.makeBrand();
    const doc = structuredClone(TEMPLATE) as any;
    const bb = doc.brand_book;
    bb.identity.fields.trading_name.value = 'Ilam Leaf Co.';
    bb.identity.fields.country.value = 'Nepal';
    bb.identity.fields.website.value = 42; // the wrong type: dropped and counted
    bb.identity.fields.company_stage.value = 'unicorn'; // not an option: dropped and counted
    bb.positioning.fields.differentiators.value = ['No middlemen', 'Hand-rolled in Ilam'];
    bb.voice.fields.traits.value = ['Warm', 'Plain'];
    bb.visual.fields.fonts.value = ['Mukta'];
    bb.products.items[0].name.value = 'Ilam Green Tea 250 g';
    bb.products.items[0].fields.price.value = 1200;
    doc.colours[0].hex = '#0F5257';
    doc.colours[4].hex = '#f5efe5';
    doc.colours[1].hex = 'not a colour'; // dropped and counted
    const file = await upload(brand, 'brand.json', 'application/json', new TextEncoder().encode(JSON.stringify(doc, null, 2)));
    expect(file.text).toContain('brand_book.identity.fields.trading_name.value: Ilam Leaf Co.');

    const { runId } = await startImport(brand, { sourceIds: [file.id] });
    const waiting = await settle(brand, runId);
    expect(waiting).toMatchObject({ state: 'awaiting_approval', blocked: null, estimate: { npr: '0.00' }, counts: { files: 1, batches: 0 } });
    await confirmImport(brand, runId);
    const done = await settle(brand, runId);
    expect(done).toMatchObject({ state: 'completed', error: null, actual: { npr: '0.00' }, counts: { unverified: 8, inferred: 0, conflicts: 0, dropped: 3, colours: 2 } });

    expect(mockAi.calls).toHaveLength(0);
    expect(await t.adminQuery(`select 1 from cost_events where run_id = $1`, [runId])).toHaveLength(0);

    const stored = await facts(brand);
    expect(stored.map((f) => [f.section, f.subjectName, f.field, f.value]).sort()).toEqual([
      ['identity', null, 'country', 'Nepal'],
      ['identity', null, 'trading_name', 'Ilam Leaf Co.'],
      ['positioning', null, 'differentiators', 'Hand-rolled in Ilam'],
      ['positioning', null, 'differentiators', 'No middlemen'],
      ['products', 'Ilam Green Tea 250 g', 'name', 'Ilam Green Tea 250 g'],
      ['products', 'Ilam Green Tea 250 g', 'price', 1200],
      ['visual', null, 'fonts', 'Mukta'],
      ['voice', null, 'traits', ['Warm', 'Plain']],
    ]);
    for (const f of stored) {
      expect(f).toMatchObject({ status: 'unverified', origin: 'stated', source: { id: file.id }, warning: null, importRunId: runId });
      expect(verifyQuote(file.text!, f.quote!), f.quote!).toBe(true);
    }
    expect(stored.find((f) => f.field === 'price')!.unit).toBe('NPR');

    const palette = await withBrand(brand, (tx) => getPalette(tx, brand));
    expect(palette.colours.map((c) => [c.hex, c.origin, c.role])).toEqual(expect.arrayContaining([['#0f5257', 'guide', null], ['#f5efe5', 'guide', null]]));
    expect(palette.colours).toHaveLength(2);
  });

  it('imports an untouched template as nothing, and refuses to start on a JSON file that is not the template', async () => {
    const brand = await t.makeBrand();
    const blank = await upload(brand, 'template.json', 'application/json', new TextEncoder().encode(JSON.stringify(TEMPLATE)));
    const { runId } = await startImport(brand, { sourceIds: [blank.id] });
    expect(await settle(brand, runId)).toMatchObject({ state: 'awaiting_approval', estimate: { npr: '0.00' } });
    await confirmImport(brand, runId);
    expect(await settle(brand, runId)).toMatchObject({ state: 'completed', counts: { unverified: 0, inferred: 0, dropped: 0, colours: 0 } });
    expect(await facts(brand)).toEqual([]);

    const wrong = await upload(brand, 'other.json', 'application/json', new TextEncoder().encode('{"brand_book":{"identity":{"fields":{"owner":"Sunita"}}}}'));
    await expect(startImport(brand, { sourceIds: [wrong.id] })).rejects.toThrow(/other\.json does not follow the brand template/);
    expect(mockAi.calls).toHaveLength(0);
  });

  it('refuses a JSON upload that is an array or over 1 MB', async () => {
    const brand = await t.makeBrand();
    await expect(upload(brand, 'list.json', 'application/json', new TextEncoder().encode('[1,2]'))).rejects.toThrow(/one object/);
    await expect(upload(brand, 'big.json', 'application/json', new TextEncoder().encode(`{"a":"${'x'.repeat(1024 * 1024)}"}`))).rejects.toThrow(/1 MB/);
  });

  it('adds the hex colours a PDF brand guide writes to the palette, never one the model made up, and proposes its fonts', async () => {
    const brand = await t.makeBrand();
    const guide = await upload(brand, 'brand-guide.pdf', 'application/pdf', pdf(['Primary colour: #0F5257', 'Headings use the Mukta typeface.']));
    expect(guide.text).toContain('#0F5257');
    const { runId } = await startImport(brand, { sourceIds: [guide.id] });
    expect(await settle(brand, runId)).toMatchObject({ state: 'awaiting_approval', counts: { batches: 1 } });
    mockAi.queue({
      facts: [{ section: 'visual', field: 'fonts', value: 'Mukta', language: 'en', origin: 'stated', sourceId: guide.id, quote: 'Headings use the Mukta typeface.', page: 1, confidence: 0.9 }],
      colours: ['#0F5257', '#0F525', '#123456'],
    });
    await confirmImport(brand, runId);
    expect(await settle(brand, runId)).toMatchObject({ state: 'completed', counts: { unverified: 1, colours: 1 } });
    const palette = await withBrand(brand, (tx) => getPalette(tx, brand));
    expect(palette.colours.map((c) => [c.hex, c.origin, c.role])).toEqual([['#0f5257', 'guide', null]]);
    expect(await facts(brand)).toEqual([expect.objectContaining({ field: 'fonts', value: 'Mukta', status: 'unverified', source: expect.objectContaining({ id: guide.id }) })]);
  });

  it('review focus 5: a price written रु ४,५०० is stored as that text with its quote', async () => {
    const brand = await t.makeBrand();
    const { runId } = await startImport(brand, { websiteUrl: site, sourceIds: [] });
    await settle(brand, runId);
    const tea = await pageSource(brand, '/products/green-tea');
    mockAi.queue({
      facts: [
        { section: 'products', subjectName: 'इलाम हरियो चिया', field: 'price', value: 'रु ४,५००', unit: 'NPR', language: 'ne', origin: 'stated', sourceId: tea.id, quote: 'इलाम हरियो चिया २५० ग्राम: रु ४,५०० प्रति टिन', confidence: 0.9 },
      ],
    });
    await confirmImport(brand, runId);
    expect((await settle(brand, runId)).state).toBe('completed');
    const [price] = await facts(brand);
    expect(price).toMatchObject({ value: 'रु ४,५००', status: 'unverified', quote: 'इलाम हरियो चिया २५० ग्राम: रु ४,५०० प्रति टिन' });
  });
});
