// A topic's score: the five ratings multiplied, scaled to 0 to 10, divided by the effort's weight. Every part is stored with the
// topic and shown, so nobody has to trust a number that cannot be taken apart. The ratings are 1 to 5; two come from rules, three
// from the model's reading of the facts, and none is a search volume.
import type { SeoScore } from '../../db/schema/seo.ts';

export const EFFORT_WEIGHT = { S: 1, M: 1.5, L: 2 } as const;
/** How strongly each kind of search points at a buyer. */
export const INTENT_RATING = { transactional: 5, commercial: 4, informational: 2, navigational: 1 } as const;
export const SCORE_FORMULA = 'score = relevance × intent × feasibility × conversion × evidence ÷ 3125 × 10 ÷ effort weight (S 1, M 1.5, L 2)';

const clamp = (n: number) => Math.min(5, Math.max(1, Math.round(n)));

export function scoreTopic(i: { relevance: number; intent: keyof typeof INTENT_RATING; feasibility: number; conversion: number; factCount: number; fromResearch: boolean; effort: 'S' | 'M' | 'L' }): SeoScore {
  const relevance = clamp(i.relevance);
  const feasibility = clamp(i.feasibility);
  const conversion = clamp(i.conversion);
  const intent = INTENT_RATING[i.intent];
  // One approved fact is some evidence; each more, and a research finding behind it, add to it.
  const evidence = clamp(i.factCount + (i.fromResearch ? 1 : 0));
  const raw = (relevance * intent * feasibility * conversion * evidence) / 3125 * 10;
  return { relevance, intent, feasibility, conversion, evidence, effort: i.effort, score: Math.round((raw / EFFORT_WEIGHT[i.effort]) * 10) / 10 };
}
