const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

function replace(v: string | number): string | number {
  if (typeof v === 'number') return 0;
  if (DATE.test(v)) return '1990-01-01';
  if (TIMESTAMP.test(v)) return '2026-01-01T00:00:00Z';
  return 'REDACTED';
}

export function redact(response: unknown, keepPaths: string[], path = ''): unknown {
  if (Array.isArray(response)) return response.map((x) => redact(x, keepPaths, `${path}[*]`));
  if (response && typeof response === 'object') {
    return Object.fromEntries(Object.entries(response).map(([k, x]) => [k, redact(x, keepPaths, path ? `${path}.${k}` : k)]));
  }
  if (typeof response !== 'string' && typeof response !== 'number') return response;
  return keepPaths.includes(path) ? response : replace(response);
}
