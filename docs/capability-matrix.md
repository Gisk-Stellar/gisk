# Provider capability matrix (SOW 1)

Status 2026-12-14: built from the providers' public docs and synthetic fixtures (`test/fixtures/{sumsub,shufti}/*.json`). **No live response has been seen yet** (no Sumsub or Shufti account exists). Every path marked *docs* must be confirmed against a redacted live response (`npm run access:check`, then `node scripts/redact-fixtures.ts`) before week 2 closes.

The maps are `src/providers/sumsub.map.json` and `src/providers/shufti.map.json`; `src/providers/map.ts` turns a response into one `gisk.source.v1` evidence document (`schemas/source.v1.json`).

Account details to fill in when access exists: Sumsub sandbox `levelName` in use: **pending**. Shufti services in use: **pending** (week 1 assumes `document` + `face`).

## Evidence fields

| Field | Sumsub | Shufti | Notes |
|---|---|---|---|
| Subject id | supported: `id` (24-char applicant id) → `subject.providerIdHash` = `zktls.idhash.v1("sumsub", id)` | supported: `reference` → `zktls.idhash.v1("shufti", reference)` | The raw id never leaves the mapper (test: `the raw applicant id never appears in the output`). |
| Subject kind | supported: `type` (`individual` → person, `company` → company); any other value is a `MapError` | person only (default) | Shufti KYB is out of SOW 1 scope. |
| Check scope | supported: `review.levelName` (*docs*; older payloads carried a top-level `levelName`) | derived: the keys of `verification_result`, sorted and joined with `+` (e.g. `document+face`); `null` while pending | Scope is `null` when the response has none, never invented. |
| Environment | not in the response: set by the token ("a Sandbox token works with Sandbox data only"); recorded from `SUMSUB_ENV` | not in the response; recorded from `SHUFTI_ENV` | `environment` is required by the schema, so sandbox evidence can't pass as production (test R6). |
| Status | supported: `review.reviewStatus` (`init`, `pending`, `onHold`, `completed`, ...) | supported: `event` | Kept as `check.providerStatus`. |
| Answer | `review.reviewResult.reviewAnswer`: `GREEN` → approved, `RED` → rejected, **only when `reviewStatus` is `completed`**; GREEN while `onHold` is pending | `event`: `verification.accepted` → approved, `verification.declined` → rejected; `request.pending`, `request.received`, `review.pending` → pending | No answer → `pending`; an answer outside the map → `unknown`. |
| Reject reasons | supported: `review.reviewResult.rejectLabels[]`; retry from `reviewRejectType` (`RETRY` → true, `FINAL` → false) | supported: `declined_codes[]`; retry unsupported (`null`) | `declined_reason` is free text that can name the person, so it is not mapped or kept. |
| Created time | supported: `createdAt` (`YYYY-MM-DD hh:mm:ss`, GMT) → ISO 8601 | unsupported: not in the status response | Normalized to ISO; an unparseable date is a `MapError`. |
| Reviewed time | supported: `review.reviewDate` (`YYYY-MM-DD hh:mm:ss+0000`) | unsupported: not in the status response | |
| Observed time | Gisk clock at capture (`observedAt`) | same | |

## Attributes

`verified` is true only when the answer is `approved` **and** the map marks the field `verifiedWhenApproved` (and, for Shufti, the field's own `verification_result` flag is `1`).

| Attribute | Sumsub path | verified when approved | Shufti path | verified when approved |
|---|---|---|---|---|
| given_name | `info.firstName` | yes | `verification_data.document.name.first_name` | when `verification_result.document.name` = 1 |
| family_name | `info.lastName` | yes | `verification_data.document.name.last_name` | when `verification_result.document.name` = 1 |
| full_name | unsupported: returned as parts; Gisk does not compose a verified full name | | unsupported: only returned when the request sends it | |
| date_of_birth | `info.dob` (`YYYY-MM-DD`) | yes | `verification_data.document.dob` | when `verification_result.document.dob` = 1 |
| nationality | `info.nationality` | yes | unsupported: not documented for the status response | |
| residence_country | `info.country` | **no**: whether this is residence or document country must be confirmed on live data | unsupported: top-level `country` echoes the merchant's request | |
| document_type | `info.idDocs[0].idDocType` | yes | `verification_data.document.selected_type[0]` | when `verification_result.document.selected_type` = 1 |
| document_country | `info.idDocs[0].country` | yes | unsupported: issuing-country path undocumented | |
| company_name | `info.companyInfo.companyName` | yes | unsupported: Shufti KYB not in SOW 1 scope | |
| registration_number | `info.companyInfo.registrationNumber` | yes | unsupported: as above | |
| incorporation_country | `info.companyInfo.country` | yes | unsupported: as above | |

KYB responses list beneficiaries and directors under `info.companyInfo.beneficiaries[].beneficiaryInfo` (names, emails). None of it is mapped or kept by redaction (test: `company fixture keeps no beneficiary name`).

## Access, authenticity and transport

| | Sumsub | Shufti |
|---|---|---|
| API auth | `X-App-Token`, `X-App-Access-Ts` (unix **seconds**), `X-App-Access-Sig` = hex HMAC-SHA256(secret, ts + METHOD + path-with-query + body). `src/providers/sumsub.ts` | HTTP Basic `client_id:secret_key`. `src/providers/shufti.ts` |
| Response auth | none (TLS only) | `Signature` header = sha256(raw body + sha256hex(secret)), verified over the **raw bytes** on every response except 401/403 |
| Webhook auth | `x-payload-digest` HMAC over the raw body; `HMAC_SHA256_HEX` and `HMAC_SHA512_HEX` accepted, SHA1 and anything else refused | same `Signature` scheme as responses |
| Unknown subject | 404 → `AccessError('not_found')` | `request.invalid` with `error.key = "reference"` → `{ found: false }` (*docs*; synthetic fixture until the live probe) |
| TLS (attester needs TLS 1.3 + AES-GCM) | `api`, `cockpit`, `id.sumsub.com`: pass (day-1 checks) | `api`, `backoffice.shuftipro.com`: pass |
| Capture path | dashboard session of the account owner (`cockpit.sumsub.com`), enclave-attested: see `docs/decisions/0001-capture-path.md` | dashboard session (`backoffice.shuftipro.com`), enclave-attested: same record |
| Credentials | env only (`SUMSUB_*`), never logged; errors carry provider, kind, status and correlation id only | env only (`SHUFTI_*`) |

## Sandbox data

Every evidence document carries `environment`. Sumsub sandbox tokens only see sandbox applicants and Sumsub test webhooks carry `"testMode": true`. Shufti has no documented sandbox; test verifications use Shufti's Test IDs and are recorded as `sandbox` from `SHUFTI_ENV`. Policy (week 3) refuses `capture.mode: "api"` evidence and sandbox evidence for production decisions.
