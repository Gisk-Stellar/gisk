import { test } from 'node:test';
import assert from 'node:assert/strict';
import { disclose, signConsent, verifyConsent, requestDigest, disclosureDigest, ageAtLeast, consentMessage } from '../src/consent.ts';
import { verifyReceipt } from '../src/receipt.ts';
import type { DisclosureRequest } from '../src/validate.ts';
import { hex } from './helpers.ts';
import { NOW, TESTNET, holderKey, world } from './world.ts';

const request = (holder: string, over: Partial<DisclosureRequest> = {}): DisclosureRequest => ({
  recipientId: 'acme-exchange',
  policyId: 'kyc-basic',
  policyVersion: 1,
  challenge: hex('11'),
  holder,
  ask: { fields: ['given_name'] },
  expiresAt: '2026-12-08T00:10:00Z',
  ...over,
});

test('an exact-field disclosure carries only the asked fields and its digest is in the receipt', () => {
  const w = world();
  const r = request(w.holder.address, { ask: { fields: ['given_name', 'nationality'] } });
  const out = disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW);
  assert.ok(out.ok);
  const d = out.disclosure;
  assert.deepEqual(d.fields, { given_name: 'Zoë', nationality: 'GBR' });
  assert.match(d.salt!, /^[0-9a-f]{64}$/);
  assert.deepEqual(d.receipt.result, { disclosureDigest: disclosureDigest(requestDigest(r), d.fields!, d.salt!) });
  assert.equal(d.receipt.actionDigest, requestDigest(r));
  assert.equal(d.receipt.holder, w.holder.address);
  assert.equal(d.receipt.gateContract, w.issuer.recipients['acme-exchange']!.gateContract);
  assert.equal(d.receipt.expiresAt, NOW / 1000 + 600);
  assert.deepEqual(verifyReceipt(d.receipt, w.keys, { networkId: TESTNET, now: NOW / 1000 }), { ok: true });
});

test('an age predicate proof carries a boolean and no date of birth', () => {
  const w = world();
  const r = request(w.holder.address, { ask: { predicate: { kind: 'age_at_least', years: 18 } } });
  const out = disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW);
  assert.ok(out.ok);
  assert.deepEqual(out.disclosure.receipt.result, { predicate: true });
  assert.equal(out.disclosure.fields, undefined);
  assert.ok(!JSON.stringify(out).includes('1984'));
});

test('the same fact shared under two challenges gives two unlinked disclosures', () => {
  const w = world();
  const a = request(w.holder.address, { challenge: hex('aa') });
  const b = request(w.holder.address, { challenge: hex('bb'), recipientId: 'beta-lender' });
  const da = disclose(w.store, w.profile.id, a, signConsent(a, w.holder.key), w.issuer, NOW);
  const db = disclose(w.store, w.profile.id, b, signConsent(b, w.holder.key), w.issuer, NOW);
  assert.ok(da.ok && db.ok);
  assert.deepEqual(da.disclosure.fields, { given_name: 'Zoë' });
  assert.deepEqual(db.disclosure.fields, { given_name: 'Zoë' });
  assert.notDeepEqual(da.disclosure.receipt.result, db.disclosure.receipt.result);
  assert.notEqual(da.disclosure.receipt.nonce, db.disclosure.receipt.nonce);
  assert.notEqual(da.disclosure.receipt.gateContract, db.disclosure.receipt.gateContract);
  for (const d of [da.disclosure, db.disclosure]) for (const other of ['Testperson', '1984-07-12', 'GBR', 'PASSPORT']) assert.ok(!JSON.stringify(d).includes(other), other);
});

test('age boundaries: birthday today passes, the day before fails, 29 February passes on 1 March', () => {
  const at = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
  assert.equal(ageAtLeast('2008-12-08', 18, at('2026-12-08')), true);
  assert.equal(ageAtLeast('2008-12-08', 18, at('2026-12-07')), false);
  assert.equal(ageAtLeast('2008-02-29', 18, at('2026-02-28')), false);
  assert.equal(ageAtLeast('2008-02-29', 18, at('2026-03-01')), true);
  assert.equal(ageAtLeast('not-a-date', 18, at('2026-03-01')), null);
});

test('an under-age holder gets predicate false', () => {
  const w = world((f) => (f.info.dob = '2010-01-01'));
  const r = request(w.holder.address, { ask: { predicate: { kind: 'age_at_least', years: 18 } } });
  const out = disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW);
  assert.ok(out.ok);
  assert.deepEqual(out.disclosure.receipt.result, { predicate: false });
});

