# 0001: Provider capture path

Status: **proposed** (2026-12-14). Acceptance by the zkTLS core owner: **pending** (name and date go here). Gate 4 of the week-1 plan needs it.

## Context

SOW 1 D1 asks for authorized provider HTTPS responses to be authenticated by the core and mapped into one evidence format, with service credentials kept server-side. Where the SOW says "zkTLS" for provider capture, read "enclave-attested": the evidence available today is enclave-attested TLS-session evidence, not a ZK proof (`docs/evidence/day1-checks.md`, core readiness).

What the core does today (day-1 checks):
- Attested reads of a **signed-in session** work: the SDK signs in inside its WebView, cookies or bearer go into secret slots, TEE_K reads the origin, the verifier issues claim v2.
- There is **no attested read with a server-held secret**. Sumsub signs every API request with an HMAC over a secret the SOW keeps server-side.
- The verifier **refuses holder binding**, so Gisk binds the holder in its own receipt (`gisk.receipt.v1`, `holder`).
- Every provider host accepts TLS 1.3 with AES-GCM.

## Options

| | A. Account-owner dashboard session | B. End user's own Sumsub ID session | C. Provider REST API with Gisk's credentials |
|---|---|---|---|
| Origin | `cockpit.sumsub.com`, `backoffice.shuftipro.com` | `id.sumsub.com` | `api.sumsub.com`, `api.shuftipro.com` |
| Works with today's core | yes (secret slots from the WebView) | yes, if the endpoints exist | no: needs an attested read with a server-held HMAC secret (core change) |
| Providers | both | Sumsub only | both |
| Credentials on the phone | the operator's dashboard session, in the operator's own device session only; never in Gisk logs | the end user's own session | none on the phone; secret on Gisk's server |
| Who consents | applicant through Gisk's consent record; the operator authorizes the read | the applicant directly | applicant through Gisk's consent record |
| Unknowns | the dashboards' own JSON endpoints (find with desktop dev tools on the sandbox accounts) | whether reusable-profile endpoints exist and expose the review | core design and owner |
| Ceiling | one operator sign-in per capture session (`ponytail:` batch several applicants per session as the upgrade) | | |

## Decision (proposed)

- **A for both providers in SOW 1.** It is the only path the core supports today for both providers, and it keeps provider credentials with their owner.
- **B investigated for Sumsub** once a sandbox applicant exists.
- **C filed as a core feature request**, not built. Until then the REST clients in `src/providers/` produce `capture.mode: "api"` evidence, which is recorded but never accepted by policy as verified.
- The holder is bound in Gisk's receipt, not in the claim.

## Criteria

- X9: provider credentials never reach the end user's phone and never appear in Gisk logs. Path A keeps the dashboard session in the operator's capture session; Gisk receives only the attested claim output.
- Provider terms and counsel clearance are a C48 release gate before any device capture.
- A new attested check needs a policy in the operator-signed policy bundle (core operator).

## Endpoints

Pending sandbox accounts. Record for each check: the dashboard endpoint, auth (cookie or bearer) and response paths. The check output field names must equal Gisk's `ATTRIBUTES` plus `review_answer`, `review_status`, `check_scope`, `subject_id_hash` and `reviewed_at`.

| Check | Endpoint | Auth | Response paths |
|---|---|---|---|
| `sumsub-applicant-review` | pending | pending | pending |
| `shufti-verification-status` | pending | pending | pending |

## Open questions

1. Will the core owner accept A as the SOW 1 default and own C as a feature request?
2. Are the dashboards' JSON endpoints stable enough to attest, and do the provider terms allow it (counsel)?
3. Does Sumsub's applicant-side `id.sumsub.com` expose the review result (option B)?

## Not done here

The check folders (`checks/sumsub-applicant-review`, `checks/shufti-verification-status`) belong in a zktls-core session worktree and are out of scope for this pass.
