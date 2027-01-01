/** D-425 § 2, D-426 §§ 2, 3 — the public listener tries a whole name first,
 *  then a program under Reception, then Recued's own paths.
 *
 *  It is a small reverse proxy. Three things in it are there for safety:
 *
 *  1. ⛔ NEVER ONE OF RECUED'S OWN PORTS, asked again at every visit. The port
 *     for the owner's own network gives rights the internet must not get, and
 *     ports move after a name was set.
 *  2. The program is told who visits, in Recued's own words. Every visitor
 *     reaches it from this computer, so all it knows of them is `X-Forwarded-*`,
 *     and a visitor who could write those could be anybody. Behind a proxy it
 *     is the one that Recued counts the visit for (`visitorOf`).
 *  3. A body is passed on with a frame around it. Without one its bytes would
 *     reach the program as a second request, with headers of the visitor's
 *     choice. */

import {
  request as httpRequest,
  STATUS_CODES,
  type ClientRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import { type LookupFunction, Socket } from 'node:net';
import { pipeline } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import { normalizeHostname } from '@recued/contracts';
import {
  busyPage, fenceProgramAnswer, receptionTarget, RECEPTION_PROGRAM_HEADERS,
  type LocalAnswer, type ProgramRoute, type ProgramTarget, type ReceptionPrograms,
} from './reception-program.js';
import {
  createProgramLimits, isThisComputer, visitorAddress, type ProgramLimitOptions,
} from './reception-program-limits.js';
import type { PortRequestHandler, PortUpgradeHandler } from './types.js';

export interface NamedPrograms {
  /** The port of the program that opens under this name, or null when the name
   *  opens Recued. Asked at every request. */
  portFor(hostname: string): number | null;
  /** Whether any name opens a program. The public port is then open for it,
   *  with or without a public path of Recued's own. */
  any(): boolean;
}

/** Who visits, when a proxy in front of Recued says so. Null: whoever the connection is from. */
export type ProgramVisitor = (req: IncomingMessage) => string | null;

export interface ProgramHandoverOptions {
  programs?: NamedPrograms;
  reception?: ReceptionPrograms & { isPublic(): boolean };
  visitorOf?: ProgramVisitor;
  /** Small limits and an injectable clock for socket tests. */
  limits?: ProgramLimitOptions;
  /** Whether Recued itself listens on this port right now. */
  isOwnPort(port: number): boolean;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => void;
}

/** Both wrap a handler of Recued's own, which gets every other request. */
export interface ProgramHandover {
  request(own: PortRequestHandler): PortRequestHandler;
  upgrade(own: PortUpgradeHandler): PortUpgradeHandler;
}

/** About one connection and not the message: each side has its own. */
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'upgrade',
]);
/** The frame around a body. */
const FRAMING = new Set(['content-length', 'transfer-encoding']);
/** Where other proxies write who visits, and programs believe it. */
const ABOUT_THE_VISITOR = new Set([
  'forwarded', 'x-real-ip', 'x-client-ip', 'x-cluster-client-ip', 'true-client-ip', 'cf-connecting-ip', 'fastly-client-ip',
]);

/** A program listens on one of the two, or on both. */
const thisComputer: LookupFunction = (_name, options, answer) => {
  if (options.all) answer(null, [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }]);
  else answer(null, '127.0.0.1', 4);
};

const askedName = (req: IncomingMessage): string | null =>
  req.headers.host === undefined ? null : normalizeHostname(req.headers.host.replace(/:\d*$/, ''));

/** The headers of the message, without those of the connection it came on. */
const messageHeaders = (from: IncomingMessage): Record<string, string[]> => {
  const named = (from.headers.connection ?? '').toLowerCase().split(',').map((name) => name.trim());
  const out: Record<string, string[]> = {};
  for (const [name, values] of Object.entries(from.headersDistinct)) {
    // ⛔ A sender may name more headers of the connection in `Connection`, and
    // must not get rid of the frame that way (3 above).
    if (values === undefined || HOP_BY_HOP.has(name) || (named.includes(name) && !FRAMING.has(name))) continue;
    out[name] = values;
  }
  return out;
};

