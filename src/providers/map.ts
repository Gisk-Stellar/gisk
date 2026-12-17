import { readFileSync } from 'node:fs';
import { idHash } from '../idhash.ts';
import { validate, type Answer, type Env, type SourceEvidence } from '../validate.ts';
import type { AttributeName, SubjectKind } from '../attributes.ts';
import type { ProviderName } from './errors.ts';

export interface ProviderMap {
  provider: ProviderName;
  subject: { idPath: string; kindPath: string | null; kindMap: Record<string, SubjectKind>; defaultKind: SubjectKind };
  check: {
    scopePath: string;
    statusPath: string;
    completedStatuses: string[];
    answerPath: string;
    answerMap: Record<string, 'approved' | 'rejected' | 'pending'>;
    rejectLabelsPath: string | null;
    retryPath: string | null;
    retryValue: string | null;
    reviewedAtPath: string | null;
    createdAtPath: string | null;
  };
  attributes: { name: AttributeName; path: string; subject: SubjectKind; verifiedWhenApproved: boolean; resultPath?: string }[];
  unsupported: { name: string; reason: string }[];
  keepPaths: string[];
}

export class MapError extends Error {
  path: string;
  constructor(path: string) {
    super(`unexpected type at ${path}`);
    this.path = path;
  }
}

const loadMap = (p: ProviderName) => JSON.parse(readFileSync(new URL(`./${p}.map.json`, import.meta.url), 'utf8')) as ProviderMap;
export const MAPS: Record<ProviderName, ProviderMap> = { sumsub: loadMap('sumsub'), shufti: loadMap('shufti') };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = <T>(rec: Record<string, T>, k: string): T | undefined => (Object.hasOwn(rec, k) ? rec[k] : undefined);

function get(root: unknown, path: string): unknown {
  let cur = root;
  for (const seg of path.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    if (cur === undefined || cur === null) return undefined;
    const index = /^\[(\d+)\]$/.exec(seg);
    if (index) {
      if (!Array.isArray(cur)) throw new MapError(path);
      cur = cur[Number(index[1])];
      continue;
    }
    if (!isObject(cur)) throw new MapError(path);
    cur = own(cur, seg);
  }
  return cur;
}

function optString(root: unknown, path: string | null): string | null {
  if (path === null) return null;
  const v = get(root, path);
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new MapError(path);
  return v;
}

function isoOrNull(root: unknown, path: string | null): string | null {
  const v = optString(root, path);
  if (v === null) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v);
  const d = m ? new Date(`${m[1]}T${m[2]}${(m[3] ?? 'Z').replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`) : null;
  if (!d || Number.isNaN(d.getTime())) throw new MapError(path!);
  return d.toISOString();
}

function subjectKind(m: ProviderMap, r: unknown): SubjectKind {
  const v = optString(r, m.subject.kindPath);
  if (v === null) return m.subject.defaultKind;
  const kind = own(m.subject.kindMap, v);
  if (!kind) throw new MapError(m.subject.kindPath!);
  return kind;
}

function answerOf(m: ProviderMap, r: unknown): Answer {
  const raw = optString(r, m.check.answerPath);
  if (raw === null) return 'pending';
  const mapped = own(m.check.answerMap, raw);
  if (!mapped) return 'unknown';
  if (mapped === 'pending') return 'pending';
  const status = optString(r, m.check.statusPath);
  return status !== null && m.check.completedStatuses.includes(status) ? mapped : 'pending';
}

function scopeOf(m: ProviderMap, r: unknown): string | null {
  const v = get(r, m.check.scopePath);
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') return v;
  if (isObject(v)) return Object.keys(v).sort().join('+');
  throw new MapError(m.check.scopePath);
}

function rejectLabels(m: ProviderMap, r: unknown): string[] {
  const path = m.check.rejectLabelsPath;
  const v = path === null ? undefined : get(r, path);
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new MapError(path!);
  return v;
}

function retryAllowed(m: ProviderMap, r: unknown): boolean | null {
  const v = optString(r, m.check.retryPath);
  return v === null ? null : v === m.check.retryValue;
}

function subjectIdHash(m: ProviderMap, r: unknown): string {
  const id = optString(r, m.subject.idPath);
  if (!id) throw new MapError(m.subject.idPath);
  return idHash(m.provider, id);
}

export function mapResponse(m: ProviderMap, response: unknown, meta: { environment: Env; observedAt: string }): SourceEvidence {
  const kind = subjectKind(m, response);
  const answer = answerOf(m, response);
  const evidence: SourceEvidence = {
    schema: 'gisk.source.v1',
    provider: m.provider,
    environment: meta.environment,
    capture: { mode: 'api' },
    subject: { kind, providerIdHash: subjectIdHash(m, response) },
    check: {
      scope: scopeOf(m, response),
      providerStatus: optString(response, m.check.statusPath),
      answer,
      rejectLabels: rejectLabels(m, response),
      retryAllowed: retryAllowed(m, response),
      reviewedAt: isoOrNull(response, m.check.reviewedAtPath),
      providerCreatedAt: isoOrNull(response, m.check.createdAtPath),
    },
    attributes: m.attributes
      .filter((a) => a.subject === kind)
      .flatMap((a) => {
        const value = optString(response, a.path);
        if (!value) return [];
        const fieldPassed = !a.resultPath || get(response, a.resultPath) === 1;
        return [{ name: a.name, value, verified: answer === 'approved' && a.verifiedWhenApproved && fieldPassed }];
      }),
    observedAt: meta.observedAt,
  };
  const v = validate('gisk.source.v1', evidence);
  if (!v.ok) throw new Error(`invalid evidence: ${v.errors.join('; ')}`);
  return evidence;
}
