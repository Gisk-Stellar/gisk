# Gisk SOW 1: foundation acceptance report

Status: **draft, 2026-12-14.** Everything that runs without provider accounts is built and tested, and the gate contract is deployed and exercised on Stellar testnet. Live provider captures are held, and listed below with what unblocks them.

## Summary by deliverable

| Deliverable | Status | Evidence |
|---|---|---|
| D1. Provider adapter framework | **Partial.** Connectors, signatures, field maps, redaction, the evidence schema, the capability matrix and the connector guide are done. Live access and one genuine capture per provider are **blocked**: no Sumsub or Shufti account exists. | `src/providers/`, `schemas/source.v1.json`, `docs/capability-matrix.md`, `docs/connector-guide.md`, `docs/decisions/0001-capture-path.md` (proposed) |
| D2. Private reusable profiles | **Done on synthetic attested data.** Encrypted profiles with per-attribute provenance, status, version and expiry; subject binding; separate person and company records; holder-signed consent; exact-field and age-threshold disclosure; rejection of unapproved fields and wrong subjects. | `src/profiles.ts`, `src/consent.ts`, consent page in `src/api.ts`, `docs/evidence/proof-examples.json`, `test/profiles.test.ts`, `test/consent.test.ts` |
| D3. Verifier SDK and Soroban foundation | **Done on synthetic attested data.** API, SDK and gate contract are done and tested locally. The gate is on testnet (contract id below): a valid receipt passed, and the replayed, altered, expired and wrong-holder receipts are recorded as failed transactions. The testnet receipts were signed by the evidence script, not issued from a provider check. | `src/api.ts`, `src/sdk.ts`, `contracts/gate`, `docs/sdk.md`, `docs/testnet-gate.md`, `docs/evidence/testnet-gate.md` |

## Tests (2026-12-14)

| Command | Result |
|---|---|
| `npm test` | 106 tests: 105 pass, 0 fail, 1 skipped (`every redacted real fixture maps cleanly` waits for live responses) |
| `npm run typecheck` (TypeScript 7.0.2) | pass |
| `npm run lint` (unused-code checks) | pass |
| `cd contracts/gate && cargo test` | 11 pass |
| `cargo clippy --all-targets` | 0 warnings |
| `node --env-file=.env.local scripts/gate-receipts.ts deploy` (testnet writes) | 5 of 5 cases as expected: the valid receipt succeeded and the 4 refused ones failed on-chain |
| `scripts/day1-checks.sh` | 13/13 on 2026-12-07 (not re-run) |

Scenario matrices: `docs/sow1-w1-test-scenarios.md` and `docs/sow1-w2-4-test-scenarios.md` (coverage validator: 0 failures, 0 warnings).

## Testnet gate (2026-12-14)