const headersForProgram = (req: IncomingMessage, named: string | null, prefix?: string): OutgoingHttpHeaders => {
  const out: OutgoingHttpHeaders = messageHeaders(req);
  const visitor = req.socket.remoteAddress ?? '';
  // What else a proxy wrote goes on only from this same computer.
  const believed = isThisComputer(visitor);
  for (const name of Object.keys(out)) {
    if (name.startsWith('x-forwarded-') || ABOUT_THE_VISITOR.has(name)) {
      if (!believed) delete out[name];
    }
  }
  // Node has answered `Expect: 100-continue` itself.
  delete out.expect;
  if (req.headers.host !== undefined) {
    out.host = req.headers.host;
    out['x-forwarded-host'] ??= req.headers.host;
  }
  if (prefix !== undefined) {
    delete out.cookie;
    out['x-forwarded-prefix'] = prefix;
  }
  if (named !== null) out['x-forwarded-for'] = named;
  out['x-forwarded-for'] ??= visitor.replace(/^::ffff:/, '');
  out['x-forwarded-proto'] ??= (req.socket as TLSSocket).encrypted === true ? 'https' : 'http';
  return out;
};

const headersForVisitor = (req: IncomingMessage, answer: IncomingMessage, target: ProgramTarget) => {
  // Node frames the answer for this visitor anew.
  const { 'transfer-encoding': _framing, ...headers } = messageHeaders(answer);
  if (target.prefix === undefined) return headers;
  const secure = (req.socket as TLSSocket).encrypted === true
    || (isThisComputer(req.socket.remoteAddress ?? '') && req.headers['x-forwarded-proto'] === 'https');
  return fenceProgramAnswer(headers, answer.statusCode, req.headers.host, secure);
};

const CLOSED_PAGE = '<!doctype html><html lang="en"><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Not open right now</title>'
  + '<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto 0;padding:0 1rem">'
  + '<p>This page is not open right now. Please try again in a few minutes.</p>';
const CLOSED_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'content-length': String(Buffer.byteLength(CLOSED_PAGE)),
  'cache-control': 'no-store',
};
const unavailable = (target: ProgramTarget): LocalAnswer => ({
  status: 502, headers: target.prefix ? RECEPTION_PROGRAM_HEADERS : {},
});

/** A pause and a program that did not answer show the same short page. */
const localMessage = (req: IncomingMessage, { status, headers, body }: LocalAnswer) => {
  if (body !== undefined) return { status, headers, body };
  if (status !== 502 && status !== 503) return { status, headers, body: '' };
  return { status, headers: { ...CLOSED_HEADERS, ...headers }, body: req.method === 'HEAD' ? '' : CLOSED_PAGE };
};

const answerLocally = (req: IncomingMessage, res: ServerResponse, answer: LocalAnswer): void => {
  const { status, headers, body } = localMessage(req, answer);
  res.writeHead(status, headers).end(body);
};

