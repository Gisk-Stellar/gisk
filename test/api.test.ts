import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApi, consentPage } from '../src/api.ts';
import { createRequest, verifyDisclosure } from '../src/sdk.ts';
import { signConsent } from '../src/consent.ts';
import type { DisclosureRequest } from '../src/validate.ts';
import { NOW, TESTNET, world } from './world.ts';

const keyHash = (k: string) => createHash('sha256').update(k).digest('hex');
const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function start() {
  const w = world();
  const server = createApi({ store: w.store, issuer: w.issuer, recipientKeyHashes: { 'acme-exchange': keyHash('acme-key'), 'beta-lender': keyHash('beta-key') }, now: () => NOW });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, init: RequestInit & { key?: string; json?: unknown } = {}) => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
    if (init.key) headers.Authorization = `Bearer ${init.key}`;
    if (init.json !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(base + path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  };
  const newRequest = (over: Partial<DisclosureRequest> = {}) =>
    ({ ...createRequest({ recipientId: 'acme-exchange', policyId: 'kyc-basic', policyVersion: 1, holder: w.holder.address, ask: { fields: ['given_name'] }, ttlSeconds: 300 }, NOW), ...over });
  const post = async (r: DisclosureRequest, key = 'acme-key') => {
    const res = await call('/v1/requests', { method: 'POST', key, json: r });
    return { res, body: (await res.json()) as { id: string; consentPath: string; error?: string; errors?: string[] } };
  };
  return { w, call, newRequest, post };
}

test('recipient creates a request, holder consents, recipient fetches a verifiable result', async () => {
  const { w, call, newRequest, post } = await start();
  const r = newRequest();
  const { res, body } = await post(r);
  assert.equal(res.status, 201);
  assert.equal(body.consentPath, `/consent/${body.id}`);
  const page = await call(body.consentPath);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type')!, /text\/html/);
  const consent = await call(`/v1/requests/${body.id}/consent`, { method: 'POST', json: { decision: 'approve', signature: signConsent(r, w.holder.key) } });
  assert.equal(consent.status, 200);
  const consentText = await consent.text();
  assert.ok(!consentText.includes('Zoë'));
  const result = (await (await call(`/v1/requests/${body.id}`, { key: 'acme-key' })).json()) as { status: string; disclosure: unknown };
  assert.equal(result.status, 'approved');
  assert.deepEqual(verifyDisclosure(result.disclosure, { request: r, keys: w.keys, networkId: TESTNET, nowMs: NOW }), { ok: true, fields: { given_name: 'Zoë' } });
});

test('the consent form posts url-encoded and answers with HTML', async () => {
  const { w, call, newRequest, post } = await start();
  const r = newRequest();
  const { body } = await post(r);
  const form = new URLSearchParams({ decision: 'approve', signature: signConsent(r, w.holder.key) });
  const res = await call(`/v1/requests/${body.id}/consent`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<h1>Shared<\/h1>/);
});

test('a signed decline closes the request without a disclosure', async () => {
  const { w, call, newRequest, post } = await start();
  const r = newRequest();
  const { body } = await post(r);
  const unsigned = await call(`/v1/requests/${body.id}/consent`, { method: 'POST', json: { decision: 'decline', signature: signConsent(r, w.holder.key) } });
  assert.equal(unsigned.status, 422);
  const res = await call(`/v1/requests/${body.id}/consent`, { method: 'POST', json: { decision: 'decline', signature: signConsent(r, w.holder.key, 'decline') } });
  assert.equal(res.status, 200);
  const result = (await (await call(`/v1/requests/${body.id}`, { key: 'acme-key' })).json()) as { status: string; disclosure?: unknown };
  assert.equal(result.status, 'declined');
  assert.equal(result.disclosure, undefined);
});

test('recipient auth: missing or wrong key is 401, other recipients see 404 or 403', async () => {
  const { call, newRequest, post } = await start();
  assert.equal((await call('/v1/requests', { method: 'POST', json: newRequest() })).status, 401);
  assert.equal((await post(newRequest(), 'wrong-key')).res.status, 401);
  assert.equal((await post(newRequest({ recipientId: 'beta-lender' }))).res.status, 403);
  const { body } = await post(newRequest());
  assert.equal((await call(`/v1/requests/${body.id}`)).status, 401);
  assert.equal((await call(`/v1/requests/${body.id}`, { key: 'beta-key' })).status, 404);
});

