import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { MAPS, mapResponse, MapError } from '../src/providers/map.ts';
import { ATTRIBUTES } from '../src/attributes.ts';
import { validate } from '../src/validate.ts';

const meta = { environment: 'sandbox' as const, observedAt: '2026-12-07T12:00:00Z' };
const load = (p: string) => JSON.parse(readFileSync(new URL(`./fixtures/${p}.json`, import.meta.url), 'utf8'));
const sumsub = (name: string, edit: (r: any) => void = () => {}) => { const r = load(`sumsub/${name}`); edit(r); return mapResponse(MAPS.sumsub, r, meta); };
const shufti = (name: string, edit: (r: any) => void = () => {}) => { const r = load(`shufti/${name}`); edit(r); return mapResponse(MAPS.shufti, r, meta); };
const attrs = (e: { attributes: { name: string; value: string; verified: boolean }[] }) => Object.fromEntries(e.attributes.map((a) => [a.name, a]));

test('sumsub green applicant maps to approved with verified person fields', () => {
  const e = sumsub('green');
  assert.equal(e.check.answer, 'approved');
  assert.equal(e.check.scope, 'basic-kyc-level');
  assert.equal(e.check.providerStatus, 'completed');
  assert.equal(e.check.reviewedAt, '2026-12-01T09:10:00.000Z');
  assert.equal(e.check.providerCreatedAt, '2026-12-01T09:00:00.000Z');
  assert.equal(e.subject.kind, 'person');
  assert.equal(e.environment, 'sandbox');
  assert.deepEqual(e.capture, { mode: 'api' });
  const a = attrs(e);
  assert.deepEqual(a.given_name, { name: 'given_name', value: 'Zoë', verified: true });
  assert.equal(a.date_of_birth!.value, '1984-07-12');
  assert.equal(a.document_type!.value, 'PASSPORT');
  assert.equal(a.document_country!.value, 'GBR');
  assert.equal(a.residence_country!.verified, false);
  assert.deepEqual(validate('gisk.source.v1', e), { ok: true });
});

test('GREEN while reviewStatus is onHold is pending', () => {
  const e = sumsub('onhold-green');
  assert.equal(e.check.answer, 'pending');
  assert.ok(e.attributes.every((a) => !a.verified));
});

test('RED with RETRY is rejected, retryAllowed true, rejectLabels kept, nothing verified', () => {
  const e = sumsub('red-retry');
  assert.equal(e.check.answer, 'rejected');
  assert.equal(e.check.retryAllowed, true);
  assert.deepEqual(e.check.rejectLabels, ['UNSATISFACTORY_PHOTOS', 'SCREENSHOTS']);
  assert.ok(e.attributes.length > 0 && e.attributes.every((a) => !a.verified));
  assert.equal(sumsub('red-retry', (r) => (r.review.reviewResult.reviewRejectType = 'FINAL')).check.retryAllowed, false);
});

test('no reviewResult is pending, not rejected', () => {
  const e = sumsub('pending');
  assert.equal(e.check.answer, 'pending');
  assert.equal(e.check.reviewedAt, null);
  assert.equal(e.check.retryAllowed, null);
  assert.ok(e.attributes.every((a) => !a.verified));
});

test('an answer outside the map is unknown', () => {
  assert.equal(sumsub('green', (r) => (r.review.reviewResult.reviewAnswer = 'YELLOW')).check.answer, 'unknown');
  assert.equal(sumsub('green', (r) => (r.review.reviewResult.reviewAnswer = 'constructor')).check.answer, 'unknown');
});

test('company applicant maps to company attributes only', () => {
  const e = sumsub('company');
  assert.equal(e.subject.kind, 'company');
  assert.deepEqual(e.attributes.map((a) => a.name).sort(), ['company_name', 'incorporation_country', 'registration_number']);
  assert.ok(e.attributes.every((a) => a.verified));
  assert.ok(!JSON.stringify(e).includes('Grace'));
});

test('an unrecognized applicant type is a MapError, not a guess', () => {
  assert.throws(() => sumsub('green', (r) => (r.type = 'trust')), (err: unknown) => err instanceof MapError && err.path === 'type');
});

test('missing dob means no date_of_birth attribute', () => {
  const e = sumsub('green', (r) => delete r.info.dob);
  assert.equal(attrs(e).date_of_birth, undefined);
  assert.equal(sumsub('green', (r) => (r.info.dob = '')).attributes.some((a) => a.name === 'date_of_birth'), false);
});

