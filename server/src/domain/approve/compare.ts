// What changed between a draft's previous version and its current one: every piece of copy, and the facts it cites.
import type { z } from '@hono/zod-openapi';
import type * as C from '../../contracts/approve.ts';
import type { PastVersion, ReadyDraft } from './studio.ts';

type Row = z.infer<typeof C.CompareRow>;
type Content = {
  copies?: { language?: string; sentences?: { text?: string }[]; hashtags?: string[]; cta?: string }[];
  slides?: { headline?: string; subline?: string; badge?: string }[];
  scenes?: { onScreenText?: string; voiceover?: string }[];
};

/** Every piece of copy as label and text, in reading order. A piece with no text is left out. */
function units(content: unknown): Map<string, string> {
  const c = (content ?? {}) as Content;
  const out = new Map<string, string>();
  const put = (label: string, text: unknown) => {
    if (typeof text === 'string' && text.trim()) out.set(label, text.trim());
  };
  for (const copy of c.copies ?? []) {
    const l = copy.language ?? '?';
    put(`caption (${l})`, (copy.sentences ?? []).map((s) => s.text ?? '').join(' '));
    put(`call to action (${l})`, copy.cta);
    put(`hashtags (${l})`, (copy.hashtags ?? []).join(' '));
  }
  (c.slides ?? []).forEach((s, i) => {
    put(`slide ${i + 1} headline`, s.headline);
    put(`slide ${i + 1} subline`, s.subline);
    put(`slide ${i + 1} badge`, s.badge);
  });
  (c.scenes ?? []).forEach((s, i) => {
    put(`scene ${i + 1} on-screen text`, s.onScreenText);
    put(`scene ${i + 1} voiceover`, s.voiceover);
  });
  return out;
}

/** Text that differs only in invisible characters or look-alike letters still counts as changed: the strings are compared as written. */
export function compare(current: Pick<ReadyDraft, 'currentVersion' | 'content' | 'factIds'>, prev: PastVersion | null, label: Map<string, string>): z.infer<typeof C.Compare> {
  const now = units(current.content);
  const before = units(prev?.content);
  const rows: Row[] = [];
  for (const where of new Set([...before.keys(), ...now.keys()])) {
    const [b, a] = [before.get(where) ?? null, now.get(where) ?? null];
    rows.push({ where, before: b, after: a, status: b === null ? 'added' : a === null ? 'removed' : b === a ? 'same' : 'changed' });
  }
  const [was, is] = [new Set(prev?.factIds ?? []), new Set(current.factIds)];
  const facts = [...new Set([...was, ...is])].map((id) => ({ id, label: label.get(id) ?? null, status: (was.has(id) && is.has(id) ? 'kept' : is.has(id) ? 'added' : 'removed') as 'kept' | 'added' | 'removed' }));
  return {
    version: current.currentVersion, previousVersion: prev?.version ?? null, rows, facts,
    changed: rows.filter((r) => r.status !== 'same').length + facts.filter((f) => f.status !== 'kept').length,
  };
}
