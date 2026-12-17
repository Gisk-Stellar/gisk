import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sumsubHeaders, getSumsubApplicant, sumsubWebhookValid } from '../src/providers/sumsub.ts';
import { shuftiSignatureValid, getShuftiStatus } from '../src/providers/shufti.ts';
import { AccessError } from '../src/providers/errors.ts';
import { loadConfig, loadShuftiConfig, loadSumsubConfig, type SumsubConfig, type ShuftiConfig } from '../src/providers/config.ts';

const S = 'gisk-test-secret';
const sumsub: SumsubConfig = { baseUrl: 'https://api.sumsub.test', appToken: 'tok', secret: S, env: 'sandbox' };
const shufti: ShuftiConfig = { baseUrl: 'https://api.shufti.test', clientId: 'cid', secret: S, env: 'sandbox' };
const fixture = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');
const shuftiSign = (raw: string) => createHash('sha256').update(raw + createHash('sha256').update(S).digest('hex')).digest('hex');

type Call = { url: string; init: RequestInit };
function fakeFetch(respond: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const c = { url: String(url), init };
    calls.push(c);
    return respond(c);
  }) as typeof fetch;
  return { impl, calls };
}

test('sumsub GET signature matches the openssl vector', () => {
  assert.equal(sumsubHeaders({ appToken: 't', secret: S, method: 'GET', pathWithQuery: '/resources/applicants/5b594ade0a975a36c9379e67/one', ts: 1700000000 })['X-App-Access-Sig'],
    '5769d4afcf8c0310ea980ac3af5d377195949841baf60723f1b924e1d8074612');
});

test('sumsub signature covers the query string and the exact body', () => {
  assert.equal(sumsubHeaders({ appToken: 't', secret: S, method: 'POST', pathWithQuery: '/resources/applicants?levelName=basic-kyc-level', body: '{"externalUserId":"gisk-u1"}', ts: 1700000000 })['X-App-Access-Sig'],
    'c7fbcf38086487221ba788efbf0ce93c30bbf12e9bac658f22284b669968b14f');
});

test('sumsub timestamp is unix seconds', () => {
  assert.match(sumsubHeaders({ appToken: 't', secret: S, method: 'GET', pathWithQuery: '/x' })['X-App-Access-Ts'], /^\d{10}$/);
});

test('parallel sumsub calls each sign with their own timestamp', async () => {
  let clock = 1700000000_000;
  const now = () => (clock += 5000);
  const f = fakeFetch(() => new Response('{"id":"x"}', { status: 200 }));
  await Promise.all([getSumsubApplicant(sumsub, 'aaaaaaaaaaaaaaaaaaaaaaaa', { fetchImpl: f.impl, now }), getSumsubApplicant(sumsub, 'bbbbbbbbbbbbbbbbbbbbbbbb', { fetchImpl: f.impl, now })]);
  const ts = f.calls.map((c) => (c.init.headers as Record<string, string>)['X-App-Access-Ts']);
  assert.notEqual(ts[0], ts[1]);
  for (const c of f.calls) {
    const h = c.init.headers as Record<string, string>;
    const path = new URL(c.url).pathname;
    assert.equal(h['X-App-Access-Sig'], sumsubHeaders({ appToken: 'tok', secret: S, method: 'GET', pathWithQuery: path, ts: Number(h['X-App-Access-Ts']) })['X-App-Access-Sig']);
  }
});

test('sumsub applicant ids outside [a-z0-9] are refused before any call', async () => {
  const f = fakeFetch(() => new Response('{}'));
  await assert.rejects(getSumsubApplicant(sumsub, '../levels', { fetchImpl: f.impl }));
  assert.equal(f.calls.length, 0);
});

test('shufti signature matches the openssl vector', () => {
  assert.equal(shuftiSignatureValid(Buffer.from('{"reference":"gisk-test","event":"verification.accepted"}'),
    '5f1939d83109c90759e87c87c72005c82436ee0a2a070a42277e2dbc98d60f75', S), true);
});

