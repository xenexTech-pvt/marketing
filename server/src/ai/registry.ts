/**
 * A model the gateway may call, with its list price in USD per million tokens (decimal strings).
 * `thinkingTokens` is for a model that thinks before it answers: the provider counts that thinking against
 * the output cap, so the gateway adds this many tokens to every call's cap (ai/index.ts).
 */
type ModelEntry = { provider: string; modelId: string; inUsdPerM: string; outUsdPerM: string; thinkingTokens?: number; licence?: string };

/** The licence line of a text model: its output rights are the provider's, and were not reviewed when the entry was added. */
const OWN_TERMS = (who: string) => `Output rights follow ${who}'s terms; not yet reviewed for the pilot`;

const models: Record<string, ModelEntry> = {
  'anthropic:claude-opus-5-5': { provider: 'anthropic', modelId: 'claude-opus-5-5', inUsdPerM: '4', outUsdPerM: '20', licence: OWN_TERMS('Anthropic') },
  // Through OpenRouter's Anthropic-compatible endpoint, with OPENROUTER_API_KEY. The free model is for local testing.
  // It thinks first: a 10-keyword answer of 48 tokens took 827 of thinking, and a cap of 512 was spent before any answer.
  'openrouter:nvidia/nemotron-3.5-super-vl:free': { provider: 'openrouter', modelId: 'nvidia/nemotron-3.5-super-vl:free', inUsdPerM: '0', outUsdPerM: '0', thinkingTokens: 8192, licence: OWN_TERMS('NVIDIA, through OpenRouter') },
  'openrouter:anthropic/claude-opus-5.5': { provider: 'openrouter', modelId: 'anthropic/claude-opus-5.5', inUsdPerM: '4', outUsdPerM: '20', licence: OWN_TERMS('Anthropic, through OpenRouter') },
  // DeepSeek's own API, with DEEPSEEK_API_KEY. `deepseek-chat` answers without a reasoning step, so it needs no thinkingTokens.
  // The price is the list price found on 2026-12-17 (USD 0.14 in, 0.28 out per million, cache miss) and sources disagreed
  // about peak-hour rates: set it from the account's pricing page before the first paid run.
  'deepseek:deepseek-chat': { provider: 'deepseek', modelId: 'deepseek-chat', inUsdPerM: '0.14', outUsdPerM: '0.28', licence: OWN_TERMS('DeepSeek') },
  // AI_MODEL=mock: answers from ai/mock.ts, priced like the default model so budget checks behave the same.
  mock: { provider: 'mock', modelId: 'mock', inUsdPerM: '4', outUsdPerM: '20' },
  // One input "token" is one query: USD 1 per 1,000 queries. Set each endpoint from the account's actual rate (a Maps query may cost more credits).
  'serper:web': { provider: 'serper', modelId: 'web', inUsdPerM: '1000', outUsdPerM: '0' },
  'serper:places': { provider: 'serper', modelId: 'places', inUsdPerM: '1000', outUsdPerM: '0' },
  'mock:web': { provider: 'mock', modelId: 'web', inUsdPerM: '1000', outUsdPerM: '0' },
  'mock:places': { provider: 'mock', modelId: 'places', inUsdPerM: '1000', outUsdPerM: '0' },
  // Image models, priced as one input "token" per picture: USD 0.03 a picture is 30000 per million. Keyed `image:<IMAGE_MODEL>`.
  // qwen/qwen-image-3 was USD 0.03 a picture at 1K or 2K on OpenRouter on 2026-12-13; check it against the model's page before changing.
  'image:openrouter:qwen/qwen-image-3': { provider: 'openrouter', modelId: 'qwen/qwen-image-3', inUsdPerM: '30000', outUsdPerM: '0' },
  // OpenAI's guide on 2026-12-23: a medium 1024x1024 picture is 1,449 output tokens at USD 30 per million (USD 0.0435), the other
  // two sizes less. The prompt is extra (USD 5 per million), so the price is rounded up to USD 0.047 to cover it.
  // OpenAI retires image models within months (gpt-image-1 stopped on 2026-10-23): read its deprecations page when a call says the model does not exist.
  'image:openai:gpt-image-2.6-flare': { provider: 'openai', modelId: 'gpt-image-2.6-flare', inUsdPerM: '47000', outUsdPerM: '0' },
  'image:mock': { provider: 'mock', modelId: 'image', inUsdPerM: '30000', outUsdPerM: '0' },
  'image:mock-single': { provider: 'mock', modelId: 'image-single', inUsdPerM: '30000', outUsdPerM: '0' },
};

/**
 * An image model IMAGE_MODEL may name. `licence` is the line a picked picture's asset records as its licence: write it
 * after reading the model's terms, and set `commercialUse` only when those terms allow it. `costKey` prices its calls.
 */
export type ImageModelEntry = {
  name: string; provider: 'openrouter' | 'openai' | 'mock'; modelId: string; maxPerCall: number; resolution?: string; quality?: string; licence: string; commercialUse?: boolean; costKey: string;
};

const imageModels: Record<string, Omit<ImageModelEntry, 'costKey' | 'name'>> = {
  // OpenRouter's terms (6.1) leave the rights in an output to each model's own terms; Alibaba Cloud's terms for this model
  // were not reviewed when this entry was added, so commercialUse is not claimed. Read them before the pilot relies on it.
  'openrouter:qwen/qwen-image-3': {
    provider: 'openrouter', modelId: 'qwen/qwen-image-3', maxPerCall: 6, resolution: '2K',
    licence: "AI-generated with Qwen Image 3 (Alibaba Cloud) through OpenRouter; the rights in it follow the model provider's terms",
  },
  // OpenAI's terms for outputs were not read when this entry was added, so commercialUse is not claimed. Read them before the pilot relies on it.
  'openai:gpt-image-2.6-flare': {
    provider: 'openai', modelId: 'gpt-image-2.6-flare', maxPerCall: 4, quality: 'medium',
    licence: "AI-generated with OpenAI gpt-image-2.6-flare; the rights in it follow OpenAI's terms",
  },
  mock: { provider: 'mock', modelId: 'image', maxPerCall: 4, licence: 'Test picture', commercialUse: true },
  'mock-single': { provider: 'mock', modelId: 'image-single', maxPerCall: 1, licence: 'Test picture', commercialUse: true },
};

export function imageModelEntry(name: string): ImageModelEntry {
  const entry = imageModels[name];
  if (!entry) throw new Error(`Unknown image model "${name}": add it to src/ai/registry.ts`);
  return { ...entry, name, costKey: `image:${name}` };
}

export function modelEntry(model: string): ModelEntry {
  const entry = models[model];
  if (!entry) throw new Error(`Unknown model "${model}": add it to src/ai/registry.ts`);
  return entry;
}

const TEXT_PROVIDERS = new Set(['anthropic', 'openrouter', 'deepseek']);

/** The text models a brand may pick for a task: real providers only (not the mock, search or picture entries). */
export function selectableTextModels(): { id: string; entry: ModelEntry }[] {
  return Object.entries(models).filter(([id, m]) => TEXT_PROVIDERS.has(m.provider) && !id.startsWith('image:')).map(([id, entry]) => ({ id, entry }));
}

/** The image models a brand may pick: every one but the test models. */
export function selectableImageModels(): ImageModelEntry[] {
  return Object.keys(imageModels).filter((n) => imageModels[n]!.provider !== 'mock').map(imageModelEntry);
}
