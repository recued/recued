/** D-411 — the server's MCP door for `recued --mcp`, on a socket only this
 *  account can open.
 *
 *  ⛔⛔ THE SAME DOOR AS `/mcp`, NOT A SECOND ONE. Each `recued --mcp` start used
 *  to build its own reduced copy of the server over the realm database, so a
 *  tool the contract granted and the copy listed could fail for a part the copy
 *  left out (`work.search` / `work.create`, 2026-11-28). This door is a second
 *  instance of the HTTP door's handler (`createMcpPortHandler`) over the SAME
 *  `mcpHttpDeps`: the same key check, dispatch, push port, start-up gate and
 *  per-key concurrency tier. `recued --mcp` pipes each message here
 *  (`mcp-local-pipe.ts`).
 *
 *  What differs from the network door, and why:
 *  - It listens on `<realm folder>/run/<realm file>.mcp.sock`, never a port:
 *    whatever listens on a port gets the key, and while the server is stopped
 *    any program may. The folder is 0700 and owned by this account, the socket
 *    0600, and the pipe checks both before it connects. A realm whose folder's
 *    path is too long for a socket has its door in `~/.recued/run/` instead
 *    (`localMcpDoorPath`, slice 5).
 *  - No per-minute limits (60 calls a minute per key, the per-address throttle
 *    before the key check). They bound callers on a network; stdio never had
 *    them, and an agent's burst of calls would start failing. The in-flight
 *    caps and the body cap stay.
 *  - It is not on the network, so the Exposure grid does not govern it, as it
 *    never governed stdio.
 *  - It records the app a pipe names (`LOCAL_MCP_APP_HEADER`), so `recued mcp-key
 *    set` can offer it: once a call is answered, and when a start with no key of
 *    its own asks for the key saved for it, even when there is none (slice 5).
 *  - ⛔ D-411 slice 2 — it serves a start that has no key of its own under the
 *    key the owner SAVED for its app, or for every app (D-334, `keyFor`'s rules:
 *    an app's own key, even revoked, never falls back to the one for every app).
 *    Only a saved key's id is stored, so the door passes the transport a
 *    principal for it (`principalForSavedKey`) that only the local deps resolve.
 *    The trust is what it was before D-411: any program running as this account
 *    can start `recued --mcp` under any app name, and the socket admits exactly
 *    those. */

import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, createServer as createNetServer, type Server as NetServer, type Socket } from 'node:net';
import { dirname } from 'node:path';
import type Database from 'better-sqlite3';
import type { LifecycleState } from '@recued/contracts';
import { createMcpPortHandler } from './ports/mcp/handler.js';
import type { RateLimiter } from './ports/common/rate-limit.js';
import type { ServerConfig } from './server.js';
import type { LocalMcpDoorDeps } from './composition/bin/wire-mcp-http-transport.js';
import { extractBearerToken } from './ports/common/bearer.js';
import { createMcpAppKeyStore } from './mcp-app-keys.js';
import { displayMcpAppName, mcpAppNameProblem, normalizeMcpAppName } from './mcp-app-name.js';
import {
  LOCAL_MCP_APP_HEADER,
  LOCAL_MCP_SAVED_KEY_HEADER,
  LOCAL_MCP_SAVED_KEY_PATH,
  LOCAL_MCP_START_HEADER,
  localMcpDoorHome,
  localMcpDoorPath,
  localMcpDoorRecordPath,
  localMcpDoorUnavailable,
  ownSocketProblem,
  privateFolderProblem,
  type LocalMcpSavedKeyRefusal,
} from './local-mcp-door-path.js';
import {
  acceptLocalMcpDoorHello,
  connectThroughLocalMcpDoor,
  newLocalMcpDoorRecord,
  readLocalMcpDoorRecord,
} from './local-mcp-door-handshake.js';

export interface LocalMcpDoor {
  readonly path: string;
  /** Stop listening, end every open connection (a listen feed included) and
   *  remove the socket. Idempotent. */
  close(): Promise<void>;
}

export interface OpenLocalMcpDoorOptions {
  readonly dbPath: string;
  /** The door's deps: the network door's, or the local set (`localMcpDeps`),
   *  whose saved-key principal lets the door serve keys saved for apps. */
  readonly mcpHttpDeps: NonNullable<ServerConfig['mcpHttpDeps']>
    & Partial<Pick<LocalMcpDoorDeps, 'principalForSavedKey' | 'isSavedKeyPrincipal'>>;
  readonly lifecycleState?: () => LifecycleState;
  /** The realm, for recording the apps that pipe here. Absent ⇒ not recorded. */
  readonly db?: Database.Database;
  readonly log?: (level: 'info' | 'warn', message: string) => void;
  readonly platform?: NodeJS.Platform;
  /** Where `LOCALAPPDATA` (Windows) and `HOME` (a long realm path's door,
   *  `localMcpDoorPath`) come from. */
  readonly env?: NodeJS.ProcessEnv;
  /** Windows: the pipe's name, random each boot. Tests give a socket path. */
  readonly pipeName?: () => string;
}

