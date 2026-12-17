import { writeFileSync } from 'node:fs';
import { keyFromSeed, networkIdOf, publicKeyRaw, receiptMessage, signReceipt } from '../src/receipt.ts';
import type { UnsignedReceipt } from '../src/validate.ts';

const seedHex = '01'.repeat(32);
const receipt: UnsignedReceipt = {
  version: 1,
  networkId: networkIdOf('Test SDF Network ; September 2015'),
  gateContract: 'CABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGCK3',
  recipientId: 'acme-exchange',
  policyId: 'kyc-basic',
  policyVersion: 1,
  result: { predicate: true },
  holder: 'GABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEJXA',
  actionDigest: '33'.repeat(32),
  nonce: '44'.repeat(32),
  observedAt: 1796644800,
  expiresAt: 1796645400,
  signerKeyId: 1,
};

const key = keyFromSeed(seedHex);

function write(file: string, r: UnsignedReceipt) {
  const signed = signReceipt(r, key);
  const vector = {
    seedHex,
    publicKeyHex: Buffer.from(publicKeyRaw(key)).toString('hex'),
    receipt: signed,
    messageHex: receiptMessage(r).toString('hex'),
    signatureHex: signed.signature,
  };
  writeFileSync(new URL(`../vectors/${file}`, import.meta.url), JSON.stringify(vector, null, 2) + '\n');
}

write('receipt_v1.json', receipt);
write('receipt_v1_disclosure.json', { ...receipt, result: { disclosureDigest: 'dd'.repeat(32) }, nonce: '45'.repeat(32) });