Contract [`CBY2JTHYDRO7EZXJJTCWDDPYX76OS4VHFAMQRL2ZPZTWTQVNMCWDGRTH`](https://stellar.expert/explorer/testnet/contract/CBY2JTHYDRO7EZXJJTCWDDPYX76OS4VHFAMQRL2ZPZTWTQVNMCWDGRTH), wasm hash `9a8ca6e40f8be84e5c83a940d4d3886566dcbe7262ee79b909cc8ff69ca1f09a`, created in [`9f6d1995…`](https://stellar.expert/explorer/testnet/tx/9f6d19956a2a1ef47c577c8c7bbfbd0fd8d2da35e65d5f877730a4f7d74faf82). Its instance and code TTL were extended to the network maximum (live until ledger 9354958, about 180 days).

| Case | Result on the ledger | Transaction |
|---|---|---|
| Valid receipt | succeeded, returned `Predicate(true)` | [`44b18b07…`](https://stellar.expert/explorer/testnet/tx/44b18b07f48d4cb926c94b51b90b87175988a7d6a438ed9b771c7096941cb3c3) |
| Replayed (the same receipt again) | failed, `Error(Contract, #10)` Replayed | [`a4af730f…`](https://stellar.expert/explorer/testnet/tx/a4af730f317e625408263ffdf5ad247aad1367f36813b89b54c093e5ba953e63) |
| Altered (`expires_at` changed after signing) | failed, `Error(Crypto, InvalidInput)` from the signature check | [`117ef9bb…`](https://stellar.expert/explorer/testnet/tx/117ef9bb77958bacc67408b39204d7595af0edadfb5e10433e1d3b9e1a420408) |
| Expired | failed, `Error(Contract, #7)` Expired | [`ef7bb233…`](https://stellar.expert/explorer/testnet/tx/ef7bb233c0fb735a3998ffa773e7a2743f64859b350388c8a5e7bf5d4d83b6af) |
| Wrong holder | failed, `Error(Contract, #8)` WrongHolder | [`853bf672…`](https://stellar.expert/explorer/testnet/tx/853bf672bf9142753dae7ad4cd373a51a90f63a33737d6dedc5fc6817aea5b01) |

The four refused calls are real failed transactions, not only simulation errors: each was sent with the footprint and fees of a call that passes. Full hashes, the setup transactions and how to read them: `docs/evidence/testnet-gate.md` and `docs/evidence/testnet-gate.json`. How to repeat the run: `docs/testnet-gate.md`. The accounts and the receipt signer are throwaway testnet keys kept in the gitignored `.env.local`.

## Provider access

| | Sumsub | Shufti |
|---|---|---|
| Account | **none yet** | **none yet** |
| Client | HMAC-signed requests (unix-second timestamp), webhook digest check (SHA-256 and SHA-512 only), typed errors with no body or secret | Basic auth, `Signature` verified over the raw response bytes, typed errors |
| Fields | 10 of 11 attributes mapped (`full_name` unsupported); `residence_country` not marked verified until live data confirms its meaning | 4 of 11 mapped, each verified only when its per-field result is `1`; KYB out of scope |
| Unconfirmed until live | `review.levelName` vs top-level `levelName`; date formats | the not-found reply (synthetic fixture), whether 400 replies are signed, nationality and document country paths |
| Capture path | account-owner dashboard session, enclave-attested (proposed, needs core-owner acceptance) | same |

## Proof timings

`node scripts/latency.ts 500` (Node 24.13, darwin/arm64, in-process, synthetic attested profile):

| Proof | Issue (consent check, decrypt, disclosure, receipt signing) | Recipient SDK verify |
|---|---|---|
| Exact field (`given_name`) | p50 0.11 ms, p95 0.36 ms | p50 0.08 ms, p95 0.24 ms |
| `age_at_least 18` | p50 0.09 ms, p95 0.12 ms | p50 0.06 ms, p95 0.09 ms |

Capture latency (provider round trip, then attested capture) can only be measured with accounts: `npm run access:check` prints it per provider.

## Privacy boundaries

- **On-chain:** a receipt carries the holder's account, recipient and policy ids, a request digest, a nonce, times and either a boolean or a salted 32-byte digest. It never carries an identity value (enforced by `schemas/receipt.v1.json` and tests).
- **At rest:** attribute values are AES-256-GCM ciphertext bound to profile, attribute and version; the profile holds only `vault:` references. Values are decrypted only inside a disclosure that passed consent, subject and verification checks.
- **To recipients:** exactly the approved fields, or only the predicate result. The same fact shared with two recipients gives unlinked digests and nonces.
- **Logs and errors:** provider, error kind, HTTP status and correlation id only. API errors give paths and reason codes, never values.
- **Provider ids:** stored only as `zktls.idhash.v1` hashes, reimplemented against the core's published vectors.
- **Never verified automatically:** user-submitted values, API-mode (non-attested) evidence, pending or rejected checks, expired attributes, and sandbox evidence in a production store.

## Held actions

| Action | Needed to unblock |
|---|---|
| Sumsub sandbox access and live capture | Sumsub sandbox app token and secret (View applicants), a GREEN sandbox applicant, ideally a company applicant |
| Shufti access and live capture | Shufti client id and secret key, one verification with Shufti Test IDs |
| `access:check` live run, redacted live fixtures, map corrections | the two accounts above |
| Attested captures (one per provider) | the accounts, core-owner acceptance of decision 0001, dashboard endpoint discovery, the capture checks in a zktls-core worktree (out of scope this pass), counsel clearance of provider terms |
| Development service deployment | a host and approval; recipient keys and signer seed from a secrets store |

## Entry criteria for SOW 2

1. One redacted live response per provider maps cleanly, and the capability matrix is corrected from it.
2. One attested capture per provider is ingested as `verified` evidence through the accepted capture path.
3. The gate contract is on testnet with a recorded contract id, one valid transaction, and recorded outcomes for the replayed, altered, expired and wrong-holder cases. **Met 2026-12-14** (`docs/evidence/testnet-gate.md`).
4. Consent signing works in at least one real wallet (SEP-53, e.g. Freighter).
5. Persistence for profiles, requests and recipient nonce sets (in memory today), plus key management for the vault key and receipt signer.
