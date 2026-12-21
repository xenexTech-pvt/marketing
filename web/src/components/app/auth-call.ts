import { ApiError } from '@/lib/api/client';

/**
 * A call to Better Auth (`/api/auth/*`) or a public invitation route. It throws an ApiError with the server's words, a plain
 * message for a rate limit, and never redirects: a wrong password is a 401 here and must stay on the sign-in page.
 */
export async function authCall<T = Record<string, unknown>>(path: string, body?: object, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = body ? 'POST' : 'GET'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'unavailable', 'Prachaar’s server did not answer. Try again in a moment.');
  }
  const data = (await res.json().catch(() => null)) as (Record<string, unknown> & { code?: string; message?: string; error?: { code?: string; message?: string } }) | null;
  if (res.ok) return data as T;
  if (res.status === 429) throw new ApiError(429, 'rate_limited', 'Too many attempts. Wait a few minutes, then try again.');
  throw new ApiError(res.status, data?.error?.code ?? data?.code ?? 'error', data?.error?.message ?? data?.message ?? 'This could not be done. Try again.');
}