/** The start of an answer on a socket no server writes for any more. */
const answerHead = (status: string, headers: Record<string, string | string[]>): string => {
  const lines = [`HTTP/1.1 ${status}`];
  for (const [name, value] of Object.entries(headers)) {
    for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${one}`);
  }
  return `${lines.join('\r\n')}\r\n\r\n`;
};

const answerUpgradeLocally = (req: IncomingMessage, socket: Socket, answer: LocalAnswer): void => {
  const { status, headers, body } = localMessage(req, answer);
  socket.write(answerHead(`${status} ${STATUS_CODES[status]}`, { ...headers, connection: 'close' }) + body, 'latin1');
  socket.destroySoon();
};

const reasonOf = (error: unknown): string =>
  (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error));

type WriteDone = (error?: Error | null) => void;

/** A program can send a refusal and close while we are still writing the
 *  upload. If the write fails first, giving Node the error destroys both
 *  directions before its HTTP client can read the answer already waiting.
 *  Leave that write pending (which holds back further writes) until the
 *  reader sees the answer, EOF or a reset and the connection closes. */
class UploadSocket extends Socket {
  private afterWrite(done: WriteDone): WriteDone {
    return (error?: NodeJS.ErrnoException | null) => {
      if (this.readable && (error?.code === 'EPIPE' || error?.code === 'ECONNRESET')) {
        this.once('close', () => done(error));
      } else {
        done(error);
      }
    };
  }

  override _write(chunk: unknown, encoding: BufferEncoding, done: WriteDone): void {
    super._write(chunk, encoding, this.afterWrite(done));
  }

  override _writev(chunks: { chunk: unknown; encoding: BufferEncoding }[], done: WriteDone): void {
    super._writev!(chunks, this.afterWrite(done));
  }
}

/** A response can finish while we are still draining a refused upload.
 *  A request can finish long before a stream does. Count through both. */
const untilClosed = (req: IncomingMessage, visitor: ServerResponse | Socket, release: () => void): void => {
  if (visitor instanceof Socket) {
    visitor.once('close', release);
    return;
  }
  visitor.once('close', () => {
    if (!visitor.writableFinished || req.complete || req.destroyed || req.socket.destroyed) return release();
    const done = () => {
      req.off('close', done);
      req.socket.off('close', done);
      release();
    };
    req.once('close', done);
    req.socket.once('close', done);
  });
};

/** No body reader while waiting. A normal request's close can mean all its
 *  bytes arrived, so watch the response or the raw upgrade socket instead. */
const waitForRoom = (visitor: ServerResponse | Socket, leave: () => void): Promise<boolean> =>
  new Promise((resolve) => {
    const finish = (retry: boolean) => {
      clearTimeout(timer);
      visitor.off('close', gone);
      if (visitor instanceof Socket) {
        visitor.off('end', gone);
        visitor.off('error', gone);
        if (!retry) visitor.destroy();
      }
      leave();
      resolve(retry);
    };
    const gone = () => finish(false);
    const timer = setTimeout(() => finish(!visitor.destroyed), 1000);
    visitor.once('close', gone);
    if (visitor instanceof Socket) {
      visitor.once('end', gone);
      visitor.once('error', gone);
    }
  });

export const createProgramHandover = (options: ProgramHandoverOptions): ProgramHandover => {
  const { programs, reception, isOwnPort, visitorOf = () => null, log } = options;
  const enter = createProgramLimits(options.limits);
  /** Programs that did not answer last time: said once, not at every visit. */
  const silent = new Set<number>();

  const targetFor = (
    req: IncomingMessage, visitor: ServerResponse | Socket, again: boolean,
  ): ProgramRoute | { leaveWait(): void } => {
    const name = askedName(req);
    const port = name === null || !programs ? null : programs.portFor(name);
    if (port !== null) return { port, path: req.url ?? '' };
    if (!reception?.isPublic()) return null;
    const target = receptionTarget(req, reception);
    if (!target || 'status' in target) return target;
    const { word } = target;
    const named = visitorOf(req);
    const address = named === null
      ? visitorAddress(req.socket.remoteAddress ?? '', req.headersDistinct['x-forwarded-for']?.at(-1)) : visitorAddress(named);
    const admission = enter(word, address, again);
    if ('leaveWait' in admission) return admission;
    if ('refused' in admission) {
      if (admission.log) log?.('warn', 'Reception program limit reached', { word, limit: admission.refused });
      return busyPage(req);
    }
    untilClosed(req, visitor, admission.release);
    return target;
  };

  const didNotAnswer = ({ port, prefix }: ProgramTarget, req: IncomingMessage, reason: string): void => {
    if (silent.has(port)) return;
    silent.add(port);
    const message = prefix ? 'the program under Reception did not answer' : 'the program a name opens did not answer';
    log?.('warn', message, { name: askedName(req), port, ...(prefix ? { prefix } : {}), reason });
  };
  const answered = ({ port, prefix }: ProgramTarget, req: IncomingMessage): void => {
    if (!silent.delete(port)) return;
    const message = prefix ? 'the program under Reception answers again' : 'the program a name opens answers again';
    log?.('info', message, { name: askedName(req), port, ...(prefix ? { prefix } : {}) });
  };

  const ask = ({ port, path }: ProgramTarget, req: IncomingMessage, headers: OutgoingHttpHeaders): ClientRequest => {
    if (isOwnPort(port)) throw new Error('this is a port of Recued itself');
    // `GET http://other.example/ HTTP/1.1` would tell the program another name.
    if (!path.startsWith('/')) throw new Error('no path was asked for');
    return httpRequest({
      method: req.method, path, headers, setHost: false,
      createConnection: () => {
        const upload = headers['content-length'] !== undefined || headers['transfer-encoding'] !== undefined;
        const socket = upload ? new UploadSocket() : new Socket();
        socket.connect({
          host: 'localhost', port, lookup: thisComputer, autoSelectFamily: true,
          // ⛔ Not Node's 250 ms: a server busy that long would give up on an
          // address that had long answered.
          autoSelectFamilyAttemptTimeout: 5_000,
        });
        // ⛔ Node takes its own listener away once an answer is through, and a
        // connection reset after that would end the server. While the answer
        // is still awaited, `out` hears of the error as well.
        socket.on('error', () => { /* it destroys itself */ });
        return socket;
      },
    });
  };

  const hand = (target: ProgramTarget, req: IncomingMessage, res: ServerResponse): void => {
    /** The rest of an upload nobody wants is read and dropped, and the line
     *  stays open: a visitor cut off while still sending sees an error of the
     *  browser's and not the answer. */
    const dropTheRest = (): void => {
      req.unpipe();
      req.resume();
    };
    const closed = (error: unknown): void => {
      // Gone, or answered: then how the answer ends is the pipeline's below.
      if (res.destroyed || res.headersSent) return;
      didNotAnswer(target, req, reasonOf(error));
      dropTheRest();
      answerLocally(req, res, unavailable(target));
    };
    let out: ClientRequest;
    try {
      out = ask(target, req, headersForProgram(req, visitorOf(req), target.prefix));
    } catch (error) {
      closed(error);
      return;
    }
    out.on('error', closed);
    out.on('response', (answer) => {
      try {
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headersForVisitor(req, answer, target));
      } catch (error) {
        out.destroy();
        closed(error);
        return;
      }
      answered(target, req);
      // Cut off when the program breaks off, so half an answer never looks whole.
      pipeline(answer, res, () => { if (!req.complete) dropTheRest(); });
    });
    // The visitor left, or has the whole answer.
    res.on('close', () => out.destroy());
    req.pipe(out);
  };

  const handUpgrade = (target: ProgramTarget, req: IncomingMessage, visitor: Socket, head: Buffer): void => {
    visitor.setTimeout(0);
    visitor.setNoDelay(true);
    // So a visitor whose phone went dark is noticed.
    visitor.setKeepAlive(true, 60_000);
    visitor.on('error', () => { /* it destroys itself */ });
    let answeredYet = false;
    const closed = (error: unknown): void => {
      if (visitor.destroyed || answeredYet) return;
      didNotAnswer(target, req, reasonOf(error));
      answerUpgradeLocally(req, visitor, unavailable(target));
    };
    let out: ClientRequest;
    try {
      // A request to change the protocol has no body.
      const { 'content-length': _length, 'transfer-encoding': _framing, ...headers } = headersForProgram(req, visitorOf(req), target.prefix);
      out = ask(target, req, { ...headers, connection: 'Upgrade', upgrade: req.headers.upgrade });
    } catch (error) {
      closed(error);
      return;
    }
    out.on('error', closed);
    visitor.on('close', () => out.destroy());
    out.on('upgrade', (answer, program, programHead) => {
      answeredYet = true;
      answered(target, req);
      program.setNoDelay(true);
      visitor.write(answerHead(`101 ${answer.statusMessage ?? ''}`, {
        ...headersForVisitor(req, answer, target), connection: 'Upgrade', upgrade: answer.headers.upgrade ?? '',
      }), 'latin1');
      if (programHead.length > 0) visitor.write(programHead);
      if (head.length > 0) program.write(head);
      program.pipe(visitor);
      visitor.pipe(program);
      // Whichever side goes, the other does too, once it has what was sent.
      program.on('close', () => visitor.destroySoon());
      visitor.on('close', () => program.destroySoon());
    });
    // It answered and did not change the protocol: "sign in first", "not here".
    out.on('response', (answer) => {
      answeredYet = true;
      answered(target, req);
      const headers = headersForVisitor(req, answer, target);
      visitor.write(answerHead(
        `${String(answer.statusCode ?? 502)} ${answer.statusMessage ?? ''}`, { ...headers, connection: 'close' },
      ), 'latin1');
      visitor.resume();
      pipeline(answer, visitor, () => visitor.destroySoon());
    });
    out.end();
  };

  return {
    request: (own) => {
      const dispatch = (req: IncomingMessage, res: ServerResponse, again: boolean): void | Promise<void> => {
        const target = targetFor(req, res, again);
        if (target === null) return own(req, res);
        if ('leaveWait' in target) {
          return waitForRoom(res, target.leaveWait).then((retry) => {
            if (retry) return dispatch(req, res, true);
          });
        }
        if ('status' in target) {
          if (target.headers.connection !== 'close') req.resume();
          answerLocally(req, res, target);
          return;
        }
        hand(target, req, res);
      };
      return (req, res) => dispatch(req, res, false);
    },
    upgrade: (own) => {
      const dispatch = (req: IncomingMessage, socket: Socket, head: Buffer, again: boolean): void => {
        try {
          const target = targetFor(req, socket, again);
          if (target === null) return own(req, socket, head);
          if ('leaveWait' in target) {
            void waitForRoom(socket, target.leaveWait).then((retry) => {
              if (retry) dispatch(req, socket, head, true);
            });
            return;
          }
          if ('status' in target) {
            socket.on('error', () => { /* it destroys itself */ });
            answerUpgradeLocally(req, socket, target);
            return;
          }
          handUpgrade(target, req, socket, head);
        } catch (error) {
          // Nobody catches what is thrown here, and it would end the server.
          log?.('error', 'could not hand over the upgrade', { reason: reasonOf(error) });
          socket.destroy();
        }
      };
      return (req, socket, head) => dispatch(req, socket, head, false);
    },
  };
};
