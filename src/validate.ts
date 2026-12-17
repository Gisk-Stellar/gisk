import { readFileSync } from 'node:fs';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type { ValidateFunction } from 'ajv';
import type { AttributeName, SubjectKind } from './attributes.ts';

export type SchemaId = 'gisk.source.v1' | 'gisk.profile-attribute.v1' | 'gisk.disclosure-request.v1' | 'gisk.receipt.v1';
export type Provider = 'sumsub' | 'shufti';
export type Env = 'sandbox' | 'production';
export type Answer = 'approved' | 'rejected' | 'pending' | 'unknown';

export interface SourceEvidence {
  schema: 'gisk.source.v1';
  provider: Provider;
  environment: Env;
  capture: { mode: 'api' } | { mode: 'attested'; checkId: string; checkVersion: string; claimDigest: string };
  subject: { kind: SubjectKind; providerIdHash: string };
  check: {
    scope: string | null;
    providerStatus: string | null;
    answer: Answer;
    rejectLabels: string[];
    retryAllowed: boolean | null;
    reviewedAt: string | null;
    providerCreatedAt: string | null;
  };
  attributes: { name: AttributeName; value: string; verified: boolean }[];
  observedAt: string;
}

export interface ProfileAttribute {
  profileId: string;
  subjectKind: SubjectKind;
  name: AttributeName;
  status: 'verified' | 'pending' | 'submitted' | 'expired' | 'conflict';
  version: number;
  valueRef: string;
  provenance: { evidenceId: string; provider: Provider; scope: string | null; observedAt: string } | null;
  verifiedAt: string | null;
  expiresAt: string | null;
}

export type Ask = { fields: AttributeName[] } | { predicate: { kind: 'age_at_least'; years: number } };

export interface DisclosureRequest {
  recipientId: string;
  policyId: string;
  policyVersion: number;
  challenge: string;
  holder: string;
  ask: Ask;
  expiresAt: string;
}

export interface Receipt {
  version: 1;
  networkId: string;
  gateContract: string;
  recipientId: string;
  policyId: string;
  policyVersion: number;
  result: { predicate: boolean } | { disclosureDigest: string };
  holder: string;
  actionDigest: string;
  nonce: string;
  observedAt: number;
  expiresAt: number;
  signerKeyId: number;
  signature: string;
}
export type UnsignedReceipt = Omit<Receipt, 'signature'>;

const FILES: Record<SchemaId, string> = {
  'gisk.source.v1': 'source.v1.json',
  'gisk.profile-attribute.v1': 'profile-attribute.v1.json',
  'gisk.disclosure-request.v1': 'disclosure-request.v1.json',
  'gisk.receipt.v1': 'receipt.v1.json',
};

const ajv = new Ajv2020Module.default({ allErrors: true, strict: true });
addFormatsModule.default(ajv);

const validators = Object.fromEntries(
  Object.entries(FILES).map(([id, file]) => [id, ajv.compile(JSON.parse(readFileSync(new URL(`../schemas/${file}`, import.meta.url), 'utf8')))]),
) as Record<SchemaId, ValidateFunction>;

export function validate(id: SchemaId, doc: unknown): { ok: true } | { ok: false; errors: string[] } {
  const v = validators[id];
  if (v(doc)) return { ok: true };
  return { ok: false, errors: (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`) };
}
