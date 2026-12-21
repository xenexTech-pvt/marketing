import { and, eq } from 'drizzle-orm';
import {
  imageUsable, pickText, providerConfigured, selectableImageModels, selectableTextModels, textUsable, type ModelTask,
} from '../../ai/index.ts';
import { imageModelNameFor, modelTasks } from '../../ai/choice.ts';
import { config } from '../../config.ts';
import { modelChoices } from '../../db/schema/settings.ts';
import type { Tx } from '../../db/tenant.ts';
import { ConflictError, ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { brandCosts, estimateCost } from '../costs/index.ts';
import { currentActor } from '../../auth/context.ts';
import { monthlyCapNpr } from '../controls/index.ts';

const capSource = async (tx: Tx) => ({ source: (await monthlyCapNpr(tx)).source, serverDefault: config.AI_MONTHLY_CAP_NPR });

const TASKS: Record<ModelTask, { label: string; description: string }> = {
  research: { label: 'Research', description: 'Reading competitor pages, finding competitors, opportunities and battlecards.' },
  copy: { label: 'Copy', description: 'Captions, the week plan, campaign briefs and brand drafts.' },
  images: { label: 'Images', description: 'Pictures made for a slide in Studio.' },
};

/** The models a brand may choose from, with price, licence and whether the server has the provider's key (never the key). */
export function modelList() {
  const text = selectableTextModels().map(({ id, entry }) => ({
    id, kind: 'text' as const, provider: entry.provider, label: entry.modelId,
    price: { unit: '1M tokens' as const, input: estimateCost(id, 1_000_000, 0), output: estimateCost(id, 0, 1_000_000) },
    licence: entry.licence ?? 'Not reviewed', commercialUse: null,
    configured: providerConfigured(entry.provider), serverDefault: config.AI_MODEL === id,
  }));
  const images = selectableImageModels().map((m) => ({
    id: m.name, kind: 'image' as const, provider: m.provider, label: m.modelId,
    price: { unit: 'picture' as const, input: estimateCost(m.costKey, 1, 0), output: null },
    licence: m.licence, commercialUse: m.commercialUse ?? null,
    configured: providerConfigured(m.provider), serverDefault: config.IMAGE_MODEL === m.name,
  }));
  return [...text, ...images];
}

export async function modelsView(tx: Tx, brandId: string) {
  const choices = await tx.select().from(modelChoices).where(eq(modelChoices.brandId, brandId));
  const tasks = await Promise.all(modelTasks.map(async (task) => {
    const choice = choices.find((c) => c.task === task)?.model ?? null;
    const effective = task === 'images' ? (await imageModelNameFor(brandId)) ?? null : pickText(choice, config.AI_MODEL);
    const usable = choice !== null && (task === 'images' ? imageUsable(choice) : textUsable(choice));
    const fallback = choice !== null && !usable ? `${choice} cannot run: its provider key is not set on the server, so ${effective ?? 'no model'} runs instead` : null;
    return { task, ...TASKS[task], choice, effective, usingDefault: !usable, fallback };
  }));
  const costs = await brandCosts(tx, brandId);
  return { tasks, models: modelList(), cap: { month: costs.month, cap: costs.cap, spent: costs.total, remaining: costs.remaining, ...(await capSource(tx)) } };
}

/** Sets or clears the brand's model for a task. The model must be a selectable one of the task's kind whose key is set. */
export async function setChoice(tx: Tx, brandId: string, task: ModelTask, model: string | null) {
  if (model === null) {
    await tx.delete(modelChoices).where(and(eq(modelChoices.brandId, brandId), eq(modelChoices.task, task)));
  } else {
    const entry = task === 'images' ? selectableImageModels().find((m) => m.name === model) : selectableTextModels().find((m) => m.id === model);
    if (!entry) throw new ValidationError(`${model} is not a ${task === 'images' ? 'picture' : 'text'} model Prachaar can use`);
    const provider = 'entry' in entry ? entry.entry.provider : entry.provider;
    if (!providerConfigured(provider)) throw new ConflictError(`The server has no key for ${provider}: add it before choosing this model`);
    await tx.insert(modelChoices).values({ brandId, task, model }).onConflictDoUpdate({ target: [modelChoices.brandId, modelChoices.task], set: { model, updatedAt: new Date() } });
  }
  await audit(tx, { brandId, actor: currentActor(), action: 'settings.model.set', objectType: 'model_choice', objectId: task, result: 'ok', reason: model ?? 'server model' });
  return modelsView(tx, brandId);
}
