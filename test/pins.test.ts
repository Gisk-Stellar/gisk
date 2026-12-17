import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('crypto and schema dependencies are pinned exactly', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const name of ['@stellar/stellar-sdk', 'ajv', 'ajv-formats']) {
    assert.match(pkg.dependencies[name], /^\d+\.\d+\.\d+$/, name);
  }
});
