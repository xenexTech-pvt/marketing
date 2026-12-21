// A small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF. Cells that start a formula are
// neutralised on the way out (export), never on the way in.
export const MAX_ROWS = 2000;

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** A cell for a CSV file a spreadsheet will open: a leading = + - @ tab or CR would run as a formula, so it gets a quote mark first. */
export function csvCell(v: string | number | null): string {
  let s = v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

const GUESS: Record<string, RegExp> = {
  name: /^(full[ _-]?)?name$|^contact|^customer/i, email: /e-?mail/i, phone: /phone|mobile|whatsapp|contact[ _-]?no/i, campaign: /campaign|utm/i, intent: /interest|intent|message|enquiry|inquiry|note/i,
};
export const guessMapping = (headers: string[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [field, re] of Object.entries(GUESS)) { const h = headers.find((x) => re.test(x.trim())); if (h) out[field] = h; }
  return out;
};
