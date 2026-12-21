// Which model a brand uses for a task. The choice is stored by the settings module (table model_choices); every model
// call reads it here, so no other module picks a provider.
import { and, eq } from 'drizzle-orm';
import { config } from '../config.ts';
import { modelChoices, modelTasks, type ModelTask } from '../db/schema/settings.ts';
import { withBrand } from '../db/tenant.ts';
import { providerConfigured } from './providers.ts';
import { selectableImageModels, selectableTextModels } from './registry.ts';

export { modelTasks, type ModelTask };

/** The task a run type belongs to: research runs, pictures, and every other text call (copy, plan, brand). */
export function taskOf(runType: string): ModelTask {
  if (runType.startsWith('research')) return 'research';
  if (runType.startsWith('studio_picture')) return 'images';
  return 'copy';
}

export async function storedChoice(brandId: string, task: ModelTask): Promise<string | null> {
  const [r] = await withBrand(brandId, (tx) => tx.select({ model: modelChoices.model }).from(modelChoices).where(and(eq(modelChoices.brandId, brandId), eq(modelChoices.task, task))));
  return r?.model ?? null;
}

/** Whether `id` is a text model a task may use here: in the registry, selectable and its provider's key is set. */
export const textUsable = (id: string): boolean => selectableTextModels().some((m) => m.id === id && providerConfigured(m.entry.provider));
export const imageUsable = (id: string): boolean => selectableImageModels().some((m) => m.name === id && providerConfigured(m.provider));

/** The stored choice if it can run now, else the server's model. The mock default is never replaced: tests and mock runs stay mock. */
export function pickText(choice: string | null, serverModel: string): string {
  if (serverModel === 'mock') return serverModel;
  return choice && textUsable(choice) ? choice : serverModel;
}

/** The text model for a run of `runType`. */
export async function textModelFor(brandId: string, runType: string): Promise<string> {
  if (config.AI_MODEL === 'mock') return config.AI_MODEL;
  return pickText(await storedChoice(brandId, taskOf(runType)), config.AI_MODEL);
}

/** The picture model name for the brand: its choice if usable, else IMAGE_MODEL (a mock IMAGE_MODEL is never replaced). */
export async function imageModelNameFor(brandId: string): Promise<string | undefined> {
  if (config.IMAGE_MODEL?.startsWith('mock')) return config.IMAGE_MODEL;
  const choice = await storedChoice(brandId, 'images');
  return choice && imageUsable(choice) ? choice : config.IMAGE_MODEL;
}
