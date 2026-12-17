import type { SourceEvidence, ProfileAttribute, DisclosureRequest, UnsignedReceipt } from '../src/validate.ts';

export const HOLDER = 'GABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEJXA';
export const OTHER_HOLDER = 'GACAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAJJHP';
export const GATE = 'CABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGCK3';
export const hex = (byte: string) => byte.repeat(32);

export function goodEvidence(): SourceEvidence {
  return {
    schema: 'gisk.source.v1',
    provider: 'sumsub',
    environment: 'sandbox',
    capture: { mode: 'api' },
    subject: { kind: 'person', providerIdHash: hex('ab') },
    check: {
      scope: 'basic-kyc-level',
      providerStatus: 'completed',
      answer: 'approved',
      rejectLabels: [],
      retryAllowed: null,
      reviewedAt: '2026-12-01T10:00:00Z',
      providerCreatedAt: '2026-12-01T09:00:00Z',
    },
    attributes: [{ name: 'given_name', value: 'Ada', verified: true }],
    observedAt: '2026-12-07T12:00:00Z',
  };
}

export function goodProfileAttribute(): ProfileAttribute {
  return {
    profileId: '6f1c2b8e-4d3a-4b5c-9e7f-0a1b2c3d4e5f',
    subjectKind: 'person',
    name: 'date_of_birth',
    status: 'verified',
    version: 1,
    valueRef: 'vault:0123456789abcdef',
    provenance: { evidenceId: hex('cd'), provider: 'sumsub', scope: 'basic-kyc-level', observedAt: '2026-12-07T12:00:00Z' },
    verifiedAt: '2026-12-07T12:00:00Z',
    expiresAt: '2027-12-07T12:00:00Z',
  };
}

export function goodRequest(): DisclosureRequest {
  return {
    recipientId: 'acme-exchange',
    policyId: 'kyc-basic',
    policyVersion: 1,
    challenge: hex('11'),
    holder: HOLDER,
    ask: { predicate: { kind: 'age_at_least', years: 18 } },
    expiresAt: '2026-12-07T12:10:00Z',
  };
}

export function goodReceipt(): UnsignedReceipt {
  return {
    version: 1,
    networkId: hex('22'),
    gateContract: GATE,
    recipientId: 'acme-exchange',
    policyId: 'kyc-basic',
    policyVersion: 1,
    result: { predicate: true },
    holder: HOLDER,
    actionDigest: hex('33'),
    nonce: hex('44'),
    observedAt: 1796644800,
    expiresAt: 1796645400,
    signerKeyId: 1,
  };
}

export function attested(e: SourceEvidence): SourceEvidence {
  return { ...e, capture: { mode: 'attested', checkId: 'sumsub-applicant-review', checkVersion: '0.1.0', claimDigest: hex('c1') } };
}

export const GATE_B = 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526';