test('empty applicant has zero attributes and is valid', () => {
  const e = sumsub('empty');
  assert.equal(e.attributes.length, 0);
  assert.equal(e.check.answer, 'pending');
  assert.equal(e.check.providerStatus, 'init');
  assert.deepEqual(validate('gisk.source.v1', e), { ok: true });
});

test('unknown shufti event is unknown', () => {
  const e = shufti('unknown-event');
  assert.equal(e.check.answer, 'unknown');
  assert.equal(e.check.scope, null);
  assert.equal(e.attributes.length, 0);
});

test('shufti accepted maps verified fields only where the per-field result is 1', () => {
  const e = shufti('accepted');
  assert.equal(e.check.answer, 'approved');
  assert.equal(e.check.scope, 'document+face');
  const a = attrs(e);
  assert.deepEqual(a.given_name, { name: 'given_name', value: 'Zoë', verified: true });
  assert.equal(a.document_type!.value, 'passport');
  const partial = attrs(shufti('accepted', (r) => { r.verification_result.document.dob = null; r.verification_result.document.name = 0; }));
  assert.equal(partial.date_of_birth!.verified, false);
  assert.equal(partial.given_name!.verified, false);
});

test('shufti declined is rejected with its codes and nothing verified', () => {
  const e = shufti('declined');
  assert.equal(e.check.answer, 'rejected');
  assert.deepEqual(e.check.rejectLabels, ['SPDR07', 'SPDR23']);
  assert.ok(e.attributes.every((a) => !a.verified));
});

test('shufti request.pending is pending', () => {
  assert.equal(shufti('unknown-event', (r) => (r.event = 'request.pending')).check.answer, 'pending');
});

test('a type change at a mapped path throws MapError with the path', () => {
  const cases: [string, (r: any) => void][] = [
    ['info.firstName', (r) => (r.info.firstName = 42)],
    ['review.reviewStatus', (r) => (r.review.reviewStatus = {})],
    ['review.reviewResult.rejectLabels', (r) => (r.review.reviewResult.rejectLabels = 'X')],
    ['info.idDocs[0].idDocType', (r) => (r.info.idDocs = { idDocType: 'PASSPORT' })],
    ['review.reviewDate', (r) => (r.review.reviewDate = 'yesterday')],
  ];
  for (const [path, edit] of cases) {
    assert.throws(() => sumsub('green', edit), (err: unknown) => err instanceof MapError && err.path === path, path);
  }
});

test('a missing subject id is a MapError', () => {
  assert.throws(() => sumsub('green', (r) => delete r.id), (err: unknown) => err instanceof MapError && err.path === 'id');
});

test('the raw applicant id never appears in the output', () => {
  for (const name of ['green', 'company', 'empty']) {
    assert.ok(!JSON.stringify(sumsub(name)).includes(load(`sumsub/${name}`).id), name);
  }
  assert.ok(!JSON.stringify(shufti('accepted')).includes('gisk-shufti-0001'));
});

test('every map attribute name is in ATTRIBUTES and every unsupported has a reason', () => {
  const all = [...ATTRIBUTES.person, ...ATTRIBUTES.company] as string[];
  for (const m of Object.values(MAPS)) {
    for (const a of m.attributes) {
      assert.ok(all.includes(a.name), a.name);
      assert.equal(a.subject, (ATTRIBUTES.person as readonly string[]).includes(a.name) ? 'person' : 'company', a.name);
    }
    for (const u of m.unsupported) assert.ok(u.reason.length > 10, u.name);
    const covered = [...m.attributes.map((a) => a.name), ...m.unsupported.map((u) => u.name)].sort();
    assert.deepEqual(covered, [...all].sort(), m.provider);
  }
});

test('every redacted real fixture maps cleanly', (t) => {
  const found = (['sumsub', 'shufti'] as const).flatMap((p) =>
    readdirSync(new URL(`./fixtures/${p}/`, import.meta.url)).filter((f) => f.endsWith('.redacted.json')).map((f) => [p, f] as const));
  if (found.length === 0) return t.skip('no redacted live fixtures yet: run npm run access:check, then node scripts/redact-fixtures.ts');
  for (const [p, f] of found) {
    const e = mapResponse(MAPS[p], load(`${p}/${f.replace(/\.json$/, '')}`), meta);
    assert.deepEqual(validate('gisk.source.v1', e), { ok: true }, f);
  }
});