test('malformed or invalid requests get 400 without echoing values', async () => {
  const { call, newRequest, post } = await start();
  const bad = await call('/v1/requests', { method: 'POST', key: 'acme-key', body: '{not json', headers: { 'Content-Type': 'application/json' } });
  assert.equal(bad.status, 400);
  const { res, body } = await post({ ...newRequest(), holder: 'secret-value-x' });
  assert.equal(res.status, 400);
  assert.ok(body.errors!.length > 0 && !JSON.stringify(body).includes('secret-value-x'));
  assert.equal((await post(newRequest({ ask: { fields: ['given_name', 'company_name'] } }))).res.status, 400);
  assert.equal((await post(newRequest({ expiresAt: new Date(NOW).toISOString() }))).res.status, 400);
  const big = await call('/v1/requests', { method: 'POST', key: 'acme-key', body: 'x'.repeat(70_000), headers: { 'Content-Type': 'application/json' } });
  assert.equal(big.status, 413);
});

test('unknown request ids are 404 on every route', async () => {
  const { call } = await start();
  const id = '00000000-0000-4000-8000-000000000000';
  assert.equal((await call(`/v1/requests/${id}`, { key: 'acme-key' })).status, 404);
  assert.equal((await call(`/consent/${id}`)).status, 404);
  assert.equal((await call(`/v1/requests/${id}/consent`, { method: 'POST', json: { decision: 'approve', signature: '' } })).status, 404);
  assert.equal((await call('/nope')).status, 404);
});

test('two concurrent consents issue exactly one disclosure', async () => {
  const { w, call, newRequest, post } = await start();
  const r = newRequest();
  const { body } = await post(r);
  const send = () => call(`/v1/requests/${body.id}/consent`, { method: 'POST', json: { decision: 'approve', signature: signConsent(r, w.holder.key) } });
  const statuses = (await Promise.all([send(), send()])).map((x) => x.status).sort();
  assert.deepEqual(statuses, [200, 409]);
});

test('a failed consent says why without values and leaves the request pending', async () => {
  const { w, call, newRequest, post } = await start();
  const r = newRequest({ ask: { fields: ['full_name'] } });
  const { body } = await post(r);
  const res = await call(`/v1/requests/${body.id}/consent`, { method: 'POST', json: { decision: 'approve', signature: signConsent(r, w.holder.key) } });
  assert.equal(res.status, 422);
  assert.deepEqual(await res.json(), { error: 'not_verified' });
  const result = (await (await call(`/v1/requests/${body.id}`, { key: 'acme-key' })).json()) as { status: string };
  assert.equal(result.status, 'pending');
});

test('the consent page is accessible plain HTML', async () => {
  const { call, newRequest, post } = await start();
  const { body } = await post(newRequest({ ask: { fields: ['given_name', 'date_of_birth'] } }));
  const res = await call(body.consentPath);
  const html = await res.text();
  assert.match(html, /<html lang="en">/);
  assert.equal(html.match(/<h1[ >]/g)!.length, 1);
  assert.match(html, /<ul>\s*<li>Given name<\/li>\s*<li>Date of birth<\/li>\s*<\/ul>/);
  for (const id of html.match(/<textarea[^>]*id="([^"]+)"/g)!.map((t) => /id="([^"]+)"/.exec(t)![1])) assert.match(html, new RegExp(`<label for="${id}">`));
  assert.ok(!/<script|http-equiv="refresh"|onclick=/i.test(html));
  assert.match(html, /<button type="submit">Share<\/button>/);
  assert.match(html, /acme-exchange/);
  assert.match(html, /kyc-basic version 1/);
  assert.match(html, /expires at 2026-12-08T00:05:00.000Z/);
  assert.match(res.headers.get('content-security-policy')!, /default-src 'none'/);
});

test('the consent page escapes interpolated values', () => {
  const html = consentPage('abc', { recipientId: '<script>x</script>', policyId: '"><img>', policyVersion: 1, challenge: '0'.repeat(64), holder: 'G&', ask: { predicate: { kind: 'age_at_least', years: 18 } }, expiresAt: '<b>' }, 'pending');
  assert.ok(!html.includes('<script>x') && !html.includes('"><img>') && !html.includes('<b>'));
  assert.match(html, /&lt;script&gt;/);
});
