# Adding a provider connector

A connector turns one provider's check result into `gisk.source.v1` evidence (`schemas/source.v1.json`). Recipients never see provider shapes, so adding a provider changes nothing on their side. Sumsub and Shufti are the two worked examples; their maps are in `src/providers/*.map.json` and the matrix is `docs/capability-matrix.md`.

## 1. Access client: `src/providers/<provider>.ts`

- Credentials come from env only. Add a `load<Provider>Config` to `src/providers/config.ts` that throws `missing <VAR>` and never echoes a value.
- One attempt per call through `fetchOnce` (`src/providers/errors.ts`): 10 s timeout, failures become `AccessError(provider, kind, status, correlationId)`. Never put a response body, header value or identity field in an error or a log.
- If the provider signs responses or webhooks, verify over the **raw bytes** with `safeEqualHex` (constant time). Re-serialized JSON does not match the provider's bytes.
- Validate ids before building a URL (`^[a-z0-9]{1,64}$` for Sumsub).
- Tests: signature vectors computed independently (`openssl dgst`), 401/403 → `unauthorized` without the body, timeout after one attempt, missing or wrong response signature rejected.

## 2. Field map: `src/providers/<provider>.map.json`

The `ProviderMap` type is in `src/providers/map.ts`. Fill every part:

| Part | Rule |
|---|---|
| `subject.idPath` | The provider's subject id. It is hashed with `zktls.idhash.v1` (prefix = provider name, which must match `^[a-z0-9][a-z0-9-]{0,31}$`) and never stored raw. |
| `subject.kindPath` / `kindMap` | Map provider types to `person` or `company`; an unmapped value is an error, never a guess. |
| `check.statusPath`, `completedStatuses` | Only a completed status lets an answer count. |
| `check.answerMap` | Map only explicit approvals to `approved` and explicit rejections to `rejected`. In-progress events map to `pending`; anything else becomes `unknown`. |
| `check.scopePath` | The level, service or check set. A string is kept; an object becomes its sorted keys joined by `+`. |
| `attributes[]` | One entry per supported Gisk attribute (`src/attributes.ts`), with `verifiedWhenApproved`. Add `resultPath` when the provider reports per-field verification (the value there must be `1`). Leave `verifiedWhenApproved: false` for any field whose meaning is unconfirmed. |
| `unsupported[]` | Every Gisk attribute the provider can't supply, with a reason. The test `every map attribute name is in ATTRIBUTES and every unsupported has a reason` fails until all are covered. |
| `keepPaths` | Allowlist of **non-PII** paths kept by redaction (status, review answers, country codes, document type, timestamps). Everything else is replaced. Nested related parties (directors, beneficiaries) stay out. |

Then add the provider to `MAPS` in `src/providers/map.ts` and to the `provider` enums in `schemas/source.v1.json` and `schemas/profile-attribute.v1.json`.

## 3. Evidence tests (copy `test/map.test.ts`)

Required per provider:
- approved maps to verified fields; rejected and pending map to nothing verified;
- approved-but-not-completed is `pending`; an unrecognized answer is `unknown`;
- a type change at a mapped path throws `MapError` with the path;
- the raw subject id never appears in the output;
- redaction leaves no raw PII leaf (`test/redact.test.ts`), including nested related parties.

## 4. Live access and capture

1. `npm run access:check` with sandbox or test credentials saves raw responses to `.local/raw/` (gitignored).
2. `node scripts/redact-fixtures.ts` writes `test/fixtures/<provider>/*.redacted.json`. **Read every file by eye** before keeping it. The test `every redacted real fixture maps cleanly` then runs on it.
3. Record the environment the account is in. Evidence without `environment` fails the schema, and a production profile store refuses sandbox evidence.
4. For verified evidence, the capture must be enclave-attested (decision `docs/decisions/0001-capture-path.md`). Plain API reads are stored as `pending` and are never disclosed.

## 5. Acceptance checklist

- [ ] access test, signature vectors, error mapping
- [ ] map with every attribute supported or unsupported (with reason)
- [ ] evidence and redaction tests green on synthetic fixtures
- [ ] one redacted live response mapped cleanly
- [ ] capability matrix row per evidence field
- [ ] counsel clearance of the provider's terms before any attested capture
