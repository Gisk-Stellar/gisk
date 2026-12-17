# Gisk

Private verification foundation (SCF InstaWards SOW 1): Sumsub and Shufti connectors, one evidence format, private reusable profiles, recipient-bound disclosure, Gisk-signed decision receipts and a Soroban testnet gate. Status and held items: `docs/foundation-acceptance-report.md`.

Requires Node 24.13+ and, for the contract, Rust with the `wasm32v1-none` target. Building the contract wasm also needs Stellar CLI 30+ (`docs/testnet-gate.md`).

```sh
npm install
npm test                      # node --test
npm run typecheck             # tsc --noEmit
npm run lint                  # tsc with unused-code checks
(cd contracts/gate && cargo test)
```

| Path | What |
|---|---|
| `schemas/` | `gisk.source.v1`, `gisk.profile-attribute.v1`, `gisk.disclosure-request.v1`, `gisk.receipt.v1` |
| `src/providers/` | Sumsub and Shufti clients, field maps, evidence mapping |
| `src/profiles.ts` | encrypted profile store |
| `src/consent.ts` | holder consent (SEP-53), field and age disclosure, receipts |
| `src/sdk.ts`, `src/api.ts` | verifier SDK, HTTP API and consent page (`docs/sdk.md`) |
| `contracts/gate` | Soroban gate contract, deployed on testnet (`docs/testnet-gate.md`, `docs/evidence/testnet-gate.md`) |
| `vectors/` | receipt byte vectors shared by TypeScript and Rust |

Scripts: `npm run access:check` (live provider access), `node scripts/redact-fixtures.ts`, `node scripts/latency.ts`, `node scripts/demo.ts` (writes `docs/evidence/proof-examples.json`), `node --env-file=.env.local scripts/gate-receipts.ts [deploy]` (testnet writes: deploys the gate and sends the valid and refused receipts, writes `docs/evidence/testnet-gate.json`), `node scripts/write-vectors.ts`.

Provider credentials, testnet keys and the receipt signer seed come from the environment only (see `.env.example`; put real values in the gitignored `.env.local`).

Apache-2.0 (see `LICENSE`).
