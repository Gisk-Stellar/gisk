import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { idHash } from '../src/idhash.ts';

const v = JSON.parse(readFileSync(new URL('./fixtures/id_hash_v1.json', import.meta.url), 'utf8'));

test('idHash reproduces every zktls.idhash.v1 vector', () => {
  const cases = v.cases.filter((c: { rule: string }) => c.rule === 'None');
  assert.ok(cases.length >= 5);
  for (const c of cases) assert.equal(idHash(c.prefix, c.raw), c.hash, JSON.stringify(c.raw).slice(0, 40));
  const refusals = v.refusals.filter((c: { rule: string }) => c.rule === 'None');
  assert.ok(refusals.length >= 3);
  for (const c of refusals) assert.throws(() => idHash(c.prefix, c.raw), { message: c.reason });
});
