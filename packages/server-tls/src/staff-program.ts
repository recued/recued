/** Trusted Workshop only. This is not a general-purpose proxy. A private TLS
 * listener at the other end checks every device, including for static files.
 * No cookies, login headers or forwarding information pass through verbatim. */
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { request } from 'node:https';
import { pipeline } from 'node:stream';
import type { ConnectionOptions, TLSSocket } from 'node:tls';
import { isStaffWord } from '@recued/contracts';
import { createProgramLimits, visitorAddress } from './reception-program-limits.js';
import { respond404 } from './path-router.js';
import type { PortRequestHandler } from './types.js';

export interface StaffPrograms {
  any(): boolean;
  isPaused(): boolean;
  target(hostname: string, word: string): { port: number; secret: string; id: string } | null;
}

const pass = (message: IncomingMessage, fields: string[]): OutgoingHttpHeaders => {
  const headers: OutgoingHttpHeaders = {};
  for (const field of fields) {
    const value = message.headers[field];
    if (typeof value === 'string') headers[field] = value;
  }
  return headers;
};

const missing = (req: IncomingMessage, res: ServerResponse) => {
  req.resume();
  if (!res.destroyed && !res.headersSent) respond404(res);
};

const token = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43,2048}$/.test(value);

export const withStaffPrograms = (programs: StaffPrograms, next: PortRequestHandler,
  isOwnPort: (port: number) => boolean): PortRequestHandler => {
  const enter = createProgramLimits({
    word: { concurrent: 300, perSecond: 300, burst: 900 },
    address: { concurrent: 60, perSecond: 60, burst: 240 },
  });

  return (req, res) => {
    const raw = req.url ?? '';
    if (!/^\/staff(?:[/?]|$)/.test(raw)) return next(req, res);
    const socket = req.socket as TLSSocket;
    const host = req.headers.host;
    const match = /^\/staff\/([a-z0-9-]+)(\/[^?]*)?(\?.*)?$/.exec(raw);
    if (!match || !isStaffWord(match[1]) || !socket.encrypted || !host || !socket.servername
      || host.split(':')[0] !== socket.servername || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(host)
      || !['GET', 'HEAD', 'POST', 'PUT'].includes(req.method ?? '')) return missing(req, res);

    const [, word, pathname = '/', query = ''] = match;
    const prefix = '/staff/' + word;
    const name = '__Secure-workshop-' + word;
    const device = req.headers.cookie?.split(';').map((s) => s.trim())
      .find((s) => s.startsWith(name + '='))?.slice(name.length + 1);
    const pairing = pathname === '/' && /^\?pair=[a-f0-9]{32}$/.test(query);
    if ((!pairing && !token(device)) || !/^\/[a-zA-Z0-9_./-]*$/.test(pathname)
      || pathname.includes('//') || pathname.split('/').some((p) => p === '.' || p === '..')
      || (req.headers.origin !== undefined && req.headers.origin !== 'https://' + host)
      || (['POST', 'PUT'].includes(req.method!) && (req.headers.origin !== 'https://' + host
        || (req.headers['sec-fetch-site'] ?? 'same-origin') !== 'same-origin'))) return missing(req, res);

    const hostname = socket.servername;
    // A lock or shutdown can make the installation key unavailable between
    // a request and its response, including while a live stream is open.
    const binding = () => {
      try { return programs.isPaused() ? null : programs.target(hostname, word); }
      catch { return null; }
    };
    const target = binding();
    if (!target || isOwnPort(target.port)) return missing(req, res);
    const admission = enter(word, visitorAddress(socket.remoteAddress ?? ''), true);
    if (!('release' in admission)) return missing(req, res);
    res.once('close', admission.release);
    const headers = pass(req, ['content-type', 'content-length', 'range', 'if-range', 'origin', 'sec-fetch-site', 'x-screen']);
    headers.host = host;
    if (device && !pairing) headers['x-workshop-device'] = device;
    const current = () => binding()?.id === target.id;
    // Session keys are never sent to another process that happens to reuse
    // the port. The sole permitted cipher authenticates both ends with the
    // installation key instead of a certificate. Never pool across bindings.
    const authentication: Pick<ConnectionOptions, 'pskCallback'> = {
      pskCallback: () => ({ identity: 'workshop', psk: Buffer.from(target.secret, 'hex') }),
    };
    const out = request({
      host: '127.0.0.1', port: target.port, agent: false, headers, method: req.method,
      path: pathname + query, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
      ciphers: 'PSK-AES256-GCM-SHA384', rejectUnauthorized: false,
      ...authentication,
    });
    const failed = () => { req.unpipe(out); missing(req, res); };
    out.on('error', failed);
    out.setTimeout(120_000, () => out.destroy(new Error('Workshop did not respond')));
    res.once('close', () => out.destroy());
    req.once('aborted', () => out.destroy());
    out.once('response', (answer) => {
      const status = answer.statusCode ?? 500;
      if (!current() || status === 404 || (status >= 300 && status < 400)) {
        answer.destroy();
        return failed();
      }
      if (status === 200 && match[2] === undefined && req.method === 'GET' && !query) {
        answer.destroy();
        res.writeHead(308, { location: prefix + '/', 'cache-control': 'no-store' });
        return res.end();
      }
      const back = pass(answer, ['content-type', 'content-length', 'content-range', 'accept-ranges',
        'content-disposition', 'content-security-policy', 'permissions-policy']);
      back['cache-control'] = 'no-store';
      back['x-content-type-options'] = 'nosniff';
      back['referrer-policy'] = 'no-referrer';
      back['cross-origin-resource-policy'] = 'same-origin';
      const issued = answer.headers['x-workshop-device'];
      if (pairing && req.method === 'POST' && status === 200 && token(issued)) {
        back['set-cookie'] = name + '=' + issued + '; Path=' + prefix + '; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict';
      }
      res.writeHead(status, back);
      if (answer.headers['content-type'] === 'text/event-stream') {
        const check = setInterval(() => { if (!current()) res.destroy(); }, 2000);
        res.once('close', () => clearInterval(check));
      }
      pipeline(answer, res, () => { if (!req.complete) req.resume(); });
    });
    req.pipe(out);
  };
};
