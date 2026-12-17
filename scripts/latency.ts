// Proof latency (SOW 1 week 4): consent check + disclosure + receipt signing, then SDK verification, on synthetic attested data.
import { disclose, signConsent } from '../src/consent.ts';
import { createRequest, verifyDisclosure } from '../src/sdk.ts';
import type { Ask } from '../src/validate.ts';
import { TESTNET, world } from '../test/world.ts';

const RUNS = Number(process.argv[2] ?? 500);
const w = world();

function percentile(sorted: number[], p: number) {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function measure(label: string, ask: Ask) {
  const issue: number[] = [];
  const check: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const now = Date.now();
    const request = createRequest({ recipientId: 'acme-exchange', policyId: 'kyc-basic', policyVersion: 1, holder: w.holder.address, ask, ttlSeconds: 300 }, now);
    const consent = signConsent(request, w.holder.key);
    let t = performance.now();
    const out = disclose(w.store, w.profile.id, request, consent, w.issuer, now);
    issue.push(performance.now() - t);
    if (!out.ok) throw new Error(out.reason);
    t = performance.now();
    const v = verifyDisclosure(out.disclosure, { request, keys: w.keys, networkId: TESTNET, nowMs: now });
    check.push(performance.now() - t);
    if (!v.ok) throw new Error(v.reason);
  }
  const fmt = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return `p50 ${percentile(s, 50).toFixed(2)} ms, p95 ${percentile(s, 95).toFixed(2)} ms`;
  };
  console.log(`${label}: issue ${fmt(issue)}; verify ${fmt(check)} (${RUNS} runs)`);
}

console.log(`node ${process.version} ${process.platform}/${process.arch}`);
measure('exact field (given_name)', { fields: ['given_name'] });
measure('age_at_least 18', { predicate: { kind: 'age_at_least', years: 18 } });
