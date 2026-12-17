# Gisk SOW 1, weeks 2–4: test scenarios

Scope: private reusable profiles, holder consent, recipient-bound field and age-predicate disclosure, Gisk-signed receipts, the verifier SDK, the HTTP API with its consent page, and the Soroban gate contract. The week-1 matrix is [sow1-w1-test-scenarios.md](sow1-w1-test-scenarios.md).

Feature type: **generic, with PII**. Coverage check (`test_scenario_generator.py`, 2026-12-14): 0 failures, 0 warnings, 4 info items.
- **Happy (7), edge (7) and security (13) are above the generic maximums on purpose**: there are seven components, and they handle identity data and signatures.
- **Cross-platform: not applicable.** The consent page is plain server-rendered HTML with no script.

Assumptions (drafted without a review round):
- No live provider data exists, so profiles are fed `attested` evidence built from the synthetic fixtures. Live attested captures are held on accounts and on the capture checks.
- The holder proves control of their Stellar account by signing the consent with a SEP-53 signed message (`"Stellar Signed Message:\n"` prefix, SHA-256, Ed25519). Wallet compatibility (Freighter) is unverified.
- Profiles are kept in memory with values encrypted under AES-256-GCM. Persistence and KMS are SOW 3.

| ID | Category | Pri | Scenario | Owner |
|---|---|---|---|---|
| H4 | happy | P0 | Attested approved evidence ingests into a person profile: verified attributes with provenance, verifiedAt, expiresAt, version 1, value stored encrypted | `test/profiles.test.ts` |
| H5 | happy | P0 | Holder approves an exact-field request; the recipient gets only the asked fields, their salted digest equals the receipt's `disclosureDigest`, and the receipt verifies | `test/consent.test.ts` |
| H6 | happy | P0 | Holder approves an `age_at_least` predicate; the receipt carries `predicate: true` and no date of birth leaves Gisk | `test/consent.test.ts` |
| H7 | happy | P0 | The same verified fact is shared under two distinct challenges (two recipients): two disclosures with different digests and nonces, and no unrelated field | `test/consent.test.ts` |
| H8 | happy | P0 | SDK `createRequest`, holder consent, SDK `verifyDisclosure`: passes end to end | `test/sdk.test.ts` |
| H9 | happy | P0 | HTTP API: the recipient creates a request with its key, the holder opens the consent page and posts a signed consent, the recipient fetches the result | `test/api.test.ts` |
| H10 | happy | P0 | The gate contract accepts a valid Gisk-signed receipt for its recipient and policy when the holder authorizes the call | `contracts/gate` |
| E8 | edge | P1 | Re-ingesting an attribute from newer evidence bumps version to 2 and replaces the value | `test/profiles.test.ts` |
| E9 | edge | P0 | A verified attribute past `expiresAt` reads as expired and can't be disclosed or proved | `test/profiles.test.ts`, `test/consent.test.ts` |
| E10 | edge | P0 | API-mode (not attested) evidence ingests as pending, never verified | `test/profiles.test.ts` |
| E11 | edge | P0 | Company evidence into a person profile is rejected; person and company records stay separate | `test/profiles.test.ts` |
| E12 | edge | P0 | Age boundaries: a birthday today passes, the day before fails, a 29 February birthday passes on 1 March in a non-leap year | `test/consent.test.ts` |
| E13 | edge | P1 | An under-age holder yields `predicate: false`; the gate rejects it as `Denied` | `test/consent.test.ts`, `contracts/gate` |
| E14 | edge | P0 | The Rust gate rebuilds `vectors/receipt_v1.json` `messageHex` from `receipt.to_xdr` (cross-language bytes) | `contracts/gate` |
| R8 | error | P1 | Schema-invalid evidence is rejected with no partial write | `test/profiles.test.ts` |
| R9 | error | P0 | An expired request or unknown recipient is rejected before any value is decrypted | `test/consent.test.ts` |
| R10 | error | P1 | The SDK returns a typed failure reason for malformed packages instead of throwing | `test/sdk.test.ts` |
| R11 | error | P1 | The API returns 400 with error paths but no values for malformed JSON or schema-invalid requests | `test/api.test.ts` |
| M3 | empty | P1 | A new profile has no attributes; a disclosure request against it is rejected `not_verified` | `test/consent.test.ts` |
| M4 | empty | P2 | An unknown request id returns 404 on every request route | `test/api.test.ts` |
| C3 | concurrent | P0 | Two consents posted for the same request: exactly one disclosure is issued, the other gets 409 | `test/api.test.ts` |
| C4 | concurrent | P1 | Two receipts for the same holder with distinct nonces both pass the gate; each nonce passes once | `contracts/gate` |
| A1 | a11y | P1 | The consent page has `lang`, one `h1`, the shared items as a text list, and labelled controls | `test/api.test.ts` |
| A2 | a11y | P1 | The consent page works by keyboard alone: native form and buttons, no script | `test/api.test.ts` |
| A3 | a11y | P2 | The consent page states recipient, policy and expiry in text, not colour; no auto-refresh or motion | `test/api.test.ts` |
| X10 | security | P0 | A user-submitted value has status `submitted`, is never verified and never disclosed | `test/profiles.test.ts`, `test/consent.test.ts` |
| X11 | security | P0 | Evidence whose subject hash differs from the profile's bound subject for that provider is rejected | `test/profiles.test.ts` |
| X12 | security | P0 | Sandbox evidence is rejected by a store configured for production | `test/profiles.test.ts` |
| X13 | security | P0 | Store state holds ciphertext only; tampered or swapped ciphertext fails to decrypt (AAD binds profile, name and version) | `test/profiles.test.ts` |
| X14 | security | P0 | Consent for request A can't authorize request B with an extra (unapproved) field | `test/consent.test.ts` |
| X15 | security | P0 | A request for another holder, or a consent signed by a key other than the holder's, is rejected (wrong subject) | `test/consent.test.ts` |
| X16 | security | P0 | Requests for submitted, pending or expired fields are rejected | `test/consent.test.ts` |
| X17 | security | P0 | Receipts, API errors and logs carry no raw identity value or secret | `test/consent.test.ts`, `test/api.test.ts` |
| X18 | security | P1 | The disclosure digest is salted: the same value under two challenges gives different digests | `test/consent.test.ts` |
| X19 | security | P0 | The SDK rejects altered values, wrong holder, wrong recipient or policy, wrong challenge, expired and replayed receipts | `test/sdk.test.ts` |
| X20 | security | P0 | A missing or wrong recipient key gets 401; a recipient can't read another recipient's request or result | `test/api.test.ts` |
| X21 | security | P1 | The consent page HTML-escapes every interpolated value | `test/api.test.ts` |
| X22 | security | P0 | The gate rejects altered (signature), expired, wrong-holder, replayed, wrong-network, wrong-gate, wrong-recipient, wrong-policy and unknown-key receipts | `contracts/gate` |
| P2 | performance | P1 | Proof latency (consent check, disclosure, receipt signing, SDK verify) measured p50/p95 by `scripts/latency.ts` | `scripts/latency.ts` |
| P3 | performance | P2 | Capture latency from `access:check` against live provider accounts (manual, held until accounts exist) | `scripts/access-check.ts` |
