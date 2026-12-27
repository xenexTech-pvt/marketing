// One HTTP call to a platform's API: its timeout, and its failures as ConnectorError kinds. Secrets never reach an error message.
import { ConnectorError, type ConnectorErrorKind } from './types.ts';

/** Tests set fetch; every platform call but Meta's Graph API (graph.ts) uses it before the global one. */
export const testHttp: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {};

export const pause = (ms: number): Promise<void> => (testHttp.sleep ?? ((n: number) => new Promise<void>((r) => setTimeout(r, n))))(ms);

/** The most one send may take before it gives up, from its start: the sweep in send.ts calls a job stalled after 15 minutes. */
export const SEND_MS = 12 * 60_000;

export type Answer = { status: number; headers: Headers; body: any };
export type Call = {
  /** The platform's name, for messages. */
  who: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  json?: unknown; form?: Record<string, string>; multipart?: FormData; bytes?: Uint8Array;
  /** Blanked in every message: tokens, codes, client secrets. */
  secrets?: (string | undefined)[];
  /** The call that makes the post public: anything that may have posted is a timeout, so the job is reconciled and never sent again. */
  final?: boolean;
  timeoutSeconds?: number;
  /** Statuses besides 2xx that are an answer and not an error (a 308 of a resumable upload). */
  accept?: number[];
  /** What the platform's own error means, or null to go by the HTTP status. */
  kindOf?: (status: number, body: any) => ConnectorErrorKind | null;
  /** The platform's own words for the error, or null. */
  messageOf?: (body: any) => string | null;
};

export const redact = (text: string, secrets: (string | undefined)[] = []): string =>
  secrets.reduce<string>((t, s) => (s && s.length > 5 ? t.replaceAll(s, '[redacted]') : t), text);

function byStatus(status: number): ConnectorErrorKind {
  if (status === 401) return 'auth';
  if (status === 403) return 'scope';
  if (status === 429) return 'rate_limited';
  return status >= 500 || status === 408 ? 'server' : 'unsupported';
}

/** Seconds until a rate limit ends: Retry-After, or an x-rate-limit-reset time in epoch seconds. */
function waitSeconds(h: Headers): number | undefined {
  const after = Number(h.get('retry-after'));
  if (Number.isFinite(after) && after > 0) return after;
  const reset = Number(h.get('x-rate-limit-reset'));
  return Number.isFinite(reset) && reset > 0 ? Math.max(1, Math.ceil(reset - Date.now() / 1000)) : undefined;
}

export async function call(url: string, o: Call): Promise<Answer> {
  const { who, method = 'GET', final = false, timeoutSeconds = 30 } = o;
  const path = new URL(url).pathname;
  const transient = (why: string) => new ConnectorError(final ? 'timeout' : 'server', `${why} (${method} ${path})`);
  const headers: Record<string, string> = { ...o.headers };
  let body: RequestInit['body'];
  if (o.json !== undefined) { headers['Content-Type'] ??= 'application/json; charset=UTF-8'; body = JSON.stringify(o.json); }
  else if (o.form) { headers['Content-Type'] ??= 'application/x-www-form-urlencoded'; body = new URLSearchParams(o.form).toString(); }
  else if (o.multipart) body = o.multipart; // fetch writes the boundary
  else if (o.bytes) body = o.bytes as unknown as RequestInit['body'];

  let res: Response;
  let text: string;
  try {
    res = await (testHttp.fetch ?? fetch)(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutSeconds * 1000) });
    text = await res.text();
  } catch (e) {
    throw transient(e instanceof Error && e.name === 'TimeoutError' ? `${who} did not answer within ${timeoutSeconds} seconds` : `${who} could not be reached`);
  }
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON: the status decides */ }
  const kind = o.kindOf?.(res.status, parsed) ?? null;
  if (!kind && (res.ok || o.accept?.includes(res.status))) return { status: res.status, headers: res.headers, body: parsed };

  const said = o.messageOf?.(parsed);
  const message = redact(said ? `${who}: ${said}` : `${who} answered HTTP ${res.status}`, o.secrets);
  const k = kind ?? byStatus(res.status);
  if (k === 'server' || k === 'timeout') throw transient(message);
  throw new ConnectorError(k, message, k === 'rate_limited' ? waitSeconds(res.headers) : undefined);
}