/** No per-minute budget (see the header). */
const UNLIMITED: RateLimiter = {
  consume: () => ({ allowed: true, remaining: Number.MAX_SAFE_INTEGER, reset_at: 0 }),
  reset: () => undefined,
  clear: () => undefined,
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const lstatOrNull = (path: string): Stats | null => {
  try { return lstatSync(path); } catch { return null; }
};

/** True when a server accepts a connection at `path`. A connection that neither
 *  opens nor fails within `timeoutMs` counts as an answer: a busy live server is
 *  never mistaken for a stale socket and removed. */
const someoneAnswers = (path: string, timeoutMs: number): Promise<boolean> => new Promise((resolve) => {
  const socket = connect(path);
  let settled = false;
  const finish = (answered: boolean): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    socket.destroy();
    resolve(answered);
  };
  const timer = setTimeout(() => { finish(true); }, timeoutMs);
  socket.once('connect', () => { finish(true); });
  socket.once('error', () => { finish(false); });
});

const listen = (server: Server | NetServer, path: string): Promise<void> => new Promise((resolve, reject) => {
  const failed = (error: Error): void => { reject(error); };
  server.once('error', failed);
  server.listen(path, () => {
    server.off('error', failed);
    resolve();
  });
});

/** The door's HTTP server, whichever way it is reached: the shared MCP handler,
 *  with the saved-key route, the saved-key and principal checks, and recording a
 *  start in front of it (see the header). */
