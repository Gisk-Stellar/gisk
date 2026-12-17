import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { receiptMessage, receiptScVal, signReceipt, verifyReceipt, newNonce, networkIdOf, keyFromSeed, publicKeyRaw, receiptCliJson } from '../src/receipt.ts';
import type { Receipt } from '../src/validate.ts';
import { xdr } from '@stellar/stellar-sdk';
import { goodReceipt, hex, OTHER_HOLDER } from './helpers.ts';

const TESTNET = networkIdOf('Test SDF Network ; September 2015');
const MAINNET = networkIdOf('Public Global Stellar Network ; September 2015');
const { privateKey } = generateKeyPairSync('ed25519');
const keys = new Map([[1, publicKeyRaw(privateKey)]]);
const unsigned = { ...goodReceipt(), networkId: TESTNET };
const signed = signReceipt(unsigned, privateKey);
const opts = { networkId: TESTNET, now: unsigned.observedAt + 1 };

test('network ids are the SHA-256 of the passphrase', () => {
  assert.equal(TESTNET, 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472');
  assert.equal(MAINNET, '7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979');
});

test('receipt_v1 vector reproduces', () => {
  const v = JSON.parse(readFileSync(new URL('../vectors/receipt_v1.json', import.meta.url), 'utf8'));
  const { signature, ...u } = v.receipt;
  assert.equal(receiptMessage(u).toString('hex'), v.messageHex);
  assert.equal(signReceipt(u, keyFromSeed(v.seedHex)).signature, v.signatureHex);
  assert.equal(signature, v.signatureHex);
  assert.equal(Buffer.from(publicKeyRaw(keyFromSeed(v.seedHex))).toString('hex'), v.publicKeyHex);
  assert.deepEqual(verifyReceipt(v.receipt, new Map([[u.signerKeyId, Buffer.from(v.publicKeyHex, 'hex')]]), { networkId: u.networkId, now: u.observedAt }), { ok: true });
});

test('receipt_v1 disclosure vector reproduces', () => {
  const v = JSON.parse(readFileSync(new URL('../vectors/receipt_v1_disclosure.json', import.meta.url), 'utf8'));
  const { signature, ...u } = v.receipt;
  assert.ok('disclosureDigest' in u.result);
  assert.equal(receiptMessage(u).toString('hex'), v.messageHex);
  assert.equal(signReceipt(u, keyFromSeed(v.seedHex)).signature, v.signatureHex);
  assert.equal(signature, v.signatureHex);
});

test('receipt map keys are sorted', () => {
  const decoded = xdr.ScVal.fromXDR(receiptScVal(unsigned).toXDR());
  assert.ok(decoded.type === 'scvMap' && decoded.map);
  const keyNames = decoded.map.map((e) => (e.key.type === 'scvSymbol' ? Buffer.from(e.key.sym.bytes).toString() : ''));
  assert.equal(keyNames.length, 13);
  assert.deepEqual(keyNames, [...keyNames].sort());
});

test('a valid signed receipt verifies', () => {
  assert.deepEqual(verifyReceipt(signed, keys, opts), { ok: true });
});

test('any tampered field fails verification', () => {
  const alternates: Record<keyof Receipt, unknown> = {
    version: 2,
    networkId: MAINNET,
    gateContract: 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526',
    recipientId: 'other-recipient',
    policyId: 'other-policy',
    policyVersion: 2,
    result: { predicate: false },
    holder: OTHER_HOLDER,
    actionDigest: hex('34'),
    nonce: hex('45'),
    observedAt: unsigned.observedAt - 1,
    expiresAt: unsigned.expiresAt + 1,
    signerKeyId: 2,
    signature: hex('00') + hex('00'),
  };
  for (const [k, alt] of Object.entries(alternates)) {
    assert.equal(verifyReceipt({ ...signed, [k]: alt } as Receipt, keys, opts).ok, false, k);
  }
  assert.deepEqual(verifyReceipt({ ...signed, result: { disclosureDigest: hex('aa') } }, keys, opts), { ok: false, reason: 'bad_signature' });
});

test('a testnet receipt fails against the mainnet network id', () => {
  assert.deepEqual(verifyReceipt(signed, keys, { ...opts, networkId: MAINNET }), { ok: false, reason: 'wrong_network' });
});

test('an unknown signer key id fails', () => {
  assert.deepEqual(verifyReceipt(signReceipt({ ...unsigned, signerKeyId: 9 }, privateKey), keys, opts), { ok: false, reason: 'unknown_key' });
});

test('an expired receipt fails', () => {
  assert.deepEqual(verifyReceipt(signed, keys, { ...opts, now: unsigned.expiresAt }), { ok: false, reason: 'expired' });
  assert.deepEqual(verifyReceipt(signed, keys, { ...opts, now: unsigned.expiresAt - 1 }), { ok: true });
});

test('a receipt that expires before it was observed is invalid', () => {
  const r = signReceipt({ ...unsigned, expiresAt: unsigned.observedAt }, privateKey);
  assert.deepEqual(verifyReceipt(r, keys, opts), { ok: false, reason: 'invalid' });
});

test('a receipt without a signature is invalid', () => {
  const { signature, ...u } = signed;
  assert.deepEqual(verifyReceipt(u as Receipt, keys, opts), { ok: false, reason: 'invalid' });
});

test('a signature from another key fails', () => {
  const other = generateKeyPairSync('ed25519').privateKey;
  assert.deepEqual(verifyReceipt(signReceipt(unsigned, other), keys, opts), { ok: false, reason: 'bad_signature' });
});

test('two receipts get distinct nonces', () => {
  assert.notEqual(newNonce(), newNonce());
  assert.match(newNonce(), /^[0-9a-f]{64}$/);
});

test('the message starts from the gisk.receipt.v1 domain', () => {
  const xdrBytes = receiptScVal(unsigned).toXDR();
  const digest = (domain: string) => createHash('sha256').update(Buffer.concat([Buffer.from(domain), xdrBytes])).digest('hex');
  assert.equal(receiptMessage(unsigned).toString('hex'), digest('gisk.receipt.v1'));
  assert.notEqual(receiptMessage(unsigned).toString('hex'), digest('gisk.receipt.v2'));
});

test('receiptCliJson uses the contract field names and value shapes', () => {
  const cli = receiptCliJson(signed);
  assert.deepEqual(Object.keys(cli), ['action_digest', 'expires_at', 'gate_contract', 'holder', 'network_id', 'nonce', 'observed_at', 'policy_id', 'policy_version', 'recipient_id', 'result', 'signer_key_id', 'version']);
  assert.deepEqual(cli.result, { Predicate: true });
  assert.equal(cli.expires_at, signed.expiresAt);
  assert.deepEqual(receiptCliJson({ ...signed, result: { disclosureDigest: hex('dd') } }).result, { Disclosure: hex('dd') });
});
