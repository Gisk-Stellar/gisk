import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ProfileStore } from '../src/profiles.ts';
import { MAPS, mapResponse } from '../src/providers/map.ts';
import { validate } from '../src/validate.ts';
import { attested, HOLDER } from './helpers.ts';

const meta = { environment: 'sandbox' as const, observedAt: '2026-12-07T12:00:00Z' };
const NOW = Date.parse('2026-12-08T00:00:00Z');
const fixture = (p: string, edit: (r: any) => void = () => {}) => { const r = JSON.parse(readFileSync(new URL(`./fixtures/${p}.json`, import.meta.url), 'utf8')); edit(r); return r; };
const green = (edit?: (r: any) => void) => attested(mapResponse(MAPS.sumsub, fixture('sumsub/green', edit), meta));
const newStore = (environments: ('sandbox' | 'production')[] = ['sandbox']) => new ProfileStore({ key: randomBytes(32), environments, ttlDays: 365 });

test('attested approved evidence ingests as verified, encrypted attributes', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  const r = s.ingest(p.id, green());
  assert.ok(r.ok);
  const dob = s.attributes(p.id, NOW).find((a) => a.name === 'date_of_birth')!;
  assert.equal(dob.status, 'verified');
  assert.equal(dob.version, 1);
  assert.deepEqual(dob.provenance, { evidenceId: r.evidenceId, provider: 'sumsub', scope: 'basic-kyc-level', observedAt: meta.observedAt });
  assert.equal(dob.verifiedAt, '2026-12-01T09:10:00.000Z');
  assert.equal(dob.expiresAt, '2027-12-01T09:10:00.000Z');
  assert.match(dob.valueRef, /^vault:/);
  for (const a of s.attributes(p.id, NOW)) assert.deepEqual(validate('gisk.profile-attribute.v1', a), { ok: true });
  assert.equal(s.reveal(p.id, 'date_of_birth', NOW), '1984-07-12');
});

test('re-ingesting newer evidence bumps the version and replaces the value', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  s.ingest(p.id, green());
  s.ingest(p.id, green((r) => (r.info.firstName = 'Zoey')));
  const given = s.attributes(p.id, NOW).find((a) => a.name === 'given_name')!;
  assert.equal(given.version, 2);
  assert.equal(s.reveal(p.id, 'given_name', NOW), 'Zoey');
});

test('a verified attribute past expiresAt reads as expired and is not revealed', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  s.ingest(p.id, green());
  const later = Date.parse('2027-12-01T09:10:00Z');
  assert.equal(s.attributes(p.id, later).find((a) => a.name === 'date_of_birth')!.status, 'expired');
  assert.equal(s.reveal(p.id, 'date_of_birth', later), null);
});

test('api-mode evidence ingests as pending, never verified', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  assert.ok(s.ingest(p.id, mapResponse(MAPS.sumsub, fixture('sumsub/green'), meta)).ok);
  assert.ok(s.attributes(p.id, NOW).every((a) => a.status === 'pending' && a.verifiedAt === null));
  assert.equal(s.reveal(p.id, 'given_name', NOW), null);
});

test('company evidence into a person profile is rejected; company profiles are separate', () => {
  const s = newStore();
  const person = s.create(HOLDER, 'person');
  const company = attested(mapResponse(MAPS.sumsub, fixture('sumsub/company'), meta));
  assert.deepEqual(s.ingest(person.id, company), { ok: false, reason: 'wrong_kind' });
  const co = s.create(HOLDER, 'company');
  assert.ok(s.ingest(co.id, company).ok);
  assert.equal(s.attributes(person.id, NOW).length, 0);
  assert.equal(s.profileFor(HOLDER, 'company')!.id, co.id);
  assert.throws(() => s.create(HOLDER, 'company'), { message: 'profile exists' });
});

test('schema-invalid evidence is rejected with no partial write', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  const bad = { ...green(), attributes: [...green().attributes, { name: 'shoe_size', value: '9', verified: false }] };
  assert.deepEqual(s.ingest(p.id, bad as any), { ok: false, reason: 'invalid_evidence' });
  assert.equal(s.attributes(p.id, NOW).length, 0);
  assert.equal(s.profileFor(HOLDER, 'person')!.subjects.sumsub, undefined);
});

test('a submitted value is submitted, never verified and never revealed', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  const a = s.submit(p.id, 'nationality', 'FRA');
  assert.equal(a.status, 'submitted');
  assert.equal(a.provenance, null);
  assert.equal(s.reveal(p.id, 'nationality', NOW), null);
  assert.throws(() => s.submit(p.id, 'company_name', 'X Ltd'), { message: 'wrong_kind' });
});

test('evidence for a different provider subject is rejected once a subject is bound', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  assert.ok(s.ingest(p.id, green()).ok);
  assert.deepEqual(s.ingest(p.id, green((r) => (r.id = '6571a0c2e4b0a1b2c3d4ffff'))), { ok: false, reason: 'wrong_subject' });
  assert.equal(s.reveal(p.id, 'given_name', NOW), 'Zoë');
});

test('sandbox evidence is rejected by a production store', () => {
  const s = newStore(['production']);
  const p = s.create(HOLDER, 'person');
  assert.deepEqual(s.ingest(p.id, green()), { ok: false, reason: 'environment' });
});

test('store state holds ciphertext only and tampering or swapping fails', () => {
  const s = newStore();
  const p = s.create(HOLDER, 'person');
  s.ingest(p.id, green());
  const state = JSON.stringify(s);
  for (const raw of ['Zoë', 'Testperson', '1984-07-12', 'PASSPORT']) assert.ok(!state.includes(raw), raw);
  const refs = Object.fromEntries(s.attributes(p.id, NOW).map((a) => [a.name, a.valueRef]));
  const vault = s.vault;
  [vault[refs.given_name!], vault[refs.family_name!]] = [vault[refs.family_name!]!, vault[refs.given_name!]!];
  assert.throws(() => s.reveal(p.id, 'given_name', NOW));
  const blob = Buffer.from(vault[refs.date_of_birth!]!, 'base64');
  blob[blob.length - 1]! ^= 1;
  vault[refs.date_of_birth!] = blob.toString('base64');
  assert.throws(() => s.reveal(p.id, 'date_of_birth', NOW));
});

test('the holder must be a Stellar account id and the key 32 bytes', () => {
  assert.throws(() => newStore().create('not-a-holder', 'person'));
  assert.throws(() => new ProfileStore({ key: randomBytes(16), environments: ['sandbox'], ttlDays: 1 }));
});
