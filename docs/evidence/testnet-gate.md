# Gisk gate on Stellar testnet: evidence (2026-12-14)

The gate contract (`contracts/gate`) is deployed on Stellar testnet. A valid Gisk-signed receipt passed. The same receipt sent a second time, a receipt altered after signing, an expired receipt and a receipt sent by the wrong holder were each refused. All five calls are transactions on the ledger: the first succeeded and the other four are recorded as failed.

| | |
|---|---|
| Network | Stellar testnet (`Test SDF Network ; September 2015`), protocol 30 |
| Contract id | [`CBY2JTHYDRO7EZXJJTCWDDPYX76OS4VHFAMQRL2ZPZTWTQVNMCWDGRTH`](https://stellar.expert/explorer/testnet/contract/CBY2JTHYDRO7EZXJJTCWDDPYX76OS4VHFAMQRL2ZPZTWTQVNMCWDGRTH) |
| Wasm hash | `9a8ca6e40f8be84e5c83a940d4d3886566dcbe7262ee79b909cc8ff69ca1f09a` |
| Constructor | signer key id `1`, recipient `acme-exchange`, policy `kyc-basic` version `1` |
| Gisk receipt signer (Ed25519 public key) | `3b8f75b13a54fc64887cf6f4742e26509e30204b672f89ba82a9e635972a950b` |
| Holder | `GCHUB2OXNBK3SFDPE6O4MND5UWIEBVT63RPZGWAXY6RFLJRKBXQZ7ZG2` |
| Other account (wrong-holder case) | `GAWQQWJP5CFIBMDDDM4OQFCVW6EPYOA32ZJEIX3PZDMOSIRO6IFTTMCT` |
| Deployer | `GBI7YK5BYIBCN44XKK7AEEMIRATQC2LDKGLDWQOVRXKNSVQHTFN5HUY7` |

## Receipt transactions

| # | Case | Expected | Result on the ledger | Transaction |
|---|---|---|---|---|
| 1 | Valid receipt | passes | **succeeded**, returned `Predicate(true)` | [`44b18b07…`](https://stellar.expert/explorer/testnet/tx/44b18b07f48d4cb926c94b51b90b87175988a7d6a438ed9b771c7096941cb3c3) |
| 2 | Replayed: the same receipt again | refused, contract error 10 `Replayed` | **failed**, `Error(Contract, #10)` | [`a4af730f…`](https://stellar.expert/explorer/testnet/tx/a4af730f317e625408263ffdf5ad247aad1367f36813b89b54c093e5ba953e63) |
| 3 | Altered: `expires_at` changed after signing | refused, signature check fails | **failed**, `Error(Crypto, InvalidInput)` | [`117ef9bb…`](https://stellar.expert/explorer/testnet/tx/117ef9bb77958bacc67408b39204d7595af0edadfb5e10433e1d3b9e1a420408) |
| 4 | Expired | refused, contract error 7 `Expired` | **failed**, `Error(Contract, #7)` | [`ef7bb233…`](https://stellar.expert/explorer/testnet/tx/ef7bb233c0fb735a3998ffa773e7a2743f64859b350388c8a5e7bf5d4d83b6af) |
| 5 | Wrong holder: a receipt for the holder, sent by the other account | refused, contract error 8 `WrongHolder` | **failed**, `Error(Contract, #8)` | [`853bf672…`](https://stellar.expert/explorer/testnet/tx/853bf672bf9142753dae7ad4cd373a51a90f63a33737d6dedc5fc6817aea5b01) |

Ledgers 6244560 to 6244564, 2026-12-14 11:07 UTC.

## Setup transactions

| Step | Transaction | Ledger |
|---|---|---|
| Upload the wasm | [`d4875bcb…`](https://stellar.expert/explorer/testnet/tx/d4875bcb1e69ad25141680399fe84e285b6d2d3d8b934c0742be5125d5cd0b85) | 6244557 |
| Create the contract (runs the constructor) | [`9f6d1995…`](https://stellar.expert/explorer/testnet/tx/9f6d19956a2a1ef47c577c8c7bbfbd0fd8d2da35e65d5f877730a4f7d74faf82) | 6244558 |
| Extend the instance and code TTL to the network maximum | [`bbd15ff0…`](https://stellar.expert/explorer/testnet/tx/bbd15ff059a1827f3b11f9eeaa3108211153422178db94d53c027147bfeb634c) | 6244559 |

The contract instance and its code are live until ledger 9354958, about 180 days after the run.

## How to read this

- **Full hashes and raw outputs** are in [`testnet-gate.json`](testnet-gate.json), written by `scripts/gate-receipts.ts`. For each case it holds the expected and actual outcome, the transaction hash and, for the refused cases, the simulation error for the same call.
- **Why the refused calls are on the ledger.** A wallet or the Stellar CLI simulates a call first and never submits one that simulation refuses. To get an on-chain record, the script sends each refused call with the footprint and fees taken from a call that passes. The network includes the transaction, the contract rejects it, and the ledger records it as failed.
- **Where the error codes come from.** The explorer link shows success or failure. The error code in the table was read from each failed transaction's diagnostic events through the testnet RPC right after it landed, and it matches the simulation error for the same call. RPC keeps that detail for a limited time, so it is saved in the JSON.
- **Cross-check.** Horizon testnet reports `successful: true` for the valid, upload, create and extend transactions and `successful: false` for cases 2 to 5 (checked 2026-12-14). The contract's on-chain executable hash equals the wasm hash above.
- **The receipts** were built and signed by the script with the same code the Gisk service uses (`src/receipt.ts`). They are test receipts with a fixed action digest, not the result of a provider check.
- **Keys.** Every account is a throwaway testnet key funded by Friendbot. No secret key or signer seed is in this folder.
- **Testnet resets.** The Stellar Development Foundation resets testnet from time to time. After a reset the contract and these transactions are gone and the run has to be repeated (`docs/testnet-gate.md`).
