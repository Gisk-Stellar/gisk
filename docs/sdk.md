# Gisk API, verifier SDK and gate contract (SOW 1)

A recipient asks for exact fields or an age proof. The holder approves with their Stellar key. Gisk discloses only what was approved, plus a Gisk-signed receipt bound to holder, recipient, policy, request and expiry. The recipient checks it off-chain with the SDK, on-chain with the gate contract, or both.

Worked output from a full run: `docs/evidence/proof-examples.json` (`node scripts/demo.ts`).

## HTTP API (`src/api.ts`)

| Route | Who | Body | Response |
|---|---|---|---|
| `POST /v1/requests` | recipient, `Authorization: Bearer <key>` | a `gisk.disclosure-request.v1` (use `createRequest`) | `201 {id, status, consentPath}`; `400` invalid (error paths, no values), `401` bad key, `403` another recipient's id, `413` over 64 KiB |
| `GET /consent/:id` | holder (browser) | | HTML consent page: what is shared, recipient, policy, expiry, and the two messages to sign |
| `POST /v1/requests/:id/consent` | holder | JSON or form: `decision` = `approve` or `decline`, `signature` = SEP-53 signature (base64) of the message shown | `200 {status}`; `409` already decided; `422 {error}` with `bad_consent`, `not_verified`, `expired_request`, ... |
| `GET /v1/requests/:id` | the recipient that created it | | `{status, request, disclosure?}`; another recipient gets `404` |

Recipient keys are stored as SHA-256 hashes (`recipientKeyHashes`). The consent page has no script, so it works with any wallet that can sign a SEP-53 message. Freighter compatibility is not yet tested.

## SDK (`src/sdk.ts`)

```ts
import { createRequest, verifyDisclosure, signConsent } from './src/sdk.ts';

// Recipient: build a fresh, single-use request.
const request = createRequest({
  recipientId: 'acme-exchange', policyId: 'kyc-basic', policyVersion: 1,
  holder: 'G...', ask: { predicate: { kind: 'age_at_least', years: 18 } }, ttlSeconds: 300,
});
// POST it to /v1/requests, send the holder to consentPath.

// Holder side without a wallet UI (tests, scripts): the SEP-53 signature the consent route expects.
const signature = signConsent(request, holderPrivateKey);

// Recipient: check the result from GET /v1/requests/:id.
const seen = new Set<string>(); // persist this in production: receipt nonces already accepted
const r = verifyDisclosure(result.disclosure, {
  request,                       // the recipient's own copy, not the one in the response
  keys: new Map([[1, giskSignerPublicKey]]),
  networkId: 'cee0302d...d472',  // SHA-256 of the network passphrase
  nowMs: Date.now(),
  seen,
});
// r = { ok: true, predicate: true } | { ok: true, fields: { given_name: '...' } } | { ok: false, reason }
```

Failure reasons: `malformed`, `invalid`, `unknown_key`, `wrong_network`, `expired`, `bad_signature`, `wrong_holder`, `wrong_recipient`, `wrong_policy`, `wrong_request` (other challenge or ask), `wrong_result`, `wrong_fields`, `altered`, `replayed`.

## Receipt (`gisk.receipt.v1`, `src/receipt.ts`)

| Field | Meaning |
|---|---|
| `holder` | the Stellar account that signed the consent |
| `recipientId`, `policyId`, `policyVersion` | who asked, under which policy |
| `actionDigest` | SHA-256 of the exact request (challenge, ask, holder, expiry) |
| `nonce` | 32 random bytes; each receipt passes the gate once |
| `observedAt`, `expiresAt` | unix seconds; `expiresAt` ≤ the request's expiry |
| `result` | `{predicate: bool}` or `{disclosureDigest}`, never an identity value |
| `networkId`, `gateContract` | the network and the gate it is valid for |

The signature is Ed25519 over SHA-256(`"gisk.receipt.v1"` ‖ XDR of the receipt as a Soroban `ScMap` with sorted keys). The disclosure digest is SHA-256(`"gisk.disclosure.v1"` ‖ canonical JSON of `{fields, request: actionDigest, salt}`), with a 32-byte random salt so a digest on-chain can't be brute-forced. Vectors: `vectors/receipt_v1.json`, `vectors/receipt_v1_disclosure.json`.

## Gate contract (`contracts/gate`)

`__constructor(signer_key_id: u32, signer: BytesN<32>, recipient_id: String, policy_id: String, policy_version: u32)`

`gate(holder: Address, action_digest: BytesN<32>, receipt: Receipt, signature: BytesN<64>) -> Result<Outcome, GateError>`
- requires the holder's authorization;
- checks version, network, gate address, recipient, policy, signer key, expiry (ledger time), holder, action digest and nonce;
- verifies the Gisk signature (an altered receipt fails here);
- rejects `Predicate(false)` as `Denied`, then records the nonce.

Errors: 1 `UnsupportedVersion`, 2 `WrongNetwork`, 3 `WrongGate`, 4 `WrongRecipient`, 5 `WrongPolicy`, 6 `UnknownKey`, 7 `Expired`, 8 `WrongHolder`, 9 `WrongAction`, 10 `Replayed`, 11 `Denied`.

The contract trusts the receipt signer after Gisk's off-chain checks; no provider ZK credential or global identity id is involved. On testnet the gate is `CBY2JTHYDRO7EZXJJTCWDDPYX76OS4VHFAMQRL2ZPZTWTQVNMCWDGRTH` (transactions: `docs/evidence/testnet-gate.md`, steps: `docs/testnet-gate.md`).
