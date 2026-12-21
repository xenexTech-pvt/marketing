import { randomUUID } from 'node:crypto';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { APICallError, generateText, RetryError, type LanguageModel, type ModelMessage } from 'ai';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config.ts';
import type { Money } from '../contracts/common.ts';
import { tenantOf, withBrand } from '../db/tenant.ts';
import { estimateCost, recordCost, remainingMonthlyCap } from '../domain/costs/index.ts';
import { assertAiAllowed } from '../domain/roles/guard.ts';
import { rolePrompt } from '../domain/roles/prompts.ts';
import { BudgetError } from '../http/errors.ts';
import { estimateTokens, type AiPart } from './estimate.ts';
import { AiError } from './errors.ts';
export {textModelFor} from './choice.ts';
import {attemptId} from './images.ts';
import { textModelFor } from './choice.ts';
import { mockModel } from './mock.ts';
import { modelEntry } from './registry.ts';

export { estimateTokens, type AiPart } from './estimate.ts';
export { AiError } from './errors.ts';
export { dataBlock, dataJson } from './blocks.ts';
export { mockAi } from './mock.ts';
export { generateImages, imagesFor, imagesReady, ImagesUnavailable, picturePrice, type GeneratedImage, type ImageModelEntry } from './images.ts';
export { mockImages } from './images-mock.ts';
export { imageModelEntry, selectableImageModels, selectableTextModels, modelEntry } from './registry.ts';
export { providerConfigured, providerKeyName, providerNames } from './providers.ts';
export { modelTasks, taskOf, textUsable, imageUsable, pickText, type ModelTask } from './choice.ts';


const DEFAULT_MAX_OUTPUT = 8192;

function languageModel(model: string): LanguageModel {
  if (model === 'mock') return mockModel;
  const m = modelEntry(model);
  if (m.provider === 'anthropic') return createAnthropic({ apiKey: config.ANTHROPIC_API_KEY })(m.modelId);
  if (m.provider === 'openrouter') return createAnthropic({ baseURL: 'https://openrouter.ai/api/v1', apiKey: config.OPENROUTER_API_KEY })(m.modelId);
  if (m.provider === 'deepseek') return createDeepSeek({ apiKey: config.DEEPSEEK_API_KEY })(m.modelId);
  throw new Error(`No provider for ${model}`);
}

/** The JSON in a model answer, with or without a code fence. */
function parseJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1]! : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(body);
}

type Call = { text: string; refused: boolean; inputTokens: number; outputTokens: number };

async function callModel(model: string, system: string, messages: ModelMessage[], maxOutputTokens: number): Promise<Call> {
  try {
    // No `tools`: text inside a source can never trigger an action.
    const r = await generateText({ model: languageModel(model), system, messages, maxOutputTokens, maxRetries: 2 });
    return {
      text: r.text,
      refused: r.finishReason === 'content-filter',
      inputTokens: r.usage.inputTokens ?? 0,
      outputTokens: r.usage.outputTokens ?? 0,
    };
  } catch (e) {
    // The SDK wraps the provider's error in a RetryError once its own retries are used up.
    const last = RetryError.isInstance(e) ? e.lastError : e;
    if (APICallError.isInstance(last) && last.statusCode === 429) {
      const perDay = /per[-\s]day/i.test(`${last.message} ${last.responseBody ?? ''}`);
      throw new AiError(
        perDay
          ? "The model's daily request limit is used up. It resets at 00:00 UTC. Until then, retry later, add credits with the model provider, or set another AI_MODEL."
          : 'The model is busy right now. Retry in a minute.',
        true,
      );
    }
    const retryable = APICallError.isInstance(e) ? e.isRetryable : true;
    // No cause: the SDK's error holds the whole request (prompt, facts, files), and DBOS stores a step's error with its causes.
    throw new AiError(`The model call failed: ${(e as Error).message}`, retryable);
  }
}

/**
 * One structured extraction: checks the tenant's monthly cap (BudgetError), calls the model with no
 * tools, validates the answer against the schema with one repair attempt, and records a cost_events
 * row for every call, failed or not. Throws AiError { retryable } when it cannot return a valid object.
 */