const createDoorServer = (
  options: OpenLocalMcpDoorOptions,
  log: (level: 'info' | 'warn', message: string) => void,
  where: string,
): Server => {
  const deps = options.mcpHttpDeps;
  const handler = createMcpPortHandler({
    verifier: deps.verifier,
    limiter: UNLIMITED,
    per_ip_limiter: UNLIMITED,
    dispatch: deps.dispatch,
    ...(deps.resolveConcurrencyLimit ? { resolve_concurrency_limit: deps.resolveConcurrencyLimit } : {}),
    ...(deps.catalog ? { catalog: deps.catalog } : {}),
    ...(deps.subscriptions ? { subscriptions: deps.subscriptions } : {}),
    ...(options.lifecycleState ? { lifecycle_state: options.lifecycleState } : {}),
  });

  const appKeys = (() => {
    if (options.db === undefined) return undefined;
    try { return createMcpAppKeyStore(options.db); } catch { return undefined; }
  })();
  /** The app a request names, or null for none (or a name no app may have). */
  const appOf = (req: IncomingMessage): string | null => {
    const raw = req.headers[LOCAL_MCP_APP_HEADER];
    if (typeof raw !== 'string' || raw.length === 0) return null;
    let app: string;
    try { app = decodeURIComponent(raw); } catch { return null; }
    return mcpAppNameProblem(app) === null ? normalizeMcpAppName(app) : null;
  };
  /** Record a start's app, so `recued mcp-key set` can offer it. A busy database
   *  never costs the app its call. */
  const recordStart = (app: string): void => {
    if (appKeys === undefined) return;
    try { appKeys.noteStarted(app, Date.now()); } catch { /* listed on a later start */ }
  };
  /** Record a start's app once one of its requests is answered: a refused key
   *  does not list the app. */
  const noteStart = (req: IncomingMessage, res: ServerResponse, app: string | null): void => {
    if (appKeys === undefined || app === null || req.headers[LOCAL_MCP_START_HEADER] === undefined) return;
    res.once('finish', () => {
      if (res.statusCode < 400) recordStart(app);
    });
  };

  type SavedKey =
    | { readonly ok: true; readonly token_id: string; readonly for: 'app' | 'every_app' }
    | { readonly ok: false; readonly code: LocalMcpSavedKeyRefusal; readonly message: string };
  const SAVE_ONE = 'Save one with "recued mcp-key set", or give the app a key with --token or RECUED_MCP_TOKEN.';
  /** The key saved for `app` (its own, else the one for every app), if it still works. */
  const savedKeyFor = async (app: string | null): Promise<SavedKey> => {
    const principal = deps.principalForSavedKey;
    if (appKeys === undefined || principal === undefined) {
      return { ok: false, code: 'saved_keys_unavailable', message: 'This server does not serve saved keys on its local door.' };
    }
    let saved: { token_id: string; for: 'app' | 'every_app' } | null;
    try { saved = appKeys.keyFor(app); } catch (error) {
      return { ok: false, code: 'saved_keys_unavailable', message: `The saved keys could not be read (${messageOf(error)}).` };
    }
    if (saved === null) {
      const which = app === null ? 'No contract key was given' : `No contract key is saved for this app (${displayMcpAppName(app)})`;
      return { ok: false, code: 'no_saved_key', message: `${which}, and none is saved for every app. ${SAVE_ONE}` };
    }
    if (!await deps.verifier(principal(saved.token_id))) {
      const forWhom = saved.for === 'app' ? 'this app' : 'every app';
      return {
        ok: false,
        code: 'saved_key_unusable',
        message: `The contract key saved for ${forWhom} is revoked or no longer on this server. ${SAVE_ONE}`,
      };
    }
    return { ok: true, token_id: saved.token_id, for: saved.for };
  };
  const refuse = (res: ServerResponse, status: number, code: string, message: string): void => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code, message } }));
  };

  /** What the door does before the shared handler: answer the saved-key question,
   *  put a saved key's principal on a request that names one, and refuse a
   *  principal a client sent itself. Returns false when it has answered. */
  const prepare = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const app = appOf(req);
    const [pathname] = (req.url ?? '/').split('?');
    if (pathname === LOCAL_MCP_SAVED_KEY_PATH && req.method === 'GET') {
      // ⛔ D-411 slice 5 — a start asking for its saved key is recorded WHATEVER
      // THE ANSWER. An app that cannot pass a key (Codex) starts with none, is
      // refused, and must still be in the list `recued mcp-key set` offers: that
      // list is how its owner gives it one. The copy recorded every start.
      if (app !== null && req.headers[LOCAL_MCP_START_HEADER] !== undefined) recordStart(app);
      const saved = await savedKeyFor(app);
      if (saved.ok) {
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ for: saved.for, token_id: saved.token_id }));
      } else {
        refuse(res, 404, saved.code, saved.message);
      }
      return false;
    }
    const bearer = extractBearerToken(req);
    if (bearer && deps.isSavedKeyPrincipal?.(bearer) === true) {
      refuse(res, 401, 'unauthorized', 'invalid token');
      return false;
    }
    const pinned = req.headers[LOCAL_MCP_SAVED_KEY_HEADER];
    if (typeof pinned === 'string' && pinned.length > 0) {
      const saved = await savedKeyFor(app);
      if (!saved.ok) {
        refuse(res, 401, saved.code, saved.message);
        return false;
      }
      if (saved.token_id !== pinned) {
        refuse(res, 401, 'saved_key_changed', 'The contract key saved for this app changed after it started. '
          + 'Restart the app to use the new one.');
        return false;
      }
      req.headers.authorization = `Bearer ${deps.principalForSavedKey!(saved.token_id)}`;
    }
    noteStart(req, res, app);
    return true;
  };

  const server = createServer((req, res) => {
    Promise.resolve().then(async () => {
      if (await prepare(req, res)) await handler(req, res);
    }).catch((error: unknown) => {
      log('warn', `[mcp] a call on the local MCP door failed: ${messageOf(error)}`);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: { code: 'internal_error', message: 'internal error' } }));
      } else {
        res.destroy();
      }
    });
  });
  server.on('error', (error) => {
    log('warn', `[mcp] the local MCP door at ${where} failed: ${messageOf(error)}`);
  });
  return server;
};

/** Open the door, or return null (and say why) when this realm cannot have one
 *  here; `recued --mcp` then cannot reach this server. Never throws: a missing
 *  door must not stop the server. */
