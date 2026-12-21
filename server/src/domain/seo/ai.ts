import { z } from 'zod';
import { dataBlock, dataJson, estimateTokens, type AiPart } from '../../ai/index.ts';
import { config } from '../../config.ts';
import type { ApprovedFact, Money } from '../../contracts/common.ts';
import { estimateCost } from '../costs/index.ts';
import { cleanCut } from '../../text/normalise.ts';

/** Facts as the model reads them, with the ids it cites. */
export const factsBlock = (facts: ApprovedFact[]) =>
  dataBlock('approved_facts', dataJson(facts.map((f) => ({ id: f.id, field: f.field, subject: f.subjectName, value: f.value, unit: f.unit }))));

export const MAX_FACTS = 40;
export const text = (t: string): AiPart[] => [{ type: 'text', text: t }];

/** The most a call can cost: the system prompt plus the longest input it can get, and its output cap. */
export const priceOf = (system: string, inputChars: number, maxOutput: number): Money =>
  estimateCost(config.AI_MODEL, estimateTokens([{ type: 'text', text: `${system}${'x'.repeat(inputChars)}` }]), maxOutput);

export const oneLine = (s: string, max: number) => cleanCut(s.replace(/\s+/g, ' '), max);
export const Rating = z.number().int().min(1).max(5);
