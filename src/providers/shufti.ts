import { createHash } from 'node:crypto';
import { AccessError, fetchOnce, parseJson, safeEqualHex, type FetchOpts } from './errors.ts';
import type { ShuftiConfig } from './config.ts';

const sha256hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

export function shuftiSignatureValid(raw: Buffer, signature: string, secret: string): boolean {
  return safeEqualHex(sha256hex(Buffer.concat([raw, Buffer.from(sha256hex(secret))])), signature);
}

function isUnknownReference(body: unknown): boolean {
  const b = body as { event?: unknown; error?: { key?: unknown } } | null;
  return b?.event === 'request.invalid' && b.error?.key === 'reference';
}

export async function shuftiPost(c: ShuftiConfig, reference: string, o: FetchOpts = {}): Promise<{ status: number; raw: Buffer; signature: string }> {
  if (reference.length < 6 || reference.length > 250) throw new Error('invalid reference');
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.secret}`).toString('base64')}`,
  };
  const res = await fetchOnce('shufti', `${c.baseUrl}/status`, { method: 'POST', headers, body: JSON.stringify({ reference }) }, o);
  return { status: res.status, raw: res.body, signature: res.headers.get('Signature') ?? '' };
}

export async function getShuftiStatus(c: ShuftiConfig, reference: string, o: FetchOpts = {}): Promise<{ found: true; body: unknown } | { found: false }> {
  const { status, raw, signature } = await shuftiPost(c, reference, o);
  if (status === 401 || status === 403) throw new AccessError('shufti', 'unauthorized', status);
  if (!shuftiSignatureValid(raw, signature, c.secret)) throw new AccessError('shufti', 'unauthenticated_response', status);
  const body = parseJson('shufti', raw.toString('utf8'), status);
  if (isUnknownReference(body)) return { found: false };
  if (status < 200 || status > 299) throw new AccessError('shufti', 'http', status);
  return { found: true, body };
}
