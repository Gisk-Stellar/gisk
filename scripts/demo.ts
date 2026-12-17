// Writes docs/evidence/proof-examples.json: the same fact shared under two challenges, an age proof, and rejected attempts.
// Synthetic identity and in-process keys only.
import { writeFileSync } from 'node:fs';
import { disclose, signConsent, type Disclosure } from '../src/consent.ts';
import { createRequest, verifyDisclosure } from '../src/sdk.ts';
import { publicKeyRaw } from '../src/receipt.ts';
import type { Ask, DisclosureRequest } from '../src/validate.ts';
import { TESTNET, holderKey, world } from '../test/world.ts';

const w = world();
const now = Date.now();
const opts = (request: DisclosureRequest) => ({ request, keys: w.keys, networkId: TESTNET, nowMs: now });
const req = (recipientId: string, ask: Ask, holder = w.holder.address) =>
  createRequest({ recipientId, policyId: 'kyc-basic', policyVersion: 1, holder, ask, ttlSeconds: 300 }, now);

function share(request: DisclosureRequest) {
  const out = disclose(w.store, w.profile.id, request, signConsent(request, w.holder.key), w.issuer, now);
  if (!out.ok) throw new Error(out.reason);
  return { request, disclosure: out.disclosure, sdkVerify: verifyDisclosure(out.disclosure, opts(request)) };
}

const a = share(req('acme-exchange', { fields: ['given_name'] }));
const b = share(req('beta-lender', { fields: ['given_name'] }));
const age = share(req('acme-exchange', { predicate: { kind: 'age_at_least', years: 18 } }));

const approved = req('acme-exchange', { fields: ['given_name'] });
const widened = { ...approved, ask: { fields: ['given_name', 'date_of_birth'] } } as DisclosureRequest;
const stranger = holderKey();
const forStranger = req('acme-exchange', { fields: ['given_name'] }, stranger.address);
w.store.submit(w.profile.id, 'full_name', 'Zoë Q Testperson');
const submitted = req('acme-exchange', { fields: ['full_name'] });
const tampered: Disclosure = { ...a.disclosure, fields: { given_name: 'Eve' } };
const seen = new Set<string>();
verifyDisclosure(a.disclosure, { ...opts(a.request), seen });

const rejections = [
  { case: 'unapproved field: consent for [given_name] replayed on a request for [given_name, date_of_birth]', result: disclose(w.store, w.profile.id, widened, signConsent(approved, w.holder.key), w.issuer, now) },
  { case: 'wrong subject: request names another Stellar account', result: disclose(w.store, w.profile.id, forStranger, signConsent(forStranger, stranger.key), w.issuer, now) },
  { case: 'consent signed by someone other than the holder', result: disclose(w.store, w.profile.id, approved, signConsent(approved, stranger.key), w.issuer, now) },
  { case: 'user-submitted field is never verified', result: disclose(w.store, w.profile.id, submitted, signConsent(submitted, w.holder.key), w.issuer, now) },
  { case: 'recipient SDK: disclosed value altered in transit', result: verifyDisclosure(tampered, opts(a.request)) },
  { case: 'recipient SDK: disclosure presented against a different request (fresh challenge, same recipient)', result: verifyDisclosure(a.disclosure, opts(req('acme-exchange', { fields: ['given_name'] }))) },
  { case: 'recipient SDK: disclosure for one recipient presented to another', result: verifyDisclosure(a.disclosure, opts(b.request)) },
  { case: 'recipient SDK: same receipt presented twice', result: verifyDisclosure(a.disclosure, { ...opts(a.request), seen }) },
];

const out = {
  note: 'Synthetic identity (Zoë Testperson) and keys generated in-process for this run. Regenerate with: node scripts/demo.ts',
  generatedAt: new Date(now).toISOString(),
  network: 'Test SDF Network ; September 2015',
  holder: w.holder.address,
  giskSignerPublicKeyHex: Buffer.from(publicKeyRaw(w.issuer.signer)).toString('hex'),
  sameFactTwoChallenges: [a, b],
  ageProof: age,
  rejections,
};
writeFileSync(new URL('../docs/evidence/proof-examples.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(rejections.map((r) => `${r.case}: ${JSON.stringify(r.result)}`).join('\n'));
