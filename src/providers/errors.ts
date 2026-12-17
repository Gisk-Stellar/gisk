import { timingSafeEqual } from 'node:crypto';

export type ProviderName = 'sumsub' | 'shufti';
export type AccessErrorKind = 'unauthorized' | 'not_found' | 'timeout' | 'http' | 'unauthenticated_response';
export interface FetchOpts { fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number }

export class AccessError extends Error {
  provider: ProviderName;
  kind: AccessErrorKind;
  status: number | null;
  correlationId: string | null;
  constructor(provider: ProviderName, kind: AccessErrorKind, status: number | null = null, correlationId: string | null = null) {
    super(`${provider} ${kind} ${status}`);
    this.provider = provider;
    this.kind = kind;
    this.status = status;
    this.correlationId = correlationId;
  }
}

export interface Fetched { status: number; headers: Headers; body: Buffer }

export async function fetchOnce(provider: ProviderName, url: string, init: RequestInit, o: FetchOpts): Promise<Fetched> {
  try {
    const res = await (o.fetchImpl ?? globalThis.fetch)(url, { ...init, signal: AbortSignal.timeout(o.timeoutMs ?? 10_000) });
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
  } catch (e) {
    throw new AccessError(provider, (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'http');
  }
}

export function parseJson(provider: ProviderName, text: string, status: number): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new AccessError(provider, 'http', status);
  }
}

export function safeEqualHex(expected: string, given: string): boolean {
  const a = Buffer.from(expected.toLowerCase());
  const b = Buffer.from(given.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}
