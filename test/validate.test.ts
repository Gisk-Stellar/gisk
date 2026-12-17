import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate } from '../src/validate.ts';
import { ATTRIBUTES } from '../src/attributes.ts';
import { goodEvidence, goodProfileAttribute, goodRequest, goodReceipt, hex } from './helpers.ts';

test('the good documents are valid', () => {
  assert.deepEqual(validate('gisk.source.v1', goodEvidence()), { ok: true });
  assert.deepEqual(validate('gisk.profile-attribute.v1', goodProfileAttribute()), { ok: true });
  assert.deepEqual(validate('gisk.disclosure-request.v1', goodRequest()), { ok: true });
  assert.deepEqual(validate('gisk.receipt.v1', { ...goodReceipt(), signature: hex('ee') + hex('ff') }), { ok: true });
});

test('evidence without environment is invalid', () => {
  const { environment, ...e } = goodEvidence();
  assert.equal(validate('gisk.source.v1', e).ok, false);
});

test('unapproved check cannot carry a verified attribute', () => {
  for (const answer of ['pending', 'rejected', 'unknown']) {
    assert.equal(validate('gisk.source.v1', { ...goodEvidence(), check: { ...goodEvidence().check, answer } }).ok, false, answer);
  }
  const unverified = { ...goodEvidence(), attributes: [{ name: 'given_name', value: 'Ada', verified: false }] };
  assert.equal(validate('gisk.source.v1', { ...unverified, check: { ...unverified.check, answer: 'pending' } }).ok, true);
});

test('attested capture requires checkId, checkVersion and claimDigest', () => {
  const attested = { mode: 'attested', checkId: 'sumsub-applicant-review', checkVersion: '1.0.0', claimDigest: hex('aa') };
  assert.equal(validate('gisk.source.v1', { ...goodEvidence(), capture: attested }).ok, true);
  for (const k of ['checkId', 'checkVersion', 'claimDigest']) {
    const { [k]: _, ...partial } = attested as Record<string, string>;
    assert.equal(validate('gisk.source.v1', { ...goodEvidence(), capture: partial }).ok, false, k);
  }
});

test('verified profile attribute requires provenance; submitted has none', () => {
  for (const k of ['provenance', 'verifiedAt', 'expiresAt']) {
    assert.equal(validate('gisk.profile-attribute.v1', { ...goodProfileAttribute(), [k]: null }).ok, false, k);
  }
  const submitted = { ...goodProfileAttribute(), status: 'submitted', verifiedAt: null, expiresAt: null };
  assert.equal(validate('gisk.profile-attribute.v1', submitted).ok, false);
  assert.equal(validate('gisk.profile-attribute.v1', { ...submitted, provenance: null }).ok, true);
});

test('a profile attribute must belong to its subject kind', () => {
  assert.equal(validate('gisk.profile-attribute.v1', { ...goodProfileAttribute(), subjectKind: 'company' }).ok, false);
  assert.equal(validate('gisk.profile-attribute.v1', { ...goodProfileAttribute(), subjectKind: 'company', name: 'company_name' }).ok, true);
});

test('receipt result accepts only a predicate or a disclosure digest', () => {
  assert.equal(validate('gisk.receipt.v1', { ...goodReceipt(), result: { given_name: 'Ada' } }).ok, false);
  assert.equal(validate('gisk.receipt.v1', { ...goodReceipt(), result: { predicate: true, disclosureDigest: hex('aa') } }).ok, false);
  assert.equal(validate('gisk.receipt.v1', { ...goodReceipt(), result: { disclosureDigest: 'Ada Lovelace' } }).ok, false);
  assert.equal(validate('gisk.receipt.v1', { ...goodReceipt(), result: { disclosureDigest: hex('aa') } }).ok, true);
});

test('disclosure request needs fields or an age predicate, not both', () => {
  const pred = goodRequest().ask;
  const fields = { fields: ['given_name', 'family_name'] };
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: fields }).ok, true);
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: { ...fields, ...pred } }).ok, false);
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: {} }).ok, false);
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: { fields: [] } }).ok, false);
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: { fields: ['given_name', 'given_name'] } }).ok, false);
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: { fields: ['shoe_size'] } }).ok, false);
  assert.equal(validate('gisk.disclosure-request.v1', { ...goodRequest(), ask: { predicate: { kind: 'age_at_least', years: 12 } } }).ok, false);
});

test('a 512-character unicode value is valid and 513 is not', () => {
  const value = (n: number) => 'é'.repeat(n);
  const withValue = (v: string) => ({ ...goodEvidence(), attributes: [{ name: 'full_name', value: v, verified: true }] });
  assert.equal(validate('gisk.source.v1', withValue(value(512))).ok, true);
  assert.equal(validate('gisk.source.v1', withValue(value(513))).ok, false);
  assert.equal(validate('gisk.source.v1', withValue('Zoë 李小龍 Ñandú')).ok, true);
});

test('validation errors never contain the offending value', () => {
  const r = validate('gisk.source.v1', { ...goodEvidence(), provider: 'secret-provider-x' });
  assert.ok(!r.ok && !r.errors.join(' ').includes('secret-provider-x'));
  const r2 = validate('gisk.source.v1', { ...goodEvidence(), attributes: [{ name: 'given_name', value: 'x'.repeat(600), verified: true }] });
  assert.ok(!r2.ok && !r2.errors.join(' ').includes('xxxx'));
});

test('schema attribute enums equal ATTRIBUTES', () => {
  const all = [...ATTRIBUTES.person, ...ATTRIBUTES.company].sort();
  const enumOf = (file: string, ptr: (s: any) => unknown) => [...(ptr(JSON.parse(readFileSync(new URL(`../schemas/${file}`, import.meta.url), 'utf8'))) as string[])].sort();
  assert.deepEqual(enumOf('source.v1.json', (s) => s.$defs.attributeName.enum), all);
  assert.deepEqual(enumOf('profile-attribute.v1.json', (s) => s.$defs.attributeName.enum), all);
  assert.deepEqual(enumOf('disclosure-request.v1.json', (s) => s.$defs.attributeName.enum), all);
});
