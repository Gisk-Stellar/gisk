# Gisk SOW 1, Week 1: test scenarios

Scope: SOW 1 week 1 (authorized provider access, the source, profile and proof schemas, the Sumsub and Shufti capability maps, the capture-path decision) plus what the week-2 connectors build on: the field maps, the response mapping and the receipt's canonical bytes. The live zkTLS captures (week 2), encrypted profiles and consent (week 3) and the Soroban gate (week 4) get their own matrices.

Feature type: **generic, with PII**. Coverage check (`test_scenario_generator.py`, 2026-12-07): 0 failures, 1 warning, 4 info items.
- **a11y: none in week 1, on purpose.** There is no UI until week 3's consent interface, and its a11y scenarios go in that week's matrix.
- **Edge (7), error (7) and security (9) are above the generic maximums on purpose**, because this code handles identity data.
- **Cross-platform: not applicable.** Week 1 is a Node 24 service plus CLI only.

Assumptions: Sumsub sandbox and Shufti test credentials are available by day 3 (a manual prerequisite); synthetic or provider test identities only, never a real person's data; the receipt targets Soroban testnet.

Facts these scenarios rely on, verified 2026-12-07 ([evidence/day1-checks.md](evidence/day1-checks.md)):
- Sumsub signs requests with lowercase hex HMAC-SHA256 over ts + METHOD + path-with-query + body, and the timestamp must be within 1 minute. Its webhooks carry `x-payload-digest`.
- Shufti signs each response and callback with a `Signature` header = sha256(raw response + sha256hex(secret)).
- Every provider host accepts TLS 1.3 with AES-GCM, the only suites the attester takes.
- The zkTLS verifier refuses holder binding today, so Gisk binds the holder in its own receipt.

| ID | Category | Pri | Scenario | Owner |
|---|---|---|---|---|
| H1 | happy | P0 | A Sumsub sandbox applicant is fetched with a signed request, and the redacted fixture validates against the source schema | Task 3, Task 4 |
| H2 | happy | P0 | A Shufti status for a test reference is fetched with Basic auth, and its `Signature` header verifies | Task 3, Task 4 |
| H3 | happy | P0 | A built, encoded and signed receipt matches `vectors/receipt_v1.json` and verifies | Task 2 |
| E1 | edge | P0 | The Sumsub signature covers the path with its query string and the exact body bytes | Task 3 |
| E2 | edge | P1 | An applicant of `type: company` maps to a company subject, and person attributes are not mapped | Task 4 |
| E3 | edge | P0 | `reviewAnswer: RED` with `rejectLabels` and `RETRY`: the answer is `rejected` and no attribute is verified | Task 4 |
| E4 | edge | P0 | Review pending (no `reviewResult`): the answer is `pending`, not `rejected`, and no attribute is verified | Task 4 |
| E5 | edge | P2 | Unicode and long names survive redaction and schema limits | Task 1, Task 4 |
| E6 | edge | P1 | No `dob`: the attribute is absent (not `''`), so no age predicate is possible | Task 4 |
| E7 | edge | P1 | An unknown Shufti `event` maps to `unknown` without a crash | Task 4 |
| R1 | error | P0 | A 401/403 becomes a typed `AccessError` with the status and no body logged | Task 3 |
| R2 | error | P1 | A timeout becomes `AccessError('timeout')` after one attempt | Task 3 |
| R3 | error | P0 | A Shufti `Signature` that is missing or wrong rejects the response | Task 3 |
| R4 | error | P0 | A Sumsub webhook digest that mismatches, or uses an unknown or SHA1 algorithm, is rejected | Task 3 |
| R5 | error | P0 | A response that breaks the field map (type changed, path missing) errors with the path, and nothing is kept | Task 4 |
| R6 | error | P0 | Evidence without `environment` fails validation, so sandbox evidence never passes as production | Task 1 |
| R7 | error | P0 | A receipt signed by an unknown key id fails verification | Task 2 |
| M1 | empty | P1 | A fresh applicant with no `info` has zero attributes and is schema-valid | Task 4 |
| M2 | empty | P1 | A Shufti status for an unknown reference maps to `not_found` | Task 3 |
| C1 | concurrent | P1 | Parallel Sumsub calls each sign with their own fresh timestamp | Task 3 |
| C2 | concurrent | P0 | Two receipts for the same holder and recipient get distinct 32-byte nonces | Task 2 |
| X1 | security | P0 | Provider secrets come from env only and are absent from logs, errors and fixtures | Task 3, Task 4 |
| X2 | security | P0 | Redacted fixtures contain no leaf equal to any raw PII leaf | Task 4 |
| X3 | security | P0 | The receipt schema rejects raw identity values: only a predicate result or a disclosure digest | Task 1 |
| X4 | security | P0 | A `verified` profile attribute requires evidence provenance, so a submitted value can't be verified | Task 1 |
| X5 | security | P0 | Receipt bytes are domain-separated and include the network id, so a testnet receipt fails as mainnet | Task 2 |
| X6 | security | P0 | Tampering with any receipt field fails verification | Task 2 |
| X7 | security | P0 | The provider applicant id appears in evidence only as a `zktls.idhash.v1` hash | Task 4 |
| X8 | security | P1 | Signature and digest comparisons are constant-time | Task 2, Task 3 |
| X9 | security | P0 | The capture path keeps provider credentials off the phone and out of Gisk logs (manual review of the decision record) | Task 5 |
| P1 | performance | P2 | Provider API latency is measured in `access:check` (report only) | Task 3 |