export const openLocalMcpDoor = async (options: OpenLocalMcpDoorOptions): Promise<LocalMcpDoor | null> => {
  const log = options.log ?? ((level, message) => {
    if (level === 'warn') console.warn(message);
    else console.log(message);
  });
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') return openPipeDoor(options, log);
  const path = localMcpDoorPath(options.dbPath, platform, localMcpDoorHome(options.env));
  const skip = (why: string): null => {
    log('warn', `[mcp] no local MCP door at ${path}: ${why}. recued --mcp cannot reach this server.`);
    return null;
  };

  const unavailable = localMcpDoorUnavailable(path, platform);
  if (unavailable !== null) return skip(unavailable);

  // `recursive`: a long realm path's door is in `~/.recued/run`, and `~/.recued`
  // may not exist yet. Whatever this makes is 0700 too.
  const folder = dirname(path);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  } catch (error) {
    return skip(`its folder could not be made (${messageOf(error)})`);
  }
  // A folder this account owns but left open (another umask, a copied realm) is
  // closed; one it does not own, or a link, is refused below.
  const folderStats = lstatOrNull(folder);
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  if (folderStats?.isDirectory() === true && folderStats.uid === uid && (folderStats.mode & 0o077) !== 0) {
    try { chmodSync(folder, 0o700); } catch { /* refused below */ }
  }
  const folderProblem = privateFolderProblem(folder);
  if (folderProblem !== null) return skip(`its folder is not private: ${folderProblem}`);

  if (lstatOrNull(path) !== null) {
    const socketProblem = ownSocketProblem(path);
    if (socketProblem !== null) return skip(`something else is at that path (${socketProblem})`);
    if (await someoneAnswers(path, 1_000)) return skip('another server on this realm already answers there');
    try {
      unlinkSync(path);
    } catch (error) {
      return skip(`the stale socket a stopped server left could not be removed (${messageOf(error)})`);
    }
  }

  const server = createDoorServer(options, log, path);

  try {
    await listen(server, path);
  } catch (error) {
    return skip(`it could not listen (${messageOf(error)})`);
  }
  try {
    chmodSync(path, 0o600);
  } catch (error) {
    await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    try { unlinkSync(path); } catch { /* gone */ }
    return skip(`its socket could not be closed to other accounts (${messageOf(error)})`);
  }
  const inode = lstatOrNull(path)?.ino;
  log('info', `[mcp] local MCP door open at ${path} (recued --mcp pipes here)`);

  let closing: Promise<void> | undefined;
  return {
    path,
    close: () => {
      closing ??= new Promise<void>((resolve) => {
        server.close(() => { resolve(); });
        server.closeAllConnections();
      }).then(() => {
        // Only our own socket: a later server on this realm may have made a new one.
        if (inode !== undefined && lstatOrNull(path)?.ino === inode) {
          try { unlinkSync(path); } catch { /* already gone */ }
        }
      });
      return closing;
    },
  };
};

/** ⛔ D-411 slice 4 — the door on Windows: a named pipe whose name changes each
 *  boot, behind the proof every connection starts with, published with its
 *  secret in the user's own profile (`local-mcp-door-handshake.ts`). */
const openPipeDoor = async (
  options: OpenLocalMcpDoorOptions,
  log: (level: 'info' | 'warn', message: string) => void,
): Promise<LocalMcpDoor | null> => {
  const recordPath = localMcpDoorRecordPath(options.dbPath, options.env ?? process.env);
  const skip = (why: string): null => {
    log('warn', `[mcp] no local MCP door for this realm (${recordPath}): ${why}. recued --mcp cannot reach this server.`);
    return null;
  };
  // Another live server on this realm keeps its door; a record a stopped one left is replaced.
  const existing = readLocalMcpDoorRecord(recordPath);
  if (existing !== null) {
    const answered = await connectThroughLocalMcpDoor(existing, 1_000).then((socket) => {
      socket.destroy();
      return true;
    }, () => false);
    if (answered) return skip('another server on this realm already answers there');
  }

  const pipe = options.pipeName?.() ?? `\\\\.\\pipe\\recued-mcp-${randomBytes(16).toString('hex')}`;
  const record = newLocalMcpDoorRecord(pipe);
  const server = createDoorServer(options, log, pipe);
  /** Connections still proving themselves, so a close can end them too. */
  const proving = new Set<Socket>();
  const front = createNetServer((socket) => {
    proving.add(socket);
    socket.once('close', () => { proving.delete(socket); });
    acceptLocalMcpDoorHello(socket, record, (proven) => {
      proving.delete(proven);
      server.emit('connection', proven);
    });
  });
  front.on('error', (error) => {
    log('warn', `[mcp] the local MCP door at ${pipe} failed: ${messageOf(error)}`);
  });
  try {
    await listen(front, pipe);
  } catch (error) {
    return skip(`its pipe could not be opened (${messageOf(error)})`);
  }
  try {
    mkdirSync(dirname(recordPath), { recursive: true });
    const draft = `${recordPath}.${String(process.pid)}.tmp`;
    writeFileSync(draft, JSON.stringify(record), { mode: 0o600 });
    renameSync(draft, recordPath);
  } catch (error) {
    await new Promise<void>((resolve) => { front.close(() => { resolve(); }); });
    return skip(`its door could not be published (${messageOf(error)})`);
  }
  log('info', `[mcp] local MCP door open at ${pipe} (recued --mcp pipes here; published in ${recordPath})`);

  let closing: Promise<void> | undefined;
  return {
    path: pipe,
    close: () => {
      closing ??= new Promise<void>((resolve) => {
        front.close(() => { resolve(); });
        for (const socket of proving) socket.destroy();
        server.closeAllConnections();
      }).then(() => {
        // Only our own record: a later server on this realm may have published its own.
        if (readLocalMcpDoorRecord(recordPath)?.pipe === pipe) {
          try { unlinkSync(recordPath); } catch { /* already gone */ }
        }
      });
      return closing;
    },
  };
};
