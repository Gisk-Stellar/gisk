import type { Env } from '../validate.ts';

export type { Env };
export interface SumsubConfig { baseUrl: string; appToken: string; secret: string; env: Env }
export interface ShuftiConfig { baseUrl: string; clientId: string; secret: string; env: Env }

function reader(env: NodeJS.ProcessEnv) {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`missing ${k}`);
    return v;
  };
  const envOf = (k: string): Env => {
    const v = need(k);
    if (v !== 'sandbox' && v !== 'production') throw new Error(`invalid ${k}`);
    return v;
  };
  return { need, envOf };
}

export function loadSumsubConfig(env: NodeJS.ProcessEnv = process.env): SumsubConfig {
  const { need, envOf } = reader(env);
  return { baseUrl: 'https://api.sumsub.com', appToken: need('SUMSUB_APP_TOKEN'), secret: need('SUMSUB_SECRET_KEY'), env: envOf('SUMSUB_ENV') };
}

export function loadShuftiConfig(env: NodeJS.ProcessEnv = process.env): ShuftiConfig {
  const { need, envOf } = reader(env);
  return { baseUrl: 'https://api.shuftipro.com', clientId: need('SHUFTI_CLIENT_ID'), secret: need('SHUFTI_SECRET_KEY'), env: envOf('SHUFTI_ENV') };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): { sumsub: SumsubConfig; shufti: ShuftiConfig } {
  return { sumsub: loadSumsubConfig(env), shufti: loadShuftiConfig(env) };
}
