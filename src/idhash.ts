import { createHash } from 'node:crypto';

const PREFIX = /^[a-z0-9][a-z0-9-]{0,31}$/;

function lp(s: string): Buffer {
  const b = Buffer.from(s, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(b.length);
  return Buffer.concat([len, b]);
}

export function idHash(prefix: string, raw: string): string {
  if (!PREFIX.test(prefix)) throw new Error('prefix');
  const value = raw.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
  if (!value) throw new Error('empty');
  return createHash('sha256').update('zktls.idhash.v1').update(lp(prefix)).update(lp(value)).digest('hex');
}
