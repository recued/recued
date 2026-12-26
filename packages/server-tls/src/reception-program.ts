/** D-426 §§ 2, 3 — select a program under Reception and keep its answers
 *  separate from the other pages at this address. HTTP and upgrades use both. */
import type { IncomingMessage } from 'node:http';
import { receptionProgramWordError } from '@recued/contracts';

export interface ReceptionPrograms {
  /** An enabled program's port, or null for a request Reception handles itself. */
  portFor(word: string): number | null;
  isPaused(): boolean;
}

export interface ProgramTarget {
  port: number;
  path: string;
  /** Only a program under Reception shares an address with Recued. */
  prefix?: string;
}

export interface LocalAnswer {
  status: 204 | 308 | 502 | 503;
  headers: Record<string, string>;
  body?: string;
}

/** Forward, answer here, or let Recued's own router decide. */
export type ProgramRoute = ProgramTarget | LocalAnswer | null;
type ReceptionTarget = ProgramTarget & { prefix: string; word: string };

export const RECEPTION_PROGRAM_HEADERS = {
  'x-content-type-options': 'nosniff',
  // The page's own scripts, styles and images are cross-origin in a sandbox.
  'cross-origin-resource-policy': 'cross-origin',
  'access-control-allow-origin': '*',
  'access-control-expose-headers': '*',
};

const local = (status: LocalAnswer['status'], headers: Record<string, string> = {}): LocalAnswer => ({
  status,
  headers: { ...RECEPTION_PROGRAM_HEADERS, 'cache-control': 'no-store', ...headers },
});

/** Spread the next wave out. Only GET can safely refresh itself. */
export const busyPage = (req: IncomingMessage): LocalAnswer => {
  const seconds = 5 + Math.floor(Math.random() * 11);
  const get = req.method === 'GET';
  const refresh = get ? `<meta http-equiv="refresh" content="${seconds}">` : '';
  const next = get ? 'It tries again by itself in a few seconds.' : 'Please try again in a few seconds.';
  const body = '<!doctype html><html lang="en"><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Busy right now</title>' + refresh
    + '<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto 0;padding:0 1rem">'
    + `<p>This page is very busy right now. ${next}</p>`;
  const upload = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;
  return {
    ...local(503, {
      'retry-after': String(seconds), 'content-type': 'text/html; charset=utf-8',
      'content-length': String(Buffer.byteLength(body)), ...(upload ? { connection: 'close' } : {}),
    }),
    body: req.method === 'HEAD' ? '' : body,
  };
};

export const receptionTarget = (
  req: IncomingMessage, programs: ReceptionPrograms,
): ReceptionTarget | LocalAnswer | null => {
  const url = req.url ?? '';
  // A URL parser would resolve dot segments before deciding whose path it is.
  const match = /^\/reception\/([^/?]+)/.exec(url);
  if (!match || receptionProgramWordError(match[1])) return null;
  const word = match[1]!;
  const port = programs.portFor(word);
  if (port === null) return null;
  if (programs.isPaused()) return local(503);
  const prefix = match[0];
  const path = url.slice(prefix.length);
  if (!path.startsWith('/')) return local(308, { location: `${prefix}/${path}` });
  const method = req.headers['access-control-request-method'];
  if (req.method === 'OPTIONS' && method !== undefined) {
    const headers = req.headers['access-control-request-headers'];
    return local(204, {
      'access-control-allow-methods': method,
      ...(headers !== undefined ? { 'access-control-allow-headers': headers } : {}),
    });
  }
  return { port, path, prefix, word };
};

const WHOLE_ADDRESS = new Set([
  'set-cookie', 'clear-site-data', 'service-worker-allowed', 'strict-transport-security',
  'alt-svc', 'nel', 'report-to', 'accept-ch', 'critical-ch', 'cross-origin-opener-policy',
]);
const SANDBOX = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox'
  + ' allow-downloads allow-top-navigation-by-user-activation allow-top-navigation-to-custom-protocols';

/** Only a host and optional port can be written into a policy. A single
 *  label (for instance localhost) works too. */
const policyOrigin = (host: string | undefined, secure: boolean): string | null => {
  if (!host) return null;
  const match = /^([a-z0-9.-]+)(?::([0-9]{1,5}))?$/i.exec(host);
  if (!match) return null;
  const name = match[1]!.replace(/\.$/, '');
  if (name.length > 253 || name.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) return null;
  if (match[2] !== undefined && (Number(match[2]) < 1 || Number(match[2]) > 65535)) return null;
  return `${secure ? 'https' : 'http'}://${host}`;
};

/** A comma outside a quoted parameter can introduce another type. */
const singlePdf = (types: string[] | undefined): boolean => {
  if (types?.length !== 1) return false;
  const type = types[0]!.trim();
  return /^application\/pdf(?:[ \t]*;(?:[^",]|"(?:[^"\\]|\\.)*")*)?$/i.test(type);
};

/** Work on the separate header fields. Joining them first loses the difference
 *  between one PDF type and two, and collapses independent policies. */
export const fenceProgramAnswer = (
  headers: Record<string, string[]>, status: number | undefined, host: string | undefined, secure: boolean,
): Record<string, string | string[]> => {
  for (const name of Object.keys(headers)) {
    if (WHOLE_ADDRESS.has(name) || name.startsWith('access-control-')) delete headers[name];
  }
  // A 304 updates the cached headers. Leave the original type and policies
  // together, including the absence of a sandbox on a PDF.
  if (status === 304) {
    delete headers['content-type'];
    delete headers['content-security-policy'];
    return { ...headers, ...RECEPTION_PROGRAM_HEADERS };
  }
  const policies = headers['content-security-policy'] ?? [];
  const origin = policies.length ? policyOrigin(host, secure) : null;
  // Safari does not count this address as 'self' in a sandboxed page.
  const kept = policies.map((policy) => origin === null ? policy
    : policy.replace(/(^|[\t ,;])'self'(?=[\t ,;]|$)/gi, `$& ${origin}`));
  if (!singlePdf(headers['content-type'])) kept.push(SANDBOX);
  if (kept.length) headers['content-security-policy'] = kept;
  return { ...headers, ...RECEPTION_PROGRAM_HEADERS };
};
