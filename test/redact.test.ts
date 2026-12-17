import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { redact } from '../src/redact.ts';
import { MAPS } from '../src/providers/map.ts';

const load = (p: string) => JSON.parse(readFileSync(new URL(`./fixtures/${p}.json`, import.meta.url), 'utf8'));
const REPLACEMENTS = new Set(['REDACTED', '1990-01-01', '2026-01-01T00:00:00Z', 0]);

const cases = [['sumsub', 'green'], ['sumsub', 'company'], ['sumsub', 'red-retry'], ['shufti', 'accepted'], ['shufti', 'declined']] as const;

function pairs(raw: unknown, red: unknown, path = ''): [string, unknown, unknown][] {
  if (Array.isArray(raw)) return raw.flatMap((x, i) => pairs(x, (red as unknown[])[i], `${path}[*]`));
  if (raw && typeof raw === 'object') return Object.entries(raw).flatMap(([k, x]) => pairs(x, (red as Record<string, unknown>)[k], path ? `${path}.${k}` : k));
  return [[path, raw, red]];
}

test('redaction leaves no raw PII leaf', () => {
  for (const [p, name] of cases) {
    const raw = load(`${p}/${name}`);
    const keep = MAPS[p].keepPaths;
    const red = redact(raw, keep);
    const all = pairs(raw, red);
    const keptValues = new Set(all.filter(([path]) => keep.includes(path)).map(([, v]) => v));
    const out = JSON.stringify(red);
    for (const [path, v, r] of all) {
      if (keep.includes(path) || typeof v === 'boolean' || v === null || REPLACEMENTS.has(v as string)) continue;
      assert.notEqual(r, v, `${name} ${path}`);
      if (typeof v === 'string' && v.length >= 3 && !keptValues.has(v)) assert.ok(!out.includes(v), `${name} ${path}`);
    }
  }
});

test('redaction keeps structure, kept paths, booleans and nulls', () => {
  const raw = load('sumsub/green');
  const out = redact(raw, MAPS.sumsub.keepPaths) as any;
  assert.equal(out.review.reviewResult.reviewAnswer, 'GREEN');
  assert.equal(out.review.levelName, 'basic-kyc-level');
  assert.equal(out.info.firstName, 'REDACTED');
  assert.equal(out.info.dob, '1990-01-01');
  assert.equal(out.info.idDocs[0].idDocType, 'PASSPORT');
  assert.equal(out.info.idDocs[0].number, 'REDACTED');
  assert.equal(out.review.attemptCnt, 0);
  assert.deepEqual(redact({ a: true, b: null, c: '2026-12-01T09:00:00Z', d: [1, 'x'] }, []), { a: true, b: null, c: '2026-01-01T00:00:00Z', d: [0, 'REDACTED'] });
});

test('company fixture keeps no beneficiary name', () => {
  const out = JSON.stringify(redact(load('sumsub/company'), MAPS.sumsub.keepPaths));
  for (const name of ['Grace', 'Hopperson', 'Alan', 'Turingham', 'Testco', 'TC0099887']) assert.ok(!out.includes(name), name);
});
