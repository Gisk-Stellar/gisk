// Testnet writes. Sends one valid receipt and four refused ones (replayed, altered, expired, wrong holder) to the gate
// contract and records every transaction in docs/evidence/testnet-gate.json. `deploy` first uploads and creates the
// contract and extends its TTL; without it the contract recorded in the evidence file is reused.
// Run: node --env-file=.env.local scripts/gate-receipts.ts [deploy]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Address, BASE_FEE, Contract, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr, type Transaction } from '@stellar/stellar-sdk';
import { keyFromSeed, networkIdOf, newNonce, publicKeyRaw, receiptScVal, signReceipt } from '../src/receipt.ts';
import type { Receipt, UnsignedReceipt } from '../src/validate.ts';

const RPC = 'https://soroban-testnet.stellar.org';
const EXPLORER = 'https://stellar.expert/explorer/testnet';
// The network's max_entry_ttl (3,110,400 ledgers, about 180 days) minus one.
const MAX_TTL = 3_110_399;
const POLICY = { signerKeyId: 1, recipientId: 'acme-exchange', policyId: 'kyc-basic', policyVersion: 1 };
const evidencePath = new URL('../docs/evidence/testnet-gate.json', import.meta.url);

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}
const seed = env('GISK_SIGNER_SEED');
const signerKey = keyFromSeed(seed);
const [deployer, holder, other] = ['DEPLOYER', 'HOLDER', 'OTHER'].map((n) => Keypair.fromSecret(env(`GISK_${n}_SECRET`)));

const server = new rpc.Server(RPC);
const { passphrase } = await server.getNetwork();
if (passphrase !== Networks.TESTNET) throw new Error(`refusing non-testnet network: ${passphrase}`);

const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const txRef = (t: { txHash: string; ledger: number }) => ({ tx: t.txHash, ledger: t.ledger, link: `${EXPLORER}/tx/${t.txHash}` });

function save<T>(doc: T): T {
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  if (/S[A-Z2-7]{55}/.test(text) || text.includes(seed)) throw new Error('evidence contains a secret');
  writeFileSync(evidencePath, text);
  return doc;
}

async function build(source: Keypair, op: xdr.Operation, data?: xdr.SorobanTransactionData) {
  const builder = new TransactionBuilder(await server.getAccount(source.publicKey()), { fee: BASE_FEE, networkPassphrase: passphrase }).addOperation(op).setTimeout(60);
  return (data ? builder.setSorobanData(data) : builder).build();
}

async function send(tx: Transaction, signer: Keypair) {
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== 'PENDING') throw new Error(`send ${sent.status} ${sent.hash}: ${JSON.stringify(sent.errorResult?.toJson())}`);
  const got = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new Error(`tx ${sent.hash} not found after 60 s`);
  return got;
}

async function sendOk(source: Keypair, op: xdr.Operation, data?: xdr.SorobanTransactionData) {
  const got = await send(await server.prepareTransaction(await build(source, op, data)), source);
  if (got.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`tx ${got.txHash} failed`);
  return got;
}

async function fund(account: Keypair) {
  const exists = await server.getAccount(account.publicKey()).then(() => true, () => false);
  if (!exists) await server.fundAddress(account.publicKey());
}

async function deploy() {
  for (const account of [deployer, holder, other]) await fund(account);
  const wasm = readFileSync(new URL('../contracts/gate/target/wasm32v1-none/release/gisk_gate.wasm', import.meta.url));
  const wasmHash = createHash('sha256').update(wasm).digest();
  const signer = Buffer.from(publicKeyRaw(signerKey));
  const upload = await sendOk(deployer, Operation.uploadContractWasm({ wasm }));
  const create = await sendOk(deployer, Operation.createCustomContract({
    address: Address.fromString(deployer.publicKey()),
    wasmHash,
    constructorArgs: [u32(POLICY.signerKeyId), xdr.ScVal.scvBytes(signer), xdr.ScVal.scvString(POLICY.recipientId), xdr.ScVal.scvString(POLICY.policyId), u32(POLICY.policyVersion)],
  }));
  const contractId = Address.fromScVal(create.returnValue!).toString();
  const entries = [new Contract(contractId).getFootprint(), xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }))];
  const extend = await sendOk(deployer, Operation.extendFootprintTtl({ extendTo: MAX_TTL }), new SorobanDataBuilder().setReadOnly(entries).build());
  const [instance, code] = await Promise.all(entries.map(async (key) => (await server.getLedgerEntry(key)).liveUntilLedgerSeq));
  return {
    network: passphrase,
    rpc: RPC,
    contractId,
    contractLink: `${EXPLORER}/contract/${contractId}`,
    wasmHash: wasmHash.toString('hex'),
    constructorArgs: { ...POLICY, signer: signer.toString('hex') },
    accounts: { deployer: deployer.publicKey(), holder: holder.publicKey(), other: other.publicKey() },
    upload: txRef(upload),
    deploy: txRef(create),
    extendTtl: { ...txRef(extend), liveUntilLedger: { instance, code } },
  };
}

