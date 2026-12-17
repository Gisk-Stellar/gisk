import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequest, verifyDisclosure } from '../src/sdk.ts';
import { disclose, signConsent, type Disclosure } from '../src/consent.ts';
import { signReceipt } from '../src/receipt.ts';
import { hex, OTHER_HOLDER } from './helpers.ts';
import { NOW, TESTNET, world } from './world.ts';

function setup(ask: { fields: ('given_name' | 'date_of_birth')[] } | { predicate: { kind: 'age_at_least'; years: number } } = { fields: ['given_name'] }) {
  const w = world();
  const request = createRequest({ recipientId: 'acme-exchange', policyId: 'kyc-basic', policyVersion: 1, holder: w.holder.address, ask, ttlSeconds: 300 }, NOW);
  const out = disclose(w.store, w.profile.id, request, signConsent(request, w.holder.key), w.issuer, NOW);
  if (!out.ok) throw new Error(out.reason);
  const opts = { request, keys: w.keys, networkId: TESTNET, nowMs: NOW + 1000 };
  return { w, request, d: out.disclosure, opts };
}

test('createRequest makes a fresh valid request', () => {
  const { request } = setup();
  assert.match(request.challenge, /^[0-9a-f]{64}$/);
  assert.equal(request.expiresAt, '2026-12-08T00:05:00.000Z');
  assert.notEqual(setup().request.challenge, request.challenge);
  assert.throws(() => createRequest({ recipientId: 'Bad Id', policyId: 'p', policyVersion: 1, holder: OTHER_HOLDER, ask: { fields: ['given_name'] }, ttlSeconds: 60 }, NOW));
});

test('a field disclosure verifies end to end', () => {
  const { d, opts } = setup();
  assert.deepEqual(verifyDisclosure(d, opts), { ok: true, fields: { given_name: 'Zoë' } });
});

test('a predicate disclosure verifies end to end', () => {
  const { d, opts } = setup({ predicate: { kind: 'age_at_least', years: 21 } });
  assert.deepEqual(verifyDisclosure(d, opts), { ok: true, predicate: true });
});

test('the SDK rejects altered, misbound, expired and replayed disclosures', () => {
  const { w, d, opts, request } = setup();
  const resign = (over: Partial<Disclosure['receipt']>) => ({ ...d, receipt: signReceipt({ ...d.receipt, ...over }, w.issuer.signer) });
  const cases: [string, unknown, object?][] = [
    ['altered', { ...d, fields: { given_name: 'Eve' } }],
    ['bad_signature', { ...d, receipt: { ...d.receipt, holder: OTHER_HOLDER } }],
    ['wrong_holder', resign({ holder: OTHER_HOLDER })],
    ['wrong_recipient', resign({ recipientId: 'beta-lender' })],
    ['wrong_policy', resign({ policyVersion: 2 })],
    ['wrong_request', d, { request: { ...request, challenge: hex('99') } }],
    ['wrong_fields', { ...d, fields: { given_name: 'Zoë', family_name: 'Testperson' } }],
    ['wrong_result', resign({ result: { predicate: true } })],
    ['expired', d, { nowMs: d.receipt.expiresAt * 1000 }],
    ['wrong_network', d, { networkId: hex('00') }],
    ['unknown_key', d, { keys: new Map() }],
  ];
  for (const [reason, pkg, over] of cases) assert.deepEqual(verifyDisclosure(pkg, { ...opts, ...over }), { ok: false, reason }, reason);
  const seen = new Set<string>();
  assert.equal(verifyDisclosure(d, { ...opts, seen }).ok, true);
  assert.deepEqual(verifyDisclosure(d, { ...opts, seen }), { ok: false, reason: 'replayed' });
});

test('malformed packages get a typed reason, never a throw', () => {
  const { d, opts } = setup();
  for (const pkg of [null, undefined, 'x', {}, { receipt: 'x' }, { receipt: null }, { ...d, fields: 'x' }, { ...d, fields: { given_name: 7 } }, { ...d, salt: 'zz' }]) {
    const r = verifyDisclosure(pkg, opts);
    assert.equal(r.ok, false, JSON.stringify(pkg));
  }
});
