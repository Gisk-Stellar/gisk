import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { askKind, consentMessage, disclose, verifyConsent, type Disclosure, type Issuer } from './consent.ts';
import { safeEqualHex } from './providers/errors.ts';
import { validate, type DisclosureRequest } from './validate.ts';
import type { ProfileStore } from './profiles.ts';

type Status = 'pending' | 'approved' | 'declined';
interface Entry { request: DisclosureRequest; status: Status; disclosure?: Disclosure }
export interface ApiOptions { store: ProfileStore; issuer: Issuer; recipientKeyHashes: Record<string, string>; now?: () => number }

const MAX_BODY = 64 * 1024;
const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

class HttpError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error));
    this.status = status;
    this.body = body;
  }
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const label = (name: string) => name[0]!.toUpperCase() + name.slice(1).replaceAll('_', ' ');

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(JSON.stringify(body));
}

function sendHtml(res: ServerResponse, status: number, html: string) {
  res.writeHead(status, HTML_HEADERS).end(html);
}

function page(title: string, body: string) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

function signForm(id: string, r: DisclosureRequest, decision: 'approve' | 'decline') {
  const button = decision === 'approve' ? 'Share' : 'Decline';
  return `<h2>${button}</h2>
<p>Sign this message with your Stellar wallet's "sign message" feature (SEP-53), then paste the signature below.</p>
<pre>${esc(consentMessage(r, decision))}</pre>
<form method="post" action="/v1/requests/${esc(id)}/consent">
<input type="hidden" name="decision" value="${decision}">
<label for="${decision}-signature">Signature (base64)</label>
<textarea id="${decision}-signature" name="signature" rows="3" required></textarea>
<button type="submit">${button}</button>
</form>`;
}

export function consentPage(id: string, r: DisclosureRequest, status: Status): string {
  const items = 'fields' in r.ask
    ? r.ask.fields.map(label)
    : [`Whether you are at least ${r.ask.predicate.years} years old (a yes or no answer only; your date of birth is not shared)`];
  const actions = status === 'pending' ? `${signForm(id, r, 'approve')}\n${signForm(id, r, 'decline')}` : `<p>This request is ${esc(status)}.</p>`;
  return page(`Share with ${r.recipientId}?`, `<h1>${esc(r.recipientId)} asks you to share</h1>
<ul>
${items.map((i) => `<li>${esc(i)}</li>`).join('\n')}
</ul>
<p>Nothing else in your profile is shared. For Stellar account ${esc(r.holder)}. Policy ${esc(r.policyId)} version ${r.policyVersion}. This request expires at ${esc(r.expiresAt)} (UTC).</p>
${actions}`);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= MAX_BODY) chunks.push(chunk as Buffer);
  }
  if (size > MAX_BODY) throw new HttpError(413, { error: 'too_large' });
  const text = Buffer.concat(chunks).toString('utf8');
  if (req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new HttpError(400, { error: 'malformed_json' });
}

export function createApi(o: ApiOptions): Server {
  const requests = new Map<string, Entry>();
  const now = o.now ?? Date.now;

  function recipientOf(req: IncomingMessage): string {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const hash = token ? createHash('sha256').update(token).digest('hex') : '';
    const match = Object.entries(o.recipientKeyHashes).filter(([, h]) => safeEqualHex(h, hash));
    if (!token || match.length !== 1) throw new HttpError(401, { error: 'unauthorized' });
    return match[0]![0];
  }

  function entryOf(id: string): Entry {
    const e = requests.get(id);
    if (!e) throw new HttpError(404, { error: 'not_found' });
    return e;
  }

  async function create(req: IncomingMessage, res: ServerResponse) {
    const recipient = recipientOf(req);
    const r = (await readBody(req)) as unknown as DisclosureRequest;
    const v = validate('gisk.disclosure-request.v1', r);
    if (!v.ok) throw new HttpError(400, { error: 'invalid_request', errors: v.errors });
    if (r.recipientId !== recipient || !Object.hasOwn(o.issuer.recipients, recipient)) throw new HttpError(403, { error: 'forbidden' });
    if (!askKind(r)) throw new HttpError(400, { error: 'invalid_request', errors: ['/ask mixes person and company fields'] });
    if (Date.parse(r.expiresAt) <= now()) throw new HttpError(400, { error: 'expired_request' });
    const id = randomUUID();
    requests.set(id, { request: r, status: 'pending' });
    sendJson(res, 201, { id, status: 'pending', consentPath: `/consent/${id}` });
  }

  function read(req: IncomingMessage, res: ServerResponse, id: string) {
    const recipient = recipientOf(req);
    const e = requests.get(id);
    if (!e || e.request.recipientId !== recipient) throw new HttpError(404, { error: 'not_found' });
    sendJson(res, 200, { status: e.status, request: e.request, ...(e.disclosure ? { disclosure: e.disclosure } : {}) });
  }

  function decide(e: Entry, decision: unknown, signature: string): string | null {
    if (decision === 'decline') {
      if (!verifyConsent(e.request, signature, 'decline')) return 'bad_consent';
      e.status = 'declined';
      return null;
    }
    if (decision !== 'approve') return 'invalid_decision';
    if (!verifyConsent(e.request, signature)) return 'bad_consent';
    const profile = o.store.profileFor(e.request.holder, askKind(e.request)!);
    if (!profile) return 'not_verified';
    const out = disclose(o.store, profile.id, e.request, signature, o.issuer, now());
    if (!out.ok) return out.reason;
    e.status = 'approved';
    e.disclosure = out.disclosure;
    return null;
  }

  async function consent(req: IncomingMessage, res: ServerResponse, id: string) {
    const e = entryOf(id);
    const body = await readBody(req);
    const html = req.headers['content-type']?.startsWith('application/x-www-form-urlencoded') ?? false;
    if (e.status !== 'pending') throw new HttpError(409, { error: 'not_pending' });
    const error = decide(e, body.decision, typeof body.signature === 'string' ? body.signature : '');
    const status = e.status as Status;
    if (html) return sendHtml(res, error ? 422 : 200, page('Gisk', error ? `<h1>Not shared</h1>\n<p>Reason: ${esc(error)}.</p>` : `<h1>${status === 'approved' ? 'Shared' : 'Declined'}</h1>`));
    if (error) throw new HttpError(422, { error });
    sendJson(res, 200, { status });
  }

  function consentRoute(res: ServerResponse, id: string) {
    const e = entryOf(id);
    sendHtml(res, 200, consentPage(id, e.request, e.status));
  }

  const routes: [string, RegExp, (req: IncomingMessage, res: ServerResponse, id: string) => unknown][] = [
    ['POST', /^\/v1\/requests$/, create],
    ['GET', /^\/v1\/requests\/([^/]+)$/, read],
    ['POST', /^\/v1\/requests\/([^/]+)\/consent$/, consent],
    ['GET', /^\/consent\/([^/]+)$/, (_req, res, id) => consentRoute(res, id)],
  ];

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? '/', 'http://gisk.local').pathname;
    for (const [method, pattern, fn] of routes) {
      const m = pattern.exec(path);
      if (m && req.method === method) return fn(req, res, m[1] ?? '');
    }
    throw new HttpError(404, { error: 'not_found' });
  }

  return createServer((req, res) => {
    handle(req, res).catch((e: unknown) => sendJson(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.body : { error: 'internal' }));
  });
}
