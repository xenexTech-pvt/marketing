// Meta's Graph API: one call, its timeout (30 s unless the caller says) and its errors as ConnectorError kinds. The token goes as the
// access_token parameter and never into an error message; nor do the login's app secret, code and user token.
import { ConnectorError, type ConnectorErrorKind } from './types.ts';

/** Checked against Meta's changelog on 2026-12-09 (v27.0, released 2026-11-04). */
export const GRAPH_VERSION = 'v27.0';

/** Tests set fetch; graph() uses it before the global one. */
export const testGraph: { fetch?: typeof fetch } = {};

/** The text with the token and every access_token= value blanked. */
export const redactToken = (text: string, token: string): string =>
  (token ? text.replaceAll(token, '[redacted]') : text).replace(/access_token=[^&\s"']*/g, 'access_token=[redacted]');

/** Parameters as secret as the token: the login's app secret, its code and the short-lived user token. */
const SECRET_PARAMS = ['client_secret', 'code', 'fb_exchange_token'];

function kindOf(code: unknown): ConnectorErrorKind | null {
  if (typeof code !== 'number') return null;
  if ([190, 102, 463, 467].includes(code)) return 'auth';
  if (code === 10 || (code >= 200 && code <= 299)) return 'scope';
  if ([4, 17, 32, 613].includes(code) || (code >= 80001 && code <= 80009)) return 'rate_limited';
  return null;
}

/** How long Meta says a rate limit lasts (x-business-use-case-usage, in minutes), in seconds; undefined when it does not say. */
function regainSeconds(res: Response): number | undefined {
  try {
    const usage = JSON.parse(res.headers.get('x-business-use-case-usage') ?? '{}');
    const minutes = Math.max(0, ...Object.values(usage).flat().map((u: any) => Number(u?.estimated_time_to_regain_access) || 0));
    return minutes > 0 ? minutes * 60 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Calls the Graph API and answers its JSON; an empty token sends none. final marks the call that makes the post: there,
 * anything that may have posted (no answer, a timeout, a 5xx, is_transient, codes 1 and 2) is a timeout, so the job is
 * reconciled, not resent.
 */
export async function graph(
  path: string,
  o: { token: string; method?: 'GET' | 'POST'; params?: Record<string, string>; host?: 'graph' | 'graph-video'; final?: boolean; timeoutSeconds?: number },
): Promise<any> {
  const { token, method = 'GET', host = 'graph', final = false, timeoutSeconds = 30 } = o;
  const params = new URLSearchParams(o.params);
  if (token) params.set('access_token', token);
  const url = `https://${host}.facebook.com/${GRAPH_VERSION}/${path}`;
  const transient = (why: string) => new ConnectorError(final ? 'timeout' : 'server', `${why} (${method} ${path})`);
  let res: Response;
  try {
    res = await (testGraph.fetch ?? fetch)(method === 'GET' ? `${url}?${params}` : url, {
      method, body: method === 'POST' ? params : undefined, signal: AbortSignal.timeout(timeoutSeconds * 1000),
    });
  } catch (e) {
    throw transient(e instanceof Error && e.name === 'TimeoutError' ? `Meta did not answer within ${timeoutSeconds} seconds` : 'Meta could not be reached');
  }
  const body: any = await res.json().catch(() => null);
  if (res.ok && body) return body;
  const err = body?.error;
  const secrets = [token, ...SECRET_PARAMS.map((k) => o.params?.[k] ?? '')];
  const message = typeof err?.message === 'string' ? secrets.reduce(redactToken, err.message) : `Meta answered HTTP ${res.status}`;
  const kind = kindOf(err?.code);
  if (kind) throw new ConnectorError(kind, message, kind === 'rate_limited' ? regainSeconds(res) : undefined);
  if (!err || res.status >= 500 || err.is_transient || err.code === 1 || err.code === 2) throw transient(message);
  throw new ConnectorError('unsupported', message);
}
