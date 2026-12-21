'use client';

import { useState } from 'react';
import { MutationError } from '@/components/app';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { useAct } from './lib';

const FIELDS = [['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['campaign', 'Campaign'], ['intent', 'Interest']] as const;
type Mapping = Partial<Record<(typeof FIELDS)[number][0], string>>;

/** Import CSV: choose the file, say which column is which, see what would happen (duplicates, bad rows), then import. */
export function ImportPanel({ brandId, onClose }: { brandId: string; onClose: () => void }) {
  const [csv, setCsv] = useState('');
  const [mapping, setMapping] = useState<Mapping>({});
  const [result, setResult] = useState<Schemas['CrmImportResult'] | null>(null);
  const path = { params: { path: { brandId } } };
  const preview = useAct(brandId, async (text: string) => unwrap(api.POST('/api/brands/{brandId}/crm/import/preview', { ...path, body: { csv: text } })));
  const run = useAct(brandId, async (dryRun: boolean) => unwrap(api.POST('/api/brands/{brandId}/crm/import', { ...path, body: { csv, mapping, dryRun } })));
  const p = preview.data;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setCsv(text); setResult(null);
    preview.mutate(text, { onSuccess: (r) => setMapping(r.guess as Mapping) });
  };

  return (
    <section aria-label="Import CSV" className="panel grid gap-3 p-4">
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Import contacts from CSV</h2><button type="button" className="btn btn-quiet" onClick={onClose}>Close</button></div>
      <p className="hint">Duplicates are found by email and phone after tidying (case, spaces, country code) and skipped. Imported people have no consent until you record it.</p>
      <label className="field"><span className="label">CSV file</span><input type="file" accept=".csv,text/csv" className="input py-2" onChange={(e) => void pick(e.target.files?.[0])} /></label>
      <MutationError error={preview.error} />
      {p ? (
        <div className="grid gap-3">
          <p className="text-sm">{p.rowCount} rows. Say which column is which:</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {FIELDS.map(([f, label]) => (
              <label key={f} className="field"><span className="label">{label}</span>
                <select className="input" value={mapping[f] ?? ''} onChange={(e) => { setMapping({ ...mapping, [f]: e.target.value || undefined }); setResult(null); }}>
                  <option value="">Not in the file</option>
                  {p.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" disabled={run.isPending} onClick={() => run.mutate(true, { onSuccess: setResult })}>Check for duplicates</button>
            <button type="button" className="btn btn-primary" disabled={run.isPending || !result || result.created === 0 || !result.dryRun} onClick={() => run.mutate(false, { onSuccess: setResult })}>Import {result?.dryRun ? `${result.created} new` : ''}</button>
          </div>
          <MutationError error={run.error} />
          {result ? (
            <div role="status" className="grid gap-1 text-sm">
              <p><strong>{result.dryRun ? 'Check:' : 'Imported:'}</strong> {result.created} {result.dryRun ? 'new' : 'created'}, {result.duplicates} duplicates skipped, {result.invalid} rows with a problem.</p>
              {result.problems.length ? <ul className="text-muted">{result.problems.map((x) => <li key={x.row}>Row {x.row}: {x.reason}</li>)}</ul> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
