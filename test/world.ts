import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { StrKey } from '@stellar/stellar-sdk';
import { ProfileStore } from '../src/profiles.ts';
import { MAPS, mapResponse } from '../src/providers/map.ts';
import { networkIdOf, publicKeyRaw } from '../src/receipt.ts';
import type { Issuer } from '../src/consent.ts';
import { attested, GATE, GATE_B } from './helpers.ts';

export const NOW = Date.parse('2026-12-08T00:00:00Z');
export const TESTNET = networkIdOf('Test SDF Network ; September 2015');

export function holderKey(): { key: KeyObject; address: string } {
  const key = generateKeyPairSync('ed25519').privateKey;
  return { key, address: StrKey.encodeEd25519PublicKey(Buffer.from(publicKeyRaw(key))) };
}

export function fixture(p: string, edit: (r: any) => void = () => {}) {
  const r = JSON.parse(readFileSync(new URL(`./fixtures/${p}.json`, import.meta.url), 'utf8'));
  edit(r);
  return r;
}

export function world(edit?: (r: any) => void) {
  const holder = holderKey();
  const signer = generateKeyPairSync('ed25519').privateKey;
  const issuer: Issuer = {
    networkId: TESTNET,
    signerKeyId: 1,
    signer,
    recipients: { 'acme-exchange': { gateContract: GATE }, 'beta-lender': { gateContract: GATE_B } },
    receiptTtlSeconds: 600,
  };
  const store = new ProfileStore({ key: randomBytes(32), environments: ['sandbox'], ttlDays: 365 });
  const profile = store.create(holder.address, 'person');
  const evidence = attested(mapResponse(MAPS.sumsub, fixture('sumsub/green', edit), { environment: 'sandbox', observedAt: '2026-12-07T12:00:00Z' }));
  if (!store.ingest(profile.id, evidence).ok) throw new Error('ingest failed');
  const keys = new Map([[1, publicKeyRaw(signer)]]);
  return { holder, issuer, store, profile, keys };
}
