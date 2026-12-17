import { randomBytes } from 'node:crypto';
import { disclosureDigest, requestDigest } from './consent.ts';
import { verifyReceipt, type VerifyFailure } from './receipt.ts';
import { validate, type Ask, type DisclosureRequest, type Receipt } from './validate.ts';

export { signConsent, consentMessage, requestDigest, type Disclosure } from './consent.ts';

export type DisclosureCheckFailure =
  | VerifyFailure
  | 'malformed'
  | 'wrong_holder'
  | 'wrong_recipient'
  | 'wrong_policy'
  | 'wrong_request'
  | 'wrong_result'
  | 'wrong_fields'
  | 'altered'
  | 'replayed';

export interface VerifyOptions {
  request: DisclosureRequest;
  keys: ReadonlyMap<number, Uint8Array>;
  networkId: string;
  nowMs: number;
  seen?: Set<string>;
}

export function createRequest(
  o: { recipientId: string; policyId: string; policyVersion: number; holder: string; ask: Ask; ttlSeconds: number },
  nowMs = Date.now(),
): DisclosureRequest {
  const { ttlSeconds, ...rest } = o;
  const r: DisclosureRequest = { ...rest, challenge: randomBytes(32).toString('hex'), expiresAt: new Date(nowMs + ttlSeconds * 1000).toISOString() };
  const v = validate('gisk.disclosure-request.v1', r);
  if (!v.ok) throw new Error(`invalid request: ${v.errors.join('; ')}`);
  return r;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function bindingFailure(receipt: Receipt, request: DisclosureRequest): DisclosureCheckFailure | null {
  if (receipt.holder !== request.holder) return 'wrong_holder';
  if (receipt.recipientId !== request.recipientId) return 'wrong_recipient';
  if (receipt.policyId !== request.policyId || receipt.policyVersion !== request.policyVersion) return 'wrong_policy';
  if (receipt.actionDigest !== requestDigest(request)) return 'wrong_request';
  return null;
}

function fieldsFailure(pkg: Record<string, unknown>, receipt: Receipt, request: DisclosureRequest, asked: string[]): DisclosureCheckFailure | null {
  if (!('disclosureDigest' in receipt.result)) return 'wrong_result';
  const { fields, salt } = pkg;
  if (!isRecord(fields) || typeof salt !== 'string' || !/^[0-9a-f]{64}$/.test(salt)) return 'wrong_fields';
  const names = Object.keys(fields);
  if (names.length !== asked.length || !asked.every((n) => typeof fields[n] === 'string')) return 'wrong_fields';
  if (disclosureDigest(requestDigest(request), fields as Record<string, string>, salt) !== receipt.result.disclosureDigest) return 'altered';
  return null;
}

export function verifyDisclosure(
  pkg: unknown,
  o: VerifyOptions,
): { ok: true; fields: Record<string, string> } | { ok: true; predicate: boolean } | { ok: false; reason: DisclosureCheckFailure } {
  const fail = (reason: DisclosureCheckFailure) => ({ ok: false as const, reason });
  if (!isRecord(pkg) || !isRecord(pkg.receipt)) return fail('malformed');
  const receipt = pkg.receipt as unknown as Receipt;
  const checked = verifyReceipt(receipt, o.keys, { networkId: o.networkId, now: Math.floor(o.nowMs / 1000) });
  if (!checked.ok) return fail(checked.reason);
  const binding = bindingFailure(receipt, o.request);
  if (binding) return fail(binding);

  const ask = o.request.ask;
  if ('predicate' in ask && !('predicate' in receipt.result)) return fail('wrong_result');
  const fieldsBad = 'fields' in ask ? fieldsFailure(pkg, receipt, o.request, ask.fields) : null;
  if (fieldsBad) return fail(fieldsBad);

  if (o.seen?.has(receipt.nonce)) return fail('replayed');
  o.seen?.add(receipt.nonce);
  if ('predicate' in receipt.result) return { ok: true, predicate: receipt.result.predicate };
  return { ok: true, fields: pkg.fields as Record<string, string> };
}