test('re-serialized Shufti body fails the signature', () => {
  const raw = '{ "reference": "gisk-test", "event": "verification.accepted", "name": "Zo\\u00eb" }';
  const sig = shuftiSign(raw);
  assert.equal(shuftiSignatureValid(Buffer.from(raw), sig, S), true);
  assert.equal(shuftiSignatureValid(Buffer.from(JSON.stringify(JSON.parse(raw))), sig, S), false);
});

test('missing or wrong Shufti Signature throws unauthenticated_response', async () => {
  const raw = '{"reference":"gisk-test","event":"verification.accepted"}';
  const variants: Record<string, string>[] = [{}, { Signature: '0'.repeat(64) }, { Signature: 'short' }];
  for (const headers of variants) {
    const f = fakeFetch(() => new Response(raw, { status: 200, headers }));
    await assert.rejects(getShuftiStatus(shufti, 'gisk-test', { fetchImpl: f.impl }), (e: unknown) => e instanceof AccessError && e.kind === 'unauthenticated_response');
  }
});

test('a signed Shufti status is returned with Basic auth and the reference body', async () => {
  const raw = '{"reference":"gisk-test","event":"verification.accepted"}';
  const f = fakeFetch(() => new Response(raw, { status: 200, headers: { Signature: shuftiSign(raw) } }));
  const r = await getShuftiStatus(shufti, 'gisk-test', { fetchImpl: f.impl });
  assert.deepEqual(r, { found: true, body: JSON.parse(raw) });
  assert.equal(f.calls[0]!.url, 'https://api.shufti.test/status');
  assert.equal(f.calls[0]!.init.method, 'POST');
  assert.equal(f.calls[0]!.init.body, '{"reference":"gisk-test"}');
  assert.equal((f.calls[0]!.init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from('cid:' + S).toString('base64')}`);
});

test('unknown Shufti reference is not found', async () => {
  const raw = fixture('shufti/not-found.json');
  const f = fakeFetch(() => new Response(raw, { status: 400, headers: { Signature: shuftiSign(raw) } }));
  assert.deepEqual(await getShuftiStatus(shufti, 'gisk-unknown-ref', { fetchImpl: f.impl }), { found: false });
});

test('shufti references outside 6-250 characters are refused', async () => {
  const f = fakeFetch(() => new Response('{}'));
  await assert.rejects(getShuftiStatus(shufti, 'abc', { fetchImpl: f.impl }));
  assert.equal(f.calls.length, 0);
});

test('sumsub webhook digest: SHA256 and SHA512 vectors pass; SHA1, unknown alg and a flipped byte fail', () => {
  const body = Buffer.from('{"type":"applicantReviewed","applicantId":"5b594ade0a975a36c9379e67"}');
  const sha256 = '1c30ac2700ae6624288919be2e3f6be731adaa51b2f05fca89ad1a0bf469af43';
  assert.equal(sumsubWebhookValid(body, sha256, 'HMAC_SHA256_HEX', S), true);
  assert.equal(sumsubWebhookValid(body, 'd5839dbd32d6407769d53e25cd2f47b9a9d389220fce7bfd811fdadd8092b2a1fcb5dd4c0ed409e44e0dbcca7ea1edf872704ff385e161680b406ba7ceaa6411', 'HMAC_SHA512_HEX', S), true);
  assert.equal(sumsubWebhookValid(body, createHmac('sha1', S).update(body).digest('hex'), 'HMAC_SHA1_HEX', S), false);
  assert.equal(sumsubWebhookValid(body, sha256, 'MD5', S), false);
  assert.equal(sumsubWebhookValid(body, sha256.slice(0, -1) + '4', 'HMAC_SHA256_HEX', S), false);
  assert.equal(sumsubWebhookValid(body, sha256.slice(0, 10), 'HMAC_SHA256_HEX', S), false);
});

test('401 and 403 become unauthorized AccessErrors without the body', async () => {
  const cases = [
    { run: (f: typeof fetch) => getSumsubApplicant(sumsub, '5b594ade0a975a36c9379e67', { fetchImpl: f }), body: fixture('sumsub/unauthorized.json'), status: 403 },
    { run: (f: typeof fetch) => getShuftiStatus(shufti, 'gisk-test', { fetchImpl: f }), body: fixture('shufti/unauthorized.json'), status: 401 },
  ];
  for (const c of cases) {
    const f = fakeFetch(() => new Response(c.body, { status: c.status }));
    await assert.rejects(c.run(f.impl), (e: unknown) => {
      assert.ok(e instanceof AccessError);
      assert.equal(e.kind, 'unauthorized');
      assert.equal(e.status, c.status);
      const shown = e.message + JSON.stringify(e) + String(e.stack);
      for (const leak of ['Authorization keys', 'Unauthorized (cfb)', S]) assert.ok(!shown.includes(leak), leak);
      return true;
    });
  }
});

test('sumsub error carries the correlation id and 404 is not_found', async () => {
  const f = fakeFetch(() => new Response('{"code":404,"correlationId":"req-123","description":"Applicant not found: Zoe"}', { status: 404 }));
  await assert.rejects(getSumsubApplicant(sumsub, 'aaaaaaaaaaaaaaaaaaaaaaaa', { fetchImpl: f.impl }), (e: unknown) =>
    e instanceof AccessError && e.kind === 'not_found' && e.correlationId === 'req-123' && !JSON.stringify(e).includes('Zoe'));
});

test('a timeout becomes AccessError timeout after one attempt', async () => {
  const f = fakeFetch(({ init }) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))));
  await assert.rejects(getSumsubApplicant(sumsub, 'aaaaaaaaaaaaaaaaaaaaaaaa', { fetchImpl: f.impl, timeoutMs: 20 }), (e: unknown) => e instanceof AccessError && e.kind === 'timeout');
  assert.equal(f.calls.length, 1);
});

test('loadConfig names the missing variable and never echoes values', () => {
  const env = { SUMSUB_APP_TOKEN: 'tok-value-1', SUMSUB_SECRET_KEY: 'sec-value-2', SUMSUB_ENV: 'sandbox', SHUFTI_CLIENT_ID: 'cid-value-3', SHUFTI_SECRET_KEY: 'sec-value-4', SHUFTI_ENV: 'production' };
  const c = loadConfig(env);
  assert.equal(c.sumsub.baseUrl, 'https://api.sumsub.com');
  assert.equal(c.shufti.baseUrl, 'https://api.shuftipro.com');
  assert.equal(c.shufti.env, 'production');
  const { SUMSUB_SECRET_KEY, ...missing } = env;
  assert.throws(() => loadConfig(missing), { message: 'missing SUMSUB_SECRET_KEY' });
  assert.throws(() => loadConfig({ ...env, SHUFTI_ENV: 'sec-value-5' }), (e: unknown) => e instanceof Error && e.message === 'invalid SHUFTI_ENV');
});

test('each provider config loads without the other provider set', () => {
  assert.equal(loadShuftiConfig({ SHUFTI_CLIENT_ID: 'c', SHUFTI_SECRET_KEY: 's', SHUFTI_ENV: 'sandbox' }).clientId, 'c');
  assert.equal(loadSumsubConfig({ SUMSUB_APP_TOKEN: 't', SUMSUB_SECRET_KEY: 's', SUMSUB_ENV: 'sandbox' }).appToken, 't');
});

test('a body that stalls past the timeout is an AccessError timeout too', async () => {
  const stalled = ({ init }: Call) => new Response(new ReadableStream({ start: (c) => init.signal!.addEventListener('abort', () => c.error(init.signal!.reason)) }), { status: 200 });
  const runs: [string, (f: typeof fetch) => Promise<unknown>][] = [
    ['sumsub', (f) => getSumsubApplicant(sumsub, 'aaaaaaaaaaaaaaaaaaaaaaaa', { fetchImpl: f, timeoutMs: 20 })],
    ['shufti', (f) => getShuftiStatus(shufti, 'gisk-test', { fetchImpl: f, timeoutMs: 20 })],
  ];
  for (const [name, run] of runs) {
    await assert.rejects(run(fakeFetch(stalled).impl), (e: unknown) => e instanceof AccessError && e.kind === 'timeout', name);
  }
});
