import { createHash, createPublicKey, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import { kindOf, type AttributeName } from './attributes.ts';
import { newNonce, signReceipt } from './receipt.ts';
import { validate, type DisclosureRequest, type Receipt } from './validate.ts';
import type { ProfileStore } from './profiles.ts';

export type Decision = 'approve' | 'decline';
export type DisclosureFailure = 'invalid_request' | 'expired_request' | 'unknown_recipient' | 'wrong_subject' | 'bad_consent' | 'not_verified';
export interface Disclosure { receipt: Receipt; fields?: Record<string, string>; salt?: string }
export interface Issuer {
  networkId: string;
  signerKeyId: number;
  signer: KeyObject;
  recipients: Record<string, { gateContract: string }>;
  receiptTtlSeconds: number;
}

const SEP53_PREFIX = 'Stellar Signed Message:\n';
const sha256 = (...parts: (string | Buffer)[]) => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest();

export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export const requestDigest = (r: DisclosureRequest) => sha256('gisk.request.v1', canonical(r)).toString('hex');
export const consentMessage = (r: DisclosureRequest, decision: Decision) => `gisk.consent.v1:${decision}:${requestDigest(r)}`;
export const disclosureDigest = (requestDigestHex: string, fields: Record<string, string>, salt: string) =>
  sha256('gisk.disclosure.v1', canonical({ fields, request: requestDigestHex, salt })).toString('hex');

export function signConsent(r: DisclosureRequest, holderKey: KeyObject, decision: Decision = 'approve'): string {
  return sign(null, sha256(SEP53_PREFIX, consentMessage(r, decision)), holderKey).toString('base64');
}

export function verifyConsent(r: DisclosureRequest, signatureB64: string, decision: Decision = 'approve'): boolean {
  try {
    const sig = Buffer.from(signatureB64, 'base64');
    if (sig.length !== 64) return false;
    const x = Buffer.from(StrKey.decodeEd25519PublicKey(r.holder)).toString('base64url');
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
    return verify(null, sha256(SEP53_PREFIX, consentMessage(r, decision)), key, sig);
  } catch {
    return false;
  }
}

// ponytail: the age is computed on the UTC calendar date, not the holder's local date.
export function ageAtLeast(dob: string, years: number, nowMs: number): boolean | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return null;
  const now = new Date(nowMs);
  const [y, mo, d] = [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()];
  const [by, bm, bd] = [Number(m[1]) + years, Number(m[2]), Number(m[3])];
  return y > by || (y === by && (mo > bm || (mo === bm && d >= bd)));
}

export function askKind(r: DisclosureRequest) {
  if ('predicate' in r.ask) return 'person';
  const kinds = new Set(r.ask.fields.map(kindOf));
  return kinds.size === 1 ? [...kinds][0]! : null;
}

function result(store: ProfileStore, profileId: string, r: DisclosureRequest, nowMs: number): Pick<Disclosure, 'fields' | 'salt'> & { result: Receipt['result'] } | null {
  if ('predicate' in r.ask) {
    const dob = store.reveal(profileId, 'date_of_birth', nowMs);
    const passed = dob === null ? null : ageAtLeast(dob, r.ask.predicate.years, nowMs);
    return passed === null ? null : { result: { predicate: passed } };
  }
  const values = r.ask.fields.map((name: AttributeName) => [name, store.reveal(profileId, name, nowMs)] as const);
  if (values.some(([, v]) => v === null)) return null;
  const fields = Object.fromEntries(values) as Record<string, string>;
  const salt = randomBytes(32).toString('hex');
  return { fields, salt, result: { disclosureDigest: disclosureDigest(requestDigest(r), fields, salt) } };
}

export function disclose(
  store: ProfileStore,
  profileId: string,
  r: DisclosureRequest,
  consent: string,
  issuer: Issuer,
  nowMs: number,
): { ok: true; disclosure: Disclosure } | { ok: false; reason: DisclosureFailure } {
  const fail = (reason: DisclosureFailure) => ({ ok: false as const, reason });
  if (!validate('gisk.disclosure-request.v1', r).ok || !askKind(r)) return fail('invalid_request');
  const expiresAt = Math.floor(Date.parse(r.expiresAt) / 1000);
  const now = Math.floor(nowMs / 1000);
  if (now >= expiresAt) return fail('expired_request');
  const recipient = Object.hasOwn(issuer.recipients, r.recipientId) ? issuer.recipients[r.recipientId] : undefined;
  if (!recipient) return fail('unknown_recipient');
  if (store.profiles[profileId]?.holder !== r.holder) return fail('wrong_subject');
  if (!verifyConsent(r, consent)) return fail('bad_consent');
  if (store.profiles[profileId]!.kind !== askKind(r)) return fail('not_verified');
  const out = result(store, profileId, r, nowMs);
  if (!out) return fail('not_verified');

  const receipt = signReceipt(
    {
      version: 1,
      networkId: issuer.networkId,
      gateContract: recipient.gateContract,
      recipientId: r.recipientId,
      policyId: r.policyId,
      policyVersion: r.policyVersion,
      result: out.result,
      holder: r.holder,
      actionDigest: requestDigest(r),
      nonce: newNonce(),
      observedAt: now,
      expiresAt: Math.min(expiresAt, now + issuer.receiptTtlSeconds),
      signerKeyId: issuer.signerKeyId,
    },
    issuer.signer,
  );
  const disclosure: Disclosure = out.fields ? { receipt, fields: out.fields, salt: out.salt! } : { receipt };
  return { ok: true, disclosure };
}
