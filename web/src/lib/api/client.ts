import createClient from 'openapi-fetch';
import type { components, paths } from './schema';

/** The typed API client. Paths and bodies come from server/openapi.json (`pnpm api:types`). */
export const api = createClient<paths>({ baseUrl: '' });

export type Schemas = components['schemas'];
export type Money = Schemas['Money'];

/** A non-2xx answer, or no answer at all (status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** On a 403: the least role the action needs, and the role the person holds on the brand (null when it is not a brand role). */
  readonly need?: string;
  readonly role?: string | null;
  constructor(status: number, code: string, message: string, access?: { need?: string; role?: string | null }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.need = access?.need;
    this.role = access?.role;
  }
}

/** The sign-in page with a way back to where the person was. Never loops: from an auth page it is the plain sign-in page. */
export function signInUrl(): string {
  const here = window.location.pathname + window.location.search;
  return /^\/(sign-in|accept-invitation|reset-password)/.test(here) || !here.startsWith('/app') ? '/sign-in' : `/sign-in?next=${encodeURIComponent(here)}`;
}

/** A path the sign-in page may send the person back to: one of our own app paths, nothing else (no other site, no protocol-relative link). */
export const safeNext = (next: string | null | undefined): string => (next && /^\/app(\/|$|\?)/.test(next) ? next : '/app/brands');

/** The data of an openapi-fetch call, or an ApiError carrying the base error body's code and message. */
export async function unwrap<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let result: Awaited<typeof call>;
  try {
    result = await call;
  } catch {
    throw new ApiError(0, 'unavailable', 'Prachaar’s server did not answer.');
  }
  const { data, error, response } = result;
  if (response.ok) return data as T;
  if (response.status === 401 && typeof window !== 'undefined') window.location.replace(signInUrl());
  const body = (error as { error?: { code?: string; message?: string; need?: string; role?: string | null } } | undefined)?.error;
  if (body?.code && body.message) throw new ApiError(response.status, body.code, body.message, response.status === 403 ? { need: body.need, role: body.role } : undefined);
  // No error body: the proxy answered because the API is down or overloaded.
  throw new ApiError(response.status, response.status === 429 ? 'rate_limited' : 'unavailable', 'Prachaar’s server did not answer.');
}

/** What to tell the owner about a failure: the API's own message, else the fallback. */
export const errorMessage = (e: unknown, fallback = 'Something went wrong.'): string => (e instanceof Error && e.message ? e.message : fallback);

/** True for an API answer with this status (a 409 means the thing changed under the owner, a 404 that it is gone). */
export const hasStatus = (e: unknown, status: number): e is ApiError => e instanceof ApiError && e.status === status;
