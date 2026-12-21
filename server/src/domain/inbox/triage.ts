// The rules around the model: what no AI reply may answer, how long a reply may wait, and what a reply may state. Pure.
import type { ApprovedFact } from '../../contracts/common.ts';
import type { humanOnlyReasons } from '../../db/schema/inbox.ts';
import { asciiDigits, foldText, WORD_END, WORD_START } from '../../text/normalise.ts';

export type HumanOnly = (typeof humanOnlyReasons)[number];

const w = (words: string[]) => new RegExp(`${WORD_START}(?:${words.join('|')})${WORD_END}`, 'u');
// A backstop under the model: a hit here is human only whatever the model says, and the model cannot clear it. Checked on folded text.
const RULES: [HumanOnly, RegExp][] = [
  ['safety', w(['rash', 'rashes', 'allerg\\w*', 'sick', 'vomit\\w*', 'poison\\w*', 'hospital\\w*', 'injur\\w*', 'choke\\w*', 'chok\\w*', 'unsafe', 'contaminat\\w*', 'diarrh\\w*', 'swollen', 'swelling', 'fell ill', 'got ill'])],
  ['legal', w(['lawyer', 'lawyers', 'attorney', 'legal action', 'sue', 'sued', 'suing', 'lawsuit', 'court', 'police', 'consumer protection', 'fraud', 'defamation'])],
  ['privacy', w(['my data', 'personal data', 'my personal information', 'delete my \\w+', 'gdpr', 'privacy', 'data breach', 'leaked'])],
  ['crisis', w(['journalist', 'reporter', 'press', 'viral', 'boycott', 'scam', 'scammers', 'fake product'])],
];

/** Which topic no AI reply may answer, or null. The first rule that matches, in the order safety, legal, privacy, crisis. */
export function humanOnlyOf(text: string): HumanOnly | null {
  const t = foldText(text);
  return RULES.find(([, re]) => re.test(t))?.[0] ?? null;
}

/** The reason, in the words the screen shows. */
export const HUMAN_ONLY_LABEL: Record<HumanOnly, string> = {
  safety: 'Possible health or safety report. No AI reply is allowed: a person must respond now.',
  legal: 'Possible legal matter. No AI reply is allowed: a person must respond.',
  privacy: 'A privacy request. No AI reply is allowed: a person must respond.',
  crisis: 'Possible public crisis. No AI reply is allowed: a person must respond.',
};

const MIN = 60_000;
/** Minutes a message may wait for a first reply: urgent 60, a complaint 120, a question or lead 240, anything else 1440. Praise and spam have none. */
export function slaMinutes(i: { category: string | null; urgency: string | null; humanOnly: string | null }): number | null {
  if (i.category === 'spam') return null;
  if (i.humanOnly || i.urgency === 'high') return 60;
  if (i.category === 'complaint') return 120;
  if (i.category === 'question' || i.category === 'lead' || i.category === null) return 240;
  return 1440;
}
export const slaDue = (receivedAt: Date, i: Parameters<typeof slaMinutes>[0]): Date | null => {
  const m = slaMinutes(i);
  return m === null ? null : new Date(receivedAt.getTime() + m * MIN);
};

const NUMBER = /\d+(?:[.,]\d+)*/g;
/** The numbers in a text, digits of every script folded to ASCII and thousands commas dropped. */
export const numbersIn = (s: string): string[] => (asciiDigits(s).match(NUMBER) ?? []).map((n) => n.replace(/,(?=\d{3}\b)/g, '').replace(/[.,]+$/, ''));

const factText = (f: ApprovedFact) => `${typeof f.value === 'string' ? f.value : JSON.stringify(f.value)} ${f.unit ?? ''}`;

/** The numbers in the reply that no cited fact and no word of the customer's own message carries. A number the model claims is backed is checked here too. */
export function unbackedNumbers(reply: string, cited: ApprovedFact[], customerText: string): string[] {
  const known = new Set([...cited.flatMap((f) => numbersIn(factText(f))), ...numbersIn(customerText)]);
  return [...new Set(numbersIn(reply).filter((n) => !known.has(n)))];
}
