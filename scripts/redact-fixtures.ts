import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { redact } from '../src/redact.ts';
import { MAPS } from '../src/providers/map.ts';

const RAW = new URL('../.local/raw/', import.meta.url);
const files = existsSync(RAW) ? readdirSync(RAW).filter((f) => f.endsWith('.json')) : [];
if (files.length === 0) {
  console.log('no raw responses in .local/raw: run npm run access:check first');
  process.exit(1);
}
for (const file of files) {
  const [provider, ...rest] = file.replace(/\.json$/, '').split('-');
  if (provider !== 'sumsub' && provider !== 'shufti') continue;
  const out = new URL(`../test/fixtures/${provider}/${rest.join('-')}.redacted.json`, import.meta.url);
  writeFileSync(out, JSON.stringify(redact(JSON.parse(readFileSync(new URL(file, RAW), 'utf8')), MAPS[provider].keepPaths), null, 2) + '\n');
  console.log(`wrote ${out.pathname} (read it by eye before keeping it)`);
}
