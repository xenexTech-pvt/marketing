// CSV in and out. Import maps the file's columns to contact fields, checks each row, skips duplicates by normalised email or phone,
// and reports row numbers and reasons, never the values. Export is Owner only (permissions.ts) and writes an audit row with a count.
import type { z } from '@hono/zod-openapi';
import { currentActor } from '../../auth/context.ts';
import type * as C from '../../contracts/crm.ts';
import { crmContacts } from '../../db/schema/crm.ts';
import type { Tx } from '../../db/tenant.ts';
import { ValidationError } from '../../http/errors.ts';
import { eq } from 'drizzle-orm';
import { audit } from '../audit/index.ts';
import { checkReach, findDuplicate, insertContact } from './contacts.ts';
import { csvCell, guessMapping, MAX_ROWS, parseCsv } from './csv.ts';

function table(csv: string): { headers: string[]; rows: string[][] } {
  const all = parseCsv(csv);
  if (all.length < 2) throw new ValidationError('The file needs a header row and at least one row');
  if (all.length - 1 > MAX_ROWS) throw new ValidationError(`The file has more than ${MAX_ROWS} rows; split it`);
  return { headers: all[0]!.map((h) => h.trim()), rows: all.slice(1) };
}

export function previewImport(csv: string): z.infer<typeof C.ImportPreview> {
  const { headers, rows } = table(csv);
  return { headers, rowCount: rows.length, sample: rows.slice(0, 3).map((r) => headers.map((_, i) => (r[i] ?? '').slice(0, 80))), guess: guessMapping(headers) };
}

export async function importContacts(tx: Tx, brandId: string, b: z.infer<typeof C.ImportBody>): Promise<z.infer<typeof C.ImportResult>> {
  const { headers, rows } = table(b.csv);
  const col = (f: keyof typeof b.mapping): number => {
    const h = b.mapping[f];
    if (!h) return -1;
    const i = headers.indexOf(h);
    if (i < 0) throw new ValidationError(`The column chosen for ${f} is not in the file`);
    return i;
  };
  const at = { name: col('name'), email: col('email'), phone: col('phone'), campaign: col('campaign'), intent: col('intent') };
  if (at.email < 0 && at.phone < 0) throw new ValidationError('Map at least an email or a phone column: they are how duplicates are found');
  const cell = (r: string[], i: number) => (i < 0 ? null : (r[i] ?? '').trim() || null);
  const out = { dryRun: b.dryRun, rows: rows.length, created: 0, duplicates: 0, invalid: 0, problems: [] as { row: number; reason: string }[] };
  const bad = (row: number, reason: string) => { out.invalid++; if (out.problems.length < 50) out.problems.push({ row, reason }); };
  const seen = new Set<string>();
  for (const [n, r] of rows.entries()) {
    const row = n + 2;
    const email = cell(r, at.email);
    const phone = cell(r, at.phone);
    if (!email && !phone) { bad(row, 'No email or phone'); continue; }
    let reach: ReturnType<typeof checkReach>;
    try { reach = checkReach(email, phone); } catch (e) { bad(row, (e as Error).message); continue; }
    const keys = [reach.emailKey && `e:${reach.emailKey}`, reach.phoneKey && `p:${reach.phoneKey}`].filter((k): k is string => !!k);
    if (keys.some((k) => seen.has(k)) || (await findDuplicate(tx, brandId, reach.emailKey, reach.phoneKey))) { out.duplicates++; continue; }
    keys.forEach((k) => seen.add(k));
    out.created++;
    if (b.dryRun) continue;
    await insertContact(tx, brandId, {
      name: cell(r, at.name) ?? '', email, phone, source: 'import', sourceDetail: b.sourceDetail ?? 'CSV import', campaign: cell(r, at.campaign), intent: cell(r, at.intent),
    }, { kind: 'imported', detail: 'Imported from a CSV file' });
  }
  if (!b.dryRun && out.created) {
    await audit(tx, { brandId, actor: currentActor(), action: 'crm.imported', objectType: 'brand', objectId: brandId, result: 'ok', reason: `${out.created} contacts created, ${out.duplicates} duplicates, ${out.invalid} invalid` });
  }
  return out;
}

const COLS = ['name', 'email', 'phone', 'stage', 'source', 'source_detail', 'campaign', 'assignee', 'score', 'created_at'] as const;

export async function exportContacts(tx: Tx, brandId: string): Promise<z.infer<typeof C.Export>> {
  const rows = await tx.select().from(crmContacts).where(eq(crmContacts.brandId, brandId));
  const lines = [COLS.join(',')];
  for (const r of rows) {
    lines.push([r.name, r.email, r.phone, r.stage, r.source, r.sourceDetail, r.campaign, r.assignee, r.score, r.createdAt.toISOString()].map((v) => csvCell(v as string | number | null)).join(','));
  }
  await audit(tx, { brandId, actor: currentActor(), action: 'crm.exported', objectType: 'brand', objectId: brandId, result: 'ok', reason: `${rows.length} contacts` });
  return { filename: `contacts-${new Date().toISOString().slice(0, 10)}.csv`, csv: `${lines.join('\r\n')}\r\n`, rows: rows.length };
}
