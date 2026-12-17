# Gisk SOW 1: day-1 checks (2026-12-07)

These checks need no provider credentials. Re-run them with `scripts/day1-checks.sh`, which exits 1 if any fails. On 2026-12-07 every check passed (13 of 13).

## Run output

```
PASS tls13 api.sumsub.com TLS_AES_128_GCM_SHA256
PASS tls13 api.sumsub.com TLS_AES_256_GCM_SHA384
PASS tls13 cockpit.sumsub.com TLS_AES_128_GCM_SHA256
PASS tls13 cockpit.sumsub.com TLS_AES_256_GCM_SHA384
PASS tls13 id.sumsub.com TLS_AES_128_GCM_SHA256
PASS tls13 id.sumsub.com TLS_AES_256_GCM_SHA384
PASS tls13 api.shuftipro.com TLS_AES_128_GCM_SHA256
PASS tls13 api.shuftipro.com TLS_AES_256_GCM_SHA384
PASS tls13 backoffice.shuftipro.com TLS_AES_128_GCM_SHA256
PASS tls13 backoffice.shuftipro.com TLS_AES_256_GCM_SHA384
PASS sumsub unauthenticated -> 403
PASS shufti unauthenticated -> 401
PASS soroban testnet healthy "latestLedger":6125606
```

Why TLS matters: the zkTLS attester accepts only TLS 1.3 with `TLS_AES_128_GCM_SHA256` or `TLS_AES_256_GCM_SHA384` (`zktls-enclaves/tee_k/attest_session.go:119`). Every provider host accepts both suites.

The error shapes from the unauthenticated calls are saved in `test/fixtures/{sumsub,shufti}/unauthorized.json`.

## Provider facts (from public docs, read 2026-12-07)

| | Sumsub | Shufti |
|---|---|---|
| Auth | `X-App-Token`, `X-App-Access-Ts` (unix seconds, within 1 minute of server time) and `X-App-Access-Sig` = lowercase hex HMAC-SHA256(secret, ts + METHOD + path-with-query + body) | HTTP Basic (`client_id:secret_key`), or an access token valid for 1 hour and usable once |
| Environment | Set by the token: "a Sandbox token works with Sandbox data only". The response carries no environment field. | No sandbox documented; "Test IDs" exist for testing. The environment has to be recorded from the account used. |
| Result endpoint | `GET https://api.sumsub.com/resources/applicants/{applicantId}/one` (token needs **View applicants**). Fields: `id`, `externalUserId`, `createdAt`, `type` (`individual` / `company`), `levelName`, `info` (`firstName`, `lastName`, `dob`, `country`, `idDocs`), `review` (`reviewStatus`, `reviewResult.reviewAnswer` GREEN/RED, `rejectLabels`, `reviewRejectType` FINAL/RETRY, `reviewDate`, `createDate`) | `POST https://api.shuftipro.com/status` with body `{"reference": "<6-250 chars>"}`. Response fields are **not confirmed** (the docs page is truncated); confirm them from a real response. Known event values: `request.pending`, `request.unauthorized` |
| Webhooks / response auth | Webhooks carry `x-payload-digest` = HMAC (`HMAC_SHA256_HEX` default, or SHA512, or legacy SHA1, named in `X-Payload-Digest-Alg`) over the raw body. Test webhooks carry `"testMode": true`. | Responses and callbacks carry a `Signature` header = sha256(raw response + sha256(secret_key)) for accounts created after 2023-03-15. The callback URL must be registered in the back office. |
| Unauthenticated call | 403 `{"code":403,"description":"Unauthorized (cfb)"}` | 401 `{"event":"request.unauthorized"}` |

## zkTLS core readiness (zktls-core docs; zktls-enclaves `6a17e77`, 2026-11-23)

- **Works today: attested reads of a user's own signed-in session.** Single-enclave attested mode (C48) runs in production on `lon-1`. The SDK signs in inside its WebView, the session's cookies or bearer go into secret slots, TEE_K reads the origin and the verifier issues claim v2. Checks are folders in `zktls-platforms` (`upwork-org-attested` is the attested example).
- **No path for a server-held API secret.** Attested-read secrets come from the phone's WebView ("sign-in stays on the phone", detached-run decision R1). Sumsub needs a per-request HMAC signed with a secret that the SOW says stays server-side. Capturing the provider's REST API with Gisk's own credentials therefore needs a core change.
- **Holder binding is refused.** `zktls-verifier/src/policy.rs:395`: "holder binding needs the prover's holder key, which Hello does not carry yet". Gisk has to bind the holder in its own enrollment and receipts.
- **Soroban consumer (C16) is deferred** in the core. Gisk's testnet gate is Gisk's own contract that checks Gisk-signed receipts, which matches the SOW.
- **`@zktls/claim` (C15) is not published** (gated on ADR-6), and the core repos are private. A public Gisk repo cannot depend on them yet.
- **Hashed account IDs (C52, `IdHash`) are live** and can bind a provider applicant id without disclosing it. The hash is unkeyed; Sumsub applicant ids are 24 hex characters, too long to enumerate.
- **Proof mode is not end to end on main** (C21: "a real capture's proof fails"). The evidence Gisk can get today is enclave-attested TLS-session evidence, not a ZK proof.
- A new attested check needs a policy in the operator-signed policy bundle, and counsel clearance of the provider's terms (C48 gate; Upwork had both).
