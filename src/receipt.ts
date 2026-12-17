import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { validate, type Receipt, type UnsignedReceipt } from './validate.ts';

const DOMAIN = Buffer.from('gisk.receipt.v1');
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

export type VerifyFailure = 'invalid' | 'unknown_key' | 'wrong_network' | 'expired' | 'bad_signature';

export const networkIdOf = (passphrase: string) => createHash('sha256').update(passphrase).digest('hex');
export const newNonce = () => randomBytes(32).toString('hex');

export function keyFromSeed(seedHex: string): KeyObject {
  return createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seedHex, 'hex')]), format: 'der', type: 'pkcs8' });
}

export function publicKeyRaw(key: KeyObject): Uint8Array {
  return Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x!, 'base64url');
}

const bytes = (h: string) => xdr.ScVal.scvBytes(Buffer.from(h, 'hex'));
const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: 'u64' });

function resultScVal(result: UnsignedReceipt['result']): xdr.ScVal {
  if ('predicate' in result) return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Predicate'), xdr.ScVal.scvBool(result.predicate)]);
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Disclosure'), bytes(result.disclosureDigest)]);
}

export function receiptScVal(r: UnsignedReceipt): xdr.ScVal {
  const fields: Record<string, xdr.ScVal> = {
    action_digest: bytes(r.actionDigest),
    expires_at: u64(r.expiresAt),
    gate_contract: Address.fromString(r.gateContract).toScVal(),
    holder: Address.fromString(r.holder).toScVal(),
    network_id: bytes(r.networkId),
    nonce: bytes(r.nonce),
    observed_at: u64(r.observedAt),
    policy_id: xdr.ScVal.scvString(r.policyId),
    policy_version: u32(r.policyVersion),
    recipient_id: xdr.ScVal.scvString(r.recipientId),
    result: resultScVal(r.result),
    signer_key_id: u32(r.signerKeyId),
    version: u32(r.version),
  };
  return xdr.ScVal.scvMap(
    Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })),
  );
}

export function receiptMessage(r: UnsignedReceipt): Buffer {
  return createHash('sha256').update(DOMAIN).update(receiptScVal(r).toXDR()).digest();
}

export function signReceipt(r: UnsignedReceipt, privateKey: KeyObject): Receipt {
  return { ...r, signature: sign(null, receiptMessage(r), privateKey).toString('hex') };
}

function wellFormed(r: Receipt): boolean {
  return validate('gisk.receipt.v1', r).ok && typeof r.signature === 'string' && r.expiresAt > r.observedAt;
}

function messageOrNull(r: UnsignedReceipt): Buffer | null {
  try {
    return receiptMessage(r);
  } catch {
    return null;
  }
}

export function verifyReceipt(
  r: Receipt,
  keys: ReadonlyMap<number, Uint8Array>,
  o: { networkId: string; now: number },
): { ok: true } | { ok: false; reason: VerifyFailure } {
  if (!wellFormed(r)) return { ok: false, reason: 'invalid' };
  const message = messageOrNull(r);
  if (!message) return { ok: false, reason: 'invalid' };
  const key = keys.get(r.signerKeyId);
  if (!key) return { ok: false, reason: 'unknown_key' };
  if (r.networkId !== o.networkId) return { ok: false, reason: 'wrong_network' };
  if (o.now >= r.expiresAt) return { ok: false, reason: 'expired' };
  const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(key).toString('base64url') }, format: 'jwk' });
  if (!verify(null, message, publicKey, Buffer.from(r.signature, 'hex'))) return { ok: false, reason: 'bad_signature' };
  return { ok: true };
}

export function receiptCliJson(r: UnsignedReceipt) {
  return {
    action_digest: r.actionDigest,
    expires_at: r.expiresAt,
    gate_contract: r.gateContract,
    holder: r.holder,
    network_id: r.networkId,
    nonce: r.nonce,
    observed_at: r.observedAt,
    policy_id: r.policyId,
    policy_version: r.policyVersion,
    recipient_id: r.recipientId,
    result: 'predicate' in r.result ? { Predicate: r.result.predicate } : { Disclosure: r.result.disclosureDigest },
    signer_key_id: r.signerKeyId,
    version: r.version,
  };
}
