import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import { kindOf, type AttributeName, type SubjectKind } from './attributes.ts';
import { validate, type Env, type ProfileAttribute, type Provider, type SourceEvidence } from './validate.ts';

export interface Profile {
  id: string;
  holder: string;
  kind: SubjectKind;
  subjects: Partial<Record<Provider, string>>;
  attributes: Partial<Record<AttributeName, ProfileAttribute>>;
}
export type IngestFailure = 'invalid_evidence' | 'environment' | 'wrong_kind' | 'wrong_subject';
type Status = Pick<ProfileAttribute, 'status' | 'provenance' | 'verifiedAt' | 'expiresAt'>;
type Sealed = { attr: ProfileAttribute; blob: string };

const DAY_MS = 86_400_000;
const aad = (profileId: string, name: string, version: number) => Buffer.from(`${profileId}|${name}|${version}`);
const fail = (reason: IngestFailure) => ({ ok: false as const, reason });

// ponytail: in-memory state and one vault key; persistence and per-tenant KMS keys are SOW 3.
export class ProfileStore {
  profiles: Record<string, Profile> = {};
  vault: Record<string, string> = {};
  #key: Buffer;
  #environments: Env[];
  #ttlDays: number;

  constructor(o: { key: Buffer; environments: Env[]; ttlDays: number }) {
    if (o.key.length !== 32) throw new Error('vault key must be 32 bytes');
    this.#key = o.key;
    this.#environments = o.environments;
    this.#ttlDays = o.ttlDays;
  }

  create(holder: string, kind: SubjectKind): Profile {
    if (!StrKey.isValidEd25519PublicKey(holder)) throw new Error('invalid holder');
    if (this.profileFor(holder, kind)) throw new Error('profile exists');
    const p: Profile = { id: randomUUID(), holder, kind, subjects: {}, attributes: {} };
    this.profiles[p.id] = p;
    return p;
  }

  profileFor(holder: string, kind: SubjectKind): Profile | undefined {
    return Object.values(this.profiles).find((p) => p.holder === holder && p.kind === kind);
  }

  ingest(profileId: string, e: SourceEvidence): { ok: true; evidenceId: string } | { ok: false; reason: IngestFailure } {
    const p = this.#profile(profileId);
    if (!validate('gisk.source.v1', e).ok) return fail('invalid_evidence');
    if (!this.#environments.includes(e.environment)) return fail('environment');
    if (e.subject.kind !== p.kind) return fail('wrong_kind');
    const bound = p.subjects[e.provider];
    if (bound && bound !== e.subject.providerIdHash) return fail('wrong_subject');

    const evidenceId = createHash('sha256').update(JSON.stringify(e)).digest('hex');
    const provenance = { evidenceId, provider: e.provider, scope: e.check.scope, observedAt: e.observedAt };
    const verifiedAt = new Date(e.check.reviewedAt ?? e.observedAt).toISOString();
    const verified: Status = { status: 'verified', provenance, verifiedAt, expiresAt: new Date(Date.parse(verifiedAt) + this.#ttlDays * DAY_MS).toISOString() };
    const pending: Status = { status: 'pending', provenance, verifiedAt: null, expiresAt: null };
    const attested = e.capture.mode === 'attested';
    const sealed = e.attributes.map((a) => this.#seal(p, a.name, a.value, a.verified && attested ? verified : pending));
    if (!sealed.every((s) => validate('gisk.profile-attribute.v1', s.attr).ok)) return fail('invalid_evidence');

    for (const s of sealed) this.#commit(p, s);
    p.subjects[e.provider] = e.subject.providerIdHash;
    return { ok: true, evidenceId };
  }

  submit(profileId: string, name: AttributeName, value: string): ProfileAttribute {
    const p = this.#profile(profileId);
    if (kindOf(name) !== p.kind) throw new Error('wrong_kind');
    if (value.length === 0 || value.length > 512) throw new Error('invalid value');
    const s = this.#seal(p, name, value, { status: 'submitted', provenance: null, verifiedAt: null, expiresAt: null });
    this.#commit(p, s);
    return s.attr;
  }

  attributes(profileId: string, now: number): ProfileAttribute[] {
    return Object.values(this.#profile(profileId).attributes).map((a) => effective(a, now));
  }

  reveal(profileId: string, name: AttributeName, now: number): string | null {
    const p = this.#profile(profileId);
    const a = p.attributes[name];
    if (!a || effective(a, now).status !== 'verified') return null;
    return this.#open(this.vault[a.valueRef]!, aad(p.id, name, a.version));
  }

  #profile(id: string): Profile {
    const p = this.profiles[id];
    if (!p) throw new Error('unknown profile');
    return p;
  }

  #seal(p: Profile, name: AttributeName, value: string, status: Status): Sealed {
    const version = (p.attributes[name]?.version ?? 0) + 1;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv).setAAD(aad(p.id, name, version));
    const ct = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const blob = Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
    const valueRef = `vault:${randomBytes(16).toString('base64url')}`;
    return { attr: { profileId: p.id, subjectKind: p.kind, name, version, valueRef, ...status }, blob };
  }

  #commit(p: Profile, s: Sealed): void {
    const old = p.attributes[s.attr.name];
    if (old) delete this.vault[old.valueRef];
    this.vault[s.attr.valueRef] = s.blob;
    p.attributes[s.attr.name] = s.attr;
  }

  #open(blob: string, additional: Buffer): string {
    const b = Buffer.from(blob, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.#key, b.subarray(0, 12)).setAAD(additional);
    decipher.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]).toString('utf8');
  }
}

function effective(a: ProfileAttribute, now: number): ProfileAttribute {
  if (a.status === 'verified' && Date.parse(a.expiresAt!) <= now) return { ...a, status: 'expired' };
  return a;
}