test('consent for one request cannot authorize a request with an extra field', () => {
  const w = world();
  const approved = request(w.holder.address);
  const widened = request(w.holder.address, { ask: { fields: ['given_name', 'date_of_birth'] } });
  assert.deepEqual(disclose(w.store, w.profile.id, widened, signConsent(approved, w.holder.key), w.issuer, NOW), { ok: false, reason: 'bad_consent' });
  assert.deepEqual(disclose(w.store, w.profile.id, approved, signConsent(approved, w.holder.key, 'decline'), w.issuer, NOW), { ok: false, reason: 'bad_consent' });
});

test('wrong subject: another holder request or another signer is rejected', () => {
  const w = world();
  const other = holderKey();
  const forOther = request(other.address);
  assert.deepEqual(disclose(w.store, w.profile.id, forOther, signConsent(forOther, other.key), w.issuer, NOW), { ok: false, reason: 'wrong_subject' });
  const r = request(w.holder.address);
  assert.deepEqual(disclose(w.store, w.profile.id, r, signConsent(r, other.key), w.issuer, NOW), { ok: false, reason: 'bad_consent' });
  assert.deepEqual(disclose(w.store, w.profile.id, r, 'bm90IGEgc2lnbmF0dXJl', w.issuer, NOW), { ok: false, reason: 'bad_consent' });
});

test('submitted, pending, expired and absent fields are not disclosed', () => {
  const w = world();
  w.store.submit(w.profile.id, 'full_name', 'Zoë Q Testperson');
  for (const field of ['full_name', 'residence_country', 'company_name'] as const) {
    const r = request(w.holder.address, { ask: { fields: [field] } });
    assert.deepEqual(disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW), { ok: false, reason: 'not_verified' }, field);
  }
  const r = request(w.holder.address, { expiresAt: '2028-01-01T00:00:00Z' });
  assert.deepEqual(disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, Date.parse('2027-12-02T00:00:00Z')), { ok: false, reason: 'not_verified' });
});

test('a new profile with no attributes cannot disclose anything', () => {
  const w = world();
  const fresh = holderKey();
  const p = w.store.create(fresh.address, 'person');
  const r = request(fresh.address, { ask: { predicate: { kind: 'age_at_least', years: 18 } } });
  assert.deepEqual(disclose(w.store, p.id, r, signConsent(r, fresh.key), w.issuer, NOW), { ok: false, reason: 'not_verified' });
});

test('expired request, unknown recipient and invalid request are rejected', () => {
  const w = world();
  const expired = request(w.holder.address, { expiresAt: '2026-12-08T00:00:00Z' });
  assert.deepEqual(disclose(w.store, w.profile.id, expired, signConsent(expired, w.holder.key), w.issuer, NOW), { ok: false, reason: 'expired_request' });
  const stranger = request(w.holder.address, { recipientId: 'stranger' });
  assert.deepEqual(disclose(w.store, w.profile.id, stranger, signConsent(stranger, w.holder.key), w.issuer, NOW), { ok: false, reason: 'unknown_recipient' });
  const mixed = request(w.holder.address, { ask: { fields: ['given_name', 'company_name'] } });
  assert.deepEqual(disclose(w.store, w.profile.id, mixed, signConsent(mixed, w.holder.key), w.issuer, NOW), { ok: false, reason: 'invalid_request' });
  assert.deepEqual(disclose(w.store, w.profile.id, { ...expired, holder: 'nope' }, '', w.issuer, NOW), { ok: false, reason: 'invalid_request' });
});

test('the receipt never carries a raw identity value', () => {
  const w = world();
  const r = request(w.holder.address, { ask: { fields: ['given_name', 'family_name', 'date_of_birth'] } });
  const out = disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW);
  assert.ok(out.ok);
  const receipt = JSON.stringify(out.disclosure.receipt);
  for (const v of ['Zoë', 'Testperson', '1984-07-12']) assert.ok(!receipt.includes(v), v);
});

test('the disclosure digest is salted', () => {
  const w = world();
  const r = request(w.holder.address);
  const one = disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW);
  const two = disclose(w.store, w.profile.id, r, signConsent(r, w.holder.key), w.issuer, NOW);
  assert.ok(one.ok && two.ok);
  assert.notDeepEqual(one.disclosure.receipt.result, two.disclosure.receipt.result);
  assert.notEqual(disclosureDigest(requestDigest(r), { given_name: 'Zoë' }, hex('00')), disclosureDigest(requestDigest(r), { given_name: 'Zoë' }, hex('01')));
});

test('consent signatures follow SEP-53 over the consent message', () => {
  const h = holderKey();
  const r = request(h.address);
  const sig = signConsent(r, h.key);
  assert.equal(Buffer.from(sig, 'base64').length, 64);
  assert.equal(verifyConsent(r, sig), true);
  assert.equal(verifyConsent(r, sig, 'decline'), false);
  assert.equal(verifyConsent({ ...r, challenge: hex('12') }, sig), false);
  assert.match(consentMessage(r, 'approve'), /^gisk\.consent\.v1:approve:[0-9a-f]{64}$/);
});
