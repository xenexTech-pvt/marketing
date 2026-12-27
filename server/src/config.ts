import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().default(8000),
  DATABASE_URL: z.string().default('postgres://marketing_app:marketing_app@127.0.0.1:5436/marketing'),
  DATABASE_ADMIN_URL: z.string().default('postgres://marketing:marketing@127.0.0.1:5436/marketing'),
  DBOS_SYSTEM_DATABASE_URL: z.string().default('postgres://marketing:marketing@127.0.0.1:5436/marketing_dbos'),
  S3_ENDPOINT: z.string().default('http://127.0.0.1:8333'),
  S3_BUCKET: z.string().default('marketing-dev'),
  S3_ACCESS_KEY_ID: z.string().default('dev'),
  S3_SECRET_ACCESS_KEY: z.string().default('dev'),
  AI_MODEL: z.string().default('anthropic:claude-opus-5-5'),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  DEEPSEEK_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  // The image model behind Studio's "Generate pictures" (src/ai/registry.ts). Unset, picture generation is off (503).
  IMAGE_MODEL: z.string().optional(),
  // Web and Maps search for competitor discovery (src/search). Without a key, Find competitors answers 503.
  SEARCH_PROVIDER: z.enum(['serper', 'mock']).default('serper'),
  SERPER_API_KEY: z.string().optional(),
  // Meta (Facebook Pages + Instagram) publishing. Without all five, the connect and publish routes answer 503.
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_CONFIG_ID: z.string().optional(),
  PUBLIC_URL: z.string().optional(),
  // The other platforms' apps (docs/platform-apps.md). Each set is all or none; without it that platform's Connect button says it is not set up.
  X_CLIENT_ID: z.string().optional(),
  X_CLIENT_SECRET: z.string().optional(),
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  // true once the id and secret are those of the app LinkedIn approved for the Community Management API: Pages as well as profiles.
  LINKEDIN_PAGES: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  YOUTUBE_CLIENT_ID: z.string().optional(),
  YOUTUBE_CLIENT_SECRET: z.string().optional(),
  THREADS_APP_ID: z.string().optional(),
  THREADS_APP_SECRET: z.string().optional(),
  // TikTok API for Business: the app's id and secret, and the "TikTok account holder authorization URL" its app page shows.
  TIKTOK_APP_ID: z.string().optional(),
  TIKTOK_APP_SECRET: z.string().optional(),
  TIKTOK_AUTHORIZE_URL: z.string().url().optional(),
  // Sign-in (Better Auth). Required in production; the API refuses to start without it. 32 or more random characters.
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  // Optional Google sign-in: both or none. Register `${PUBLIC_URL}/api/auth/callback/google` as the redirect URI.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Outgoing mail for invitations and password links (nodemailer URL, e.g. smtps://user:pass@host:465). Without it, development writes mail to server/.outbox.
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  // Base64 of 32 random bytes: seals channel tokens at rest (src/secrets.ts).
  SECRETS_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be base64 of 32 bytes').optional(),
  AI_MONTHLY_CAP_NPR: z.string().regex(/^\d+(\.\d+)?$/).default('5000'),
  // A research run estimated above this waits for the owner's confirmation.
  RESEARCH_RUN_CAP_NPR: z.string().regex(/^\d+(\.\d+)?$/).default('150'),
  // The most any brand's ad spend cap may be set to, in whole NPR: a hard ceiling an Owner cannot raise in the app (Paid).
  ADS_CAP_CEILING_NPR: z.string().regex(/^\d+$/).default('100000'),
  USD_NPR: z.string().regex(/^\d+(\.\d+)?$/).default('155.08'),
  TENANT_SLUG: z.string().default('xenextech'),
  // pm2 sets it per cluster instance (0, 1, …); it names this process's DBOS executor (workflows/index.ts).
  NODE_APP_INSTANCE: z.string().regex(/^\d+$/).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

type Config = z.infer<typeof schema>;

/** The development defaults above, with the passwords of docker-compose.dev.yml: never a production value. */
const DEV_ONLY = ['DATABASE_URL', 'DATABASE_ADMIN_URL', 'DBOS_SYSTEM_DATABASE_URL', 'S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;
/** Each platform app's settings: all or none. */
const PLATFORM_APPS = [
  ['X_CLIENT_ID', 'X_CLIENT_SECRET'], ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'], ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
  ['THREADS_APP_ID', 'THREADS_APP_SECRET'], ['TIKTOK_APP_ID', 'TIKTOK_APP_SECRET', 'TIKTOK_AUTHORIZE_URL'],
] as const;
const DEV_PASSWORDS = new Set(['', 'marketing', 'marketing_app', 'dev']);

/** Parses the environment. With NODE_ENV=production it refuses the development defaults, the mock models, the mock search provider and a missing key. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const c = schema.parse(env);
  if (env.NODE_ENV !== 'production') return c;
  const unsafe: string[] = DEV_ONLY.filter((k) => !env[k] || DEV_PASSWORDS.has(env[k]!));
  for (const k of ['DATABASE_URL', 'DATABASE_ADMIN_URL', 'DBOS_SYSTEM_DATABASE_URL'] as const)
    if (env[k] && !unsafe.includes(k) && DEV_PASSWORDS.has(decodeURIComponent(URL.parse(env[k]!)?.password ?? ''))) unsafe.push(k);
  if (c.AI_MODEL === 'mock') unsafe.push('AI_MODEL');
  if (c.SEARCH_PROVIDER === 'mock') unsafe.push('SEARCH_PROVIDER');
  if (c.AI_MODEL.startsWith('anthropic:') && !c.ANTHROPIC_API_KEY) unsafe.push('ANTHROPIC_API_KEY');
  if (c.AI_MODEL.startsWith('deepseek:') && !c.DEEPSEEK_API_KEY) unsafe.push('DEEPSEEK_API_KEY');
  if (c.IMAGE_MODEL?.startsWith('openai:') && !c.OPENAI_API_KEY) unsafe.push('OPENAI_API_KEY');
  if (c.IMAGE_MODEL?.startsWith('mock')) unsafe.push('IMAGE_MODEL');
  if ((c.AI_MODEL.startsWith('openrouter:') || c.IMAGE_MODEL?.startsWith('openrouter:')) && !c.OPENROUTER_API_KEY) unsafe.push('OPENROUTER_API_KEY');
  const meta = ['META_APP_ID', 'META_APP_SECRET', 'META_CONFIG_ID', 'PUBLIC_URL', 'SECRETS_KEY'] as const;
  if (meta.slice(0, 3).some((k) => c[k])) unsafe.push(...meta.filter((k) => !c[k]));
  for (const set of PLATFORM_APPS) if (set.some((k) => c[k])) unsafe.push(...[...set, 'PUBLIC_URL' as const, 'SECRETS_KEY' as const].filter((k) => !c[k] && !unsafe.includes(k)));
  if (!c.BETTER_AUTH_SECRET) unsafe.push('BETTER_AUTH_SECRET');
  if (!c.SMTP_URL) unsafe.push('SMTP_URL');
  if (!c.MAIL_FROM) unsafe.push('MAIL_FROM');
  if (!c.PUBLIC_URL && !unsafe.includes('PUBLIC_URL')) unsafe.push('PUBLIC_URL');
  if (!!c.GOOGLE_CLIENT_ID !== !!c.GOOGLE_CLIENT_SECRET) unsafe.push(c.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID');
  if (unsafe.length) throw new Error(`NODE_ENV=production: set ${unsafe.join(', ')} (unset, a development value, or a development password)`);
  return c;
}

export const config: Config = parseConfig(process.env);
