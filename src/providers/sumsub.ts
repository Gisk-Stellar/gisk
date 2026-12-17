import { createHmac } from 'node:crypto';
import { AccessError, fetchOnce, parseJson, safeEqualHex, type FetchOpts } from './errors.ts';
import type { SumsubConfig } from './config.ts';

const WEBHOOK_ALGS = new Map([['HMAC_SHA256_HEX', 'sha256'], ['HMAC_SHA512_HEX', 'sha512']]);

export function sumsubHeaders(o: { appToken: string; secret: string; method: string; pathWithQuery: string; body?: string; ts?: number }) {
  const ts = String(o.ts ?? Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', o.secret).update(ts + o.method.toUpperCase() + o.pathWithQuery + (o.body ?? '')).digest('hex');
  return { 'X-App-Token': o.appToken, 'X-App-Access-Ts': ts, 'X-App-Access-Sig': sig };
}

function correlationIdOf(text: string): string | null {
  try {
    const id = JSON.parse(text)?.correlationId;
    return typeof id === 'string' && /^[A-Za-z0-9-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function kindOf(status: number) {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not_found';
  return 'http';
}

export async function getSumsubApplicant(c: SumsubConfig, applicantId: string, o: FetchOpts = {}): Promise<unknown> {
  if (!/^[a-z0-9]{1,64}$/.test(applicantId)) throw new Error('invalid applicant id');
  const path = `/resources/applicants/${applicantId}/one`;
  const ts = Math.floor((o.now ?? Date.now)() / 1000);
  const headers = { ...sumsubHeaders({ appToken: c.appToken, secret: c.secret, method: 'GET', pathWithQuery: path, ts }), Accept: 'application/json' };
  const res = await fetchOnce('sumsub', c.baseUrl + path, { method: 'GET', headers }, o);
  const text = res.body.toString('utf8');
  if (res.status < 200 || res.status > 299) throw new AccessError('sumsub', kindOf(res.status), res.status, correlationIdOf(text));
  return parseJson('sumsub', text, res.status);
}

export function sumsubWebhookValid(raw: Buffer, digest: string, alg: string, secret: string): boolean {
  const hash = WEBHOOK_ALGS.get(alg);
  if (!hash) return false;
  return safeEqualHex(createHmac(hash, secret).update(raw).digest('hex'), digest);
}