const evidence = process.argv[2] === 'deploy' ? save(await deploy()) : JSON.parse(readFileSync(evidencePath, 'utf8'));
const gate: string = evidence.contractId;
const now = Math.floor(Date.now() / 1000);

const receipt = (over: Partial<UnsignedReceipt> = {}) => signReceipt({
  version: 1,
  networkId: networkIdOf(passphrase),
  gateContract: gate,
  ...POLICY,
  result: { predicate: true },
  holder: holder.publicKey(),
  actionDigest: '33'.repeat(32),
  nonce: newNonce(),
  observedAt: now,
  expiresAt: now + 3600,
  ...over,
}, signerKey);

const args = (caller: Keypair, r: Receipt) => [Address.fromString(caller.publicKey()).toScVal(), bytes(r.actionDigest), receiptScVal(r), bytes(r.signature)];
const call = (argv: xdr.ScVal[], auth?: xdr.SorobanAuthorizationEntry[]) => Operation.invokeContractFunction({ contract: gate, function: 'gate', args: argv, auth });
const simulate = async (source: Keypair, argv: xdr.ScVal[]) => server.simulateTransaction(await build(source, call(argv)));

const sourceAuth = (argv: xdr.ScVal[]) => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(gate).toScAddress(), functionName: 'gate', args: argv }),
    ),
    subInvocations: [],
  }),
});

async function resources(source: Keypair, argv: xdr.ScVal[]) {
  const sim = await simulate(source, argv);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`a valid receipt was refused: ${sim.error}`);
  return sim;
}

function diagnosticError(events: xdr.DiagnosticEvent[] = []) {
  const topics = events.map((e) => e.event.body.v0.topics.map((t) => t.toJson()));
  return topics.find(([kind]) => isDeepStrictEqual(kind, { symbol: 'error' }))?.[1] ?? null;
}

interface Case {
  name: string;
  expected: object;
  source: Keypair;
  args: xdr.ScVal[];
  resources: rpc.Api.SimulateTransactionSuccessResponse;
}

// Simulation refuses an invalid call, so each one is sent with the footprint and fees of a call that passes.
async function land(c: Case) {
  const sim = await simulate(c.source, c.args);
  const got = await send(rpc.assembleTransaction(await build(c.source, call(c.args, [sourceAuth(c.args)])), c.resources).build(), c.source);
  const actual = got.status === rpc.Api.GetTransactionStatus.SUCCESS
    ? { status: got.status, returned: scValToNative(got.returnValue!) }
    : { status: got.status, diagnostic: diagnosticError(got.diagnosticEventsXdr) };
  return {
    case: c.name,
    expected: c.expected,
    actual,
    pass: isDeepStrictEqual(actual, c.expected),
    ...txRef(got),
    simulationError: rpc.Api.isSimulationError(sim) ? sim.error.split('\n')[0] : null,
  };
}

const refused = (error: object) => ({ status: 'FAILED', diagnostic: { error } });
const valid = receipt();
const altered = receipt();
const validArgs = args(holder, valid);
const validRun = await resources(holder, validArgs);
const alteredRun = await resources(holder, args(holder, altered));
const cases: Case[] = [
  { name: 'valid', expected: { status: 'SUCCESS', returned: ['Predicate', true] }, source: holder, args: validArgs, resources: validRun },
  { name: 'replayed: the same receipt again', expected: refused({ contract: 10 }), source: holder, args: validArgs, resources: validRun },
  { name: 'altered: expires_at changed after signing', expected: refused({ crypto: 'invalid_input' }), source: holder, args: args(holder, { ...altered, expiresAt: altered.expiresAt + 60 }), resources: alteredRun },
  { name: 'expired', expected: refused({ contract: 7 }), source: holder, args: args(holder, receipt({ observedAt: now - 1200, expiresAt: now - 600 })), resources: validRun },
  { name: 'wrong holder: receipt for holder, sent by other', expected: refused({ contract: 8 }), source: other, args: args(other, receipt()), resources: validRun },
];

const results = [];
for (const c of cases) results.push(await land(c));
save({ ...evidence, cases: results });
for (const r of results) console.log(r.pass ? 'pass' : 'FAIL', r.case, JSON.stringify(r.actual), r.link);
process.exitCode = results.every((r) => r.pass) ? 0 : 1;
