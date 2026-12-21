import { config } from '../config.ts';

const KEYS = {
  anthropic: 'ANTHROPIC_API_KEY', openrouter: 'OPENROUTER_API_KEY', deepseek: 'DEEPSEEK_API_KEY', openai: 'OPENAI_API_KEY', serper: 'SERPER_API_KEY',
} as const;

export const providerNames = Object.keys(KEYS) as (keyof typeof KEYS)[];
/** The environment variable that holds a provider's key (its name, never its value). */
export const providerKeyName = (provider: string): string | null => (KEYS as Record<string, string>)[provider] ?? null;

/** Whether the provider's key is set. Answers true or false only: the key itself never leaves config. */
export function providerConfigured(provider: string): boolean {
  if (provider === 'mock') return true;
  const k = providerKeyName(provider);
  return k !== null && Boolean((config as Record<string, unknown>)[k]);
}