export async function extract<T>(o: {
  attempt?:string;
  brandId: string;
  runType: string;
  runId: string;
  system: string;
  parts: AiPart[];
  schema: z.ZodType<T>;
  maxOutputTokens?: number;
}): Promise<{ object: T; cost: Money }> {
  // The brand's model for this kind of run (Settings, Models), else the server's AI_MODEL.
  const model = await textModelFor(o.brandId, o.runType);
  // A model that thinks first spends its thinking from the same cap, so a small cap can be used up before the answer starts.
  // shortcut: the estimates modules compute for a run (estimateCost with their own caps) leave this allowance out; add it there when a paid model gets thinkingTokens.
  const maxOutputTokens = (o.maxOutputTokens ?? DEFAULT_MAX_OUTPUT) + (modelEntry(model).thinkingTokens ?? 0);
  const jsonSchema = JSON.stringify(z.toJSONSchema(o.schema, { unrepresentable: 'any' }));
  // The role's active prompt (Owner-edited, versioned) and the data-not-instructions rules come first, the call site's own task after.
  const preamble = await withBrand(o.brandId, (tx) => rolePrompt(tx, o.runType));
  const system = `${preamble ? `${preamble}\n\n` : ''}${o.system}\n\nAnswer with one JSON object and nothing else. It must match this JSON Schema:\n${jsonSchema}`;
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: o.parts.map((p) =>
        p.type === 'text' ? p : { type: 'file' as const, mediaType: p.mediaType, data: p.data, filename: p.filename },
      ),
    },
  ];
  const used = { input: 0, output: 0 };

  let callNumber=0;
  const attempt = async (): Promise<{ call: Call; parsed?: T; problem?: string }> => {
    const inputTokens = estimateTokens([{ type: 'text', text: system }, ...o.parts]) + used.input;
    const estimate = estimateCost(model, inputTokens, maxOutputTokens);
    const cost = { id: o.attempt ? attemptId("text:"+o.attempt+":"+callNumber++) : randomUUID(), brandId: o.brandId, runType: o.runType, runId: o.runId, model };
    // The check and a cost row reserving the estimate commit together, one tenant transaction at a
    // time, so concurrent calls cannot each spend the same remainder. The row gets the real usage below.
    await withBrand(o.brandId, async (tx) => {
      await assertAiAllowed(tx, o.brandId, o.runType, estimate.npr);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ai-cap:${await tenantOf(tx)}`}, 0))`);
      if(o.attempt && (await tx.execute(sql`select 1 from cost_events where id = ${cost.id}`)).rows.length)
        throw new AiError('This call was interrupted. Check its cost before retrying.',true);
      const remaining = await remainingMonthlyCap(tx);
      if (Number(estimate.npr) > Number(remaining.npr))
        throw new BudgetError(`This call may cost NPR ${estimate.npr}; NPR ${remaining.npr} of this month's AI budget is left`);
      await recordCost(tx, { ...cost, inputTokens, outputTokens: maxOutputTokens, ok: false });
    });

    let call: Call;
    try {
      call = await callModel(model, system, messages, maxOutputTokens);
    } catch (e) {
      await withBrand(o.brandId, (tx) => recordCost(tx, { ...cost, inputTokens: 0, outputTokens: 0, ok: false }));
      throw e;
    }
    used.input += call.inputTokens;
    used.output += call.outputTokens;
    let parsed: T | undefined;
    let problem: string | undefined;
    if (!call.refused) {
      try {
        const result = o.schema.safeParse(parseJson(call.text));
        if (result.success) parsed = result.data;
        else problem = z.prettifyError(result.error);
      } catch {
        problem = 'The answer was not valid JSON.';
      }
    }
    await withBrand(o.brandId, (tx) =>
      recordCost(tx, { ...cost, inputTokens: call.inputTokens, outputTokens: call.outputTokens, ok: parsed !== undefined }),
    );
    return { call, parsed, problem };
  };

  const done = (object: T) => ({ object, cost: estimateCost(model, used.input, used.output) });

  const first = await attempt();
  if (first.call.refused) throw new AiError('The model declined to answer', false);
  if (first.parsed !== undefined) return done(first.parsed);

  messages.push(
    { role: 'assistant', content: first.call.text },
    {
      role: 'user',
      content: `Your answer did not match the schema:\n${first.problem}\nAnswer again with only the corrected JSON object.`,
    },
  );
  const second = await attempt();
  if (second.call.refused) throw new AiError('The model declined to answer', false);
  if (second.parsed !== undefined) return done(second.parsed);
  throw new AiError(`The model's answer did not match the schema after one repair: ${second.problem}`, false);
}

