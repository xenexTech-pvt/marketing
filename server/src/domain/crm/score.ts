// The lead score: a sum of plain reasons the screen lists, so a person can see why it is what it is. No model is involved.
import type { ScoreReason } from '../../db/schema/crm.ts';

export type ScoreInput = {
  source: 'inbox' | 'form' | 'manual' | 'import';
  sourceDetail: string | null;
  hasEmail: boolean; hasPhone: boolean;
  intent: string | null; campaign: string | null;
  stage: string; consentGranted: boolean;
};

const STAGE: Record<string, [number, string]> = {
  engaged: [10, 'Engaged with us'], qualified: [20, 'Qualified'], opportunity: [30, 'An open opportunity'], customer: [40, 'Already a customer'],
};

export function scoreOf(i: ScoreInput): { score: number; reasons: ScoreReason[] } {
  if (i.stage === 'disqualified') return { score: 0, reasons: [{ label: 'Disqualified', points: 0 }] };
  const r: ScoreReason[] = [];
  const add = (label: string, points: number) => void r.push({ label, points });
  if (i.source === 'form') add('Filled in a form', 25);
  else if (i.source === 'inbox') add(`Wrote to us${i.sourceDetail ? ` on ${i.sourceDetail}` : ''}`, 15);
  else if (i.source === 'manual') add('Added by a person', 10);
  else add('Imported from a list', 5);
  if (i.hasEmail && i.hasPhone) add('Email and phone known', 15);
  else if (i.hasEmail || i.hasPhone) add(i.hasEmail ? 'Email known' : 'Phone known', 10);
  else add('No way to reach them yet', 0);
  if (i.intent) add('Said what they want', 10);
  if (i.campaign) add('Came from a campaign', 5);
  if (i.consentGranted) add('Agreed to hear from us', 15);
  const s = STAGE[i.stage];
  if (s) add(s[1], s[0]);
  return { score: Math.min(100, r.reduce((t, x) => t + x.points, 0)), reasons: r };
}
