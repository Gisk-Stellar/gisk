# Testnet gate: deploy and evidence transactions

Run on 2026-12-14. The gate is on Stellar testnet as `CBY2JTHYDRO7EZXJJTCWDDPYX76OS4VHFAMQRL2ZPZTWTQVNMCWDGRTH`, and the valid receipt and the four refused ones are recorded as transactions. Results and links: [`docs/evidence/testnet-gate.md`](evidence/testnet-gate.md). Testnet runs protocol 30 and the contract uses `soroban-sdk` 30.0.0.

The steps below repeat the run from the repository root. Everything is testnet only: the script checks the network passphrase and refuses anything else.

## 0. Prerequisite: Stellar CLI 30+ (for the build only)

`soroban-sdk` 30 can't be built into a wasm without it. A plain `cargo build --release --target wasm32v1-none` stops with `soroban-sdk requires stellar-cli v30.0.0+ to build a contract`: the SDK's build script looks for the CLI's version because `stellar contract build` finishes the contract spec (spec shaking). The [v30.0.0 release notes](https://github.com/stellar/rs-soroban-sdk/releases/tag/v30.0.0) list this as a breaking change. Both were checked on 2026-12-14.

Install the CLI into the gitignored `.local/` so a global CLI stays as it is (the machine used for the run has 26.1 globally):

```sh
cargo install --locked stellar-cli --version 30.0.1 --root .local/stellar-cli
.local/stellar-cli/bin/stellar --version   # stellar 30.0.1
```

The CLI is used for the build and nothing else. Deploying and invoking go through `@stellar/stellar-sdk`, so no CLI identity or network config is written.

## 1. Build

```sh
(cd contracts/gate && cargo test)                                                    # 11 tests
(cd contracts/gate && ../../.local/stellar-cli/bin/stellar contract build --locked)  # → contracts/gate/target/wasm32v1-none/release/gisk_gate.wasm
```

The deployed build is 4,793 bytes with hash `9a8ca6e40f8be84e5c83a940d4d3886566dcbe7262ee79b909cc8ff69ca1f09a`.

## 2. Keys

Three throwaway testnet accounts (deployer, holder, other) and the 32-byte Gisk signer seed live only in `.env.local`, which is gitignored and readable by its owner only:

```sh
umask 077
node -e "
const { Keypair } = require('@stellar/stellar-sdk');
for (const n of ['DEPLOYER', 'HOLDER', 'OTHER']) console.log('GISK_' + n + '_SECRET=' + Keypair.random().secret());
console.log('GISK_SIGNER_SEED=' + require('node:crypto').randomBytes(32).toString('hex'));
" >> .env.local
```

The contract trusts one signer key, set at deploy time. Keep `.env.local` to send more receipts to the deployed contract; with a new seed, deploy again.

## 3. Deploy and run the five cases

```sh
node --env-file=.env.local scripts/gate-receipts.ts deploy   # fund, upload, create, extend TTL, then the five cases
node --env-file=.env.local scripts/gate-receipts.ts          # the five cases again, on the recorded contract
```

`deploy` funds the three accounts with Friendbot if they don't exist, uploads the wasm, creates the contract with `signer_key_id 1`, the signer's public key, `recipient_id acme-exchange`, `policy_id kyc-basic` and `policy_version 1`, and extends the instance and code TTL to the network maximum (3,110,399 ledgers, about 180 days). It then sends the five calls. Both forms write `docs/evidence/testnet-gate.json` and exit 1 if any case differs from what is expected. `deploy` creates a new contract each time and replaces the recorded one.

| # | Case | Expected | Result on 2026-12-14 |
|---|---|---|---|
| 1 | valid | succeeds with `Predicate(true)` | succeeded |
| 2 | the same receipt again | `Error(Contract, #10)` Replayed | failed on-chain with that error |
| 3 | `expires_at` changed after signing | host crypto error (signature) | failed on-chain with `Error(Crypto, InvalidInput)` |
| 4 | expired | `Error(Contract, #7)` Expired | failed on-chain with that error |
| 5 | receipt for the holder, sent by the other account | `Error(Contract, #8)` WrongHolder | failed on-chain with that error |

## How the refused calls get a transaction hash

Simulation refuses an invalid call, so a normal client never submits it. The script simulates a call that passes, keeps its footprint and resource fees, and attaches them to the invalid call together with a source-account authorization entry for the invalid arguments. The network accepts the transaction and the contract rejects it during execution, which leaves a failed transaction on the ledger.

- Cases 2, 4 and 5 reuse the valid call's simulation. They fail before the contract writes anything.
- Case 3 uses the simulation of the same receipt before it was altered, because the contract reads that receipt's nonce entry before it checks the signature.

For each refused case the evidence holds both the on-chain result (status and the error from the transaction's diagnostic events) and the simulation error for the same call.
