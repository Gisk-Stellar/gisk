import { mkdirSync, writeFileSync } from 'node:fs';
import { loadShuftiConfig, loadSumsubConfig, type ShuftiConfig, type SumsubConfig } from '../src/providers/config.ts';
import { getSumsubApplicant } from '../src/providers/sumsub.ts';
import { getShuftiStatus, shuftiPost } from '../src/providers/shufti.ts';
import { idHash } from '../src/idhash.ts';

const RAW = new URL('../.local/raw/', import.meta.url);
const save = (name: string, text: string) => writeFileSync(new URL(name, RAW), text);
const safeToken = (v: unknown) => (typeof v === 'string' && /^[A-Za-z.]{1,40}$/.test(v) ? v : 'other');

function need(k: string): string {
  const v = process.env[k];
  if (!v) throw new Error(`missing ${k}`);
  return v;
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = performance.now();
  const v = await fn();
  return [v, Math.round(performance.now() - t)];
}

async function checkSumsub(c: SumsubConfig, applicant: string): Promise<string> {
  const [body, ms] = await timed(() => getSumsubApplicant(c, applicant));
  save('sumsub-applicant.json', JSON.stringify(body, null, 2) + '\n');
  const answer = (body as { review?: { reviewResult?: { reviewAnswer?: unknown } } })?.review?.reviewResult?.reviewAnswer;
  return `PASS sumsub ${idHash('sumsub', applicant)} answer=${answer === undefined ? 'none' : safeToken(answer)} env=${c.env} ${ms}ms`;
}

async function checkShufti(c: ShuftiConfig, reference: string): Promise<string> {
  const [r, ms] = await timed(() => getShuftiStatus(c, reference));
  if (!r.found) throw new Error('shufti test reference not found');
  save('shufti-status.json', JSON.stringify(r.body, null, 2) + '\n');
  const probe = await shuftiPost(c, `gisk-not-found-${Date.now()}`);
  save('shufti-not-found.json', probe.raw.toString('utf8'));
  console.log(`INFO shufti not-found probe status=${probe.status} signed=${probe.signature !== ''}`);
  return `PASS shufti ${idHash('shufti', reference)} event=${safeToken((r.body as { event?: unknown }).event)} env=${c.env} ${ms}ms`;
}

async function run(name: string, fn: () => Promise<string>): Promise<boolean> {
  try {
    console.log(await fn());
    return true;
  } catch (e) {
    console.log(`FAIL ${name} ${(e as Error).message}`);
    return false;
  }
}

mkdirSync(RAW, { recursive: true });
const results = [
  await run('sumsub', () => checkSumsub(loadSumsubConfig(), need('GISK_SUMSUB_TEST_APPLICANT'))),
  await run('shufti', () => checkShufti(loadShuftiConfig(), need('GISK_SHUFTI_TEST_REFERENCE'))),
];
process.exit(results.every(Boolean) ? 0 : 1);
