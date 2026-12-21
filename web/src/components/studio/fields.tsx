'use client';

import type { Schemas } from '@/lib/api/client';
import { label } from '@/lib/labels';

export function factLabel(f: Schemas['StudioFactRef']): string {
  const value = f.value === undefined || f.value === null ? '' : typeof f.value === 'string' ? f.value : JSON.stringify(f.value);
  return `${f.subjectName ?? label(f.section)} · ${label(f.field)}${value ? `: ${value}${f.unit ? ` ${f.unit}` : ''}` : ''}`;
}

export function Area({ label, value, onChange, lang, hint, maxLength }: { label: string; value: string; onChange: (t: string) => void; lang?: string; hint?: string; maxLength?: number }) {
  const id = `a-${label.replace(/\W+/g, '-')}`;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      {/* field-sizing grows the box with its text, so long Devanagari lines are never clipped */}
      <textarea
        id={id} lang={lang} rows={1} value={value} maxLength={maxLength} aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)} className="input field-sizing-content h-auto min-h-10 resize-y py-2 leading-normal"
      />
      {hint ? <p id={`${id}-hint`} className="hint">{hint}</p> : null}
    </div>
  );
}
