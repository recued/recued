/** D-411 slice 4 — the local MCP door on Windows, and the proof each connection
 *  to it starts with.
 *
 *  On macOS and Linux the door is a Unix socket in a folder only this account
 *  can open, and both ends check that folder (`local-mcp-door-path.ts`). Windows
 *  has no such socket for Node, so the door is a NAMED PIPE, and a named pipe
 *  cannot be made the owner's alone from Node:
 *  - Node creates it with the default security descriptor: full control for the
 *    creator, SYSTEM and Administrators, READ for everyone else. Another account
 *    can open it read-only, which cannot send a request.
 *  - ⛔ BUT ITS NAME IS PUBLIC. Any account can list `\\.\pipe\`, and while the
 *    server is stopped (a restart, an update) any account may create a pipe of
 *    that name first. A pipe that dialled it would hand that program the key.
 *
 *  So the name changes every boot, and every connection begins with the server
 *  PROVING it is this realm's server before the pipe sends anything:
 *
 *      pipe   → door   RECUED-DOOR/1 <nonce>\n
 *      door   → pipe   RECUED-DOOR/1 <HMAC-SHA256(secret, pipe name, nonce)>\n
 *      …then ordinary HTTP on the same connection.
 *
 *  The secret and the pipe name are written at boot to a file in the user's own
 *  profile (`localMcpDoorRecordPath`: `%LOCALAPPDATA%\recued\run\`, which only the
 *  user, SYSTEM and Administrators can read), whatever folder the realm is in.
 *  A program under another account cannot read it, so it cannot answer the
 *  proof, and the pipe refuses it without sending a key.
 *
 *  ⚠ Light on purpose (`node:` only): the pipe reads this before it decides
 *  whether to load the standalone copy. */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';

export const LOCAL_MCP_DOOR_HELLO = 'RECUED-DOOR/1';
/** Longest first line either end reads before giving up on the connection. */
const MAX_HELLO_BYTES = 256;

/** What a Windows server publishes for its door, each boot. */
export interface LocalMcpDoorRecord {
  readonly v: 1;
  /** `\\.\pipe\recued-mcp-<random>` (on Windows). */
  readonly pipe: string;
  /** base64url of 32 random bytes; the door's proof key. */
  readonly secret: string;
  readonly pid: number;
}

/** A door record from its file, or null for none (or one that is not a record). */
export const readLocalMcpDoorRecord = (file: string): LocalMcpDoorRecord | null => {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf8')) as unknown; } catch { return null; }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.v !== 1 || typeof row.pipe !== 'string' || row.pipe.length === 0) return null;
  if (typeof row.secret !== 'string' || Buffer.from(row.secret, 'base64url').length < 32) return null;
  if (typeof row.pid !== 'number' || !Number.isSafeInteger(row.pid)) return null;
  return { v: 1, pipe: row.pipe, secret: row.secret, pid: row.pid };
};

/** A fresh door: a pipe name and a secret nobody else has seen. */
export const newLocalMcpDoorRecord = (pipe: string): LocalMcpDoorRecord => ({
  v: 1,
  pipe,
  secret: randomBytes(32).toString('base64url'),
  pid: process.pid,
});

/** The proof a door gives for one nonce: bound to its pipe name too. */
export const localMcpDoorProof = (record: Pick<LocalMcpDoorRecord, 'pipe' | 'secret'>, nonce: string): string =>
  createHmac('sha256', Buffer.from(record.secret, 'base64url'))
    .update(`${LOCAL_MCP_DOOR_HELLO}\n${record.pipe}\n${nonce}`, 'utf8')
    .digest('base64url');

/** An error from the handshake: `ERECUEDDOOR` means something answered that could
 *  not prove it is Recued's server (or answered nothing in time). Nothing was sent. */
export class LocalMcpDoorProofError extends Error {
  readonly code = 'ERECUEDDOOR';
  constructor(message: string) {
    super(message);
    this.name = 'LocalMcpDoorProofError';
  }
}

/** Read one line from `socket` (at most `MAX_HELLO_BYTES`), then hand back the
 *  socket paused, with anything read after the line put back.
 *
 *  ⛔ A stream paused explicitly STAYS paused when a later 'data' listener is
 *  attached, so whoever takes the socket next must be followed by a `resume()`
 *  (both ends below do it), or no request ever reaches the HTTP parser. */
const readHelloLine = (socket: Socket, timeoutMs: number): Promise<{ line: string }> => new Promise((resolve, reject) => {
  let buffer = Buffer.alloc(0);
  const done = (error: Error | null, line?: string, rest?: Buffer): void => {
    clearTimeout(timer);
    socket.removeListener('data', onData);
    socket.removeListener('error', onError);
    socket.removeListener('end', onEnd);
    if (error) { reject(error); return; }
    // ⛔ DETACHED AND PAUSED BEFORE THE REST GOES BACK. `unshift` on a flowing
    // stream re-emits 'data' at once, to the listener still attached: this one,
    // which found the same line again and unshifted more, forever, freezing the
    // whole process. One packet holding two lines from any client was enough.
    socket.pause();
    if (rest !== undefined && rest.length > 0) socket.unshift(rest);
    resolve({ line: line! });
  };
  const onData = (chunk: Buffer): void => {
    buffer = Buffer.concat([buffer, chunk]);
    const end = buffer.indexOf(0x0a);
    if (end === -1) {
      if (buffer.length > MAX_HELLO_BYTES) done(new LocalMcpDoorProofError('the first line was too long'));
      return;
    }
    done(null, buffer.subarray(0, end).toString('utf8'), buffer.subarray(end + 1));
  };
  const onError = (error: Error): void => { done(error); };
  const onEnd = (): void => { done(new LocalMcpDoorProofError('it closed before it answered')); };
  const timer = setTimeout(() => { done(new LocalMcpDoorProofError('it did not answer in time')); }, timeoutMs);
  socket.on('data', onData);
  socket.once('error', onError);
  socket.once('end', onEnd);
});

/** The pipe's side: connect to the door `record` names and make it prove itself.
 *  Resolves with the connected socket, ready for HTTP; rejects with the
 *  connection's own error (`ENOENT` when no such pipe exists) or a
 *  `LocalMcpDoorProofError`. Sends nothing secret before the proof checks out. */
export const connectThroughLocalMcpDoor = (
  record: Pick<LocalMcpDoorRecord, 'pipe' | 'secret'>,
  timeoutMs = 3_000,
): Promise<Socket> => new Promise((resolve, reject) => {
  const socket = connect(record.pipe);
  const failed = (error: Error): void => { socket.destroy(); reject(error); };
  socket.once('error', failed);
  socket.once('connect', () => {
    socket.removeListener('error', failed);
    const nonce = randomBytes(24).toString('base64url');
    socket.write(`${LOCAL_MCP_DOOR_HELLO} ${nonce}\n`);
    readHelloLine(socket, timeoutMs).then(({ line }) => {
      const [hello, proof] = line.split(' ');
      const expected = Buffer.from(localMcpDoorProof(record, nonce), 'utf8');
      const presented = Buffer.from(proof ?? '', 'utf8');
      if (hello !== LOCAL_MCP_DOOR_HELLO || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
        failed(new LocalMcpDoorProofError('it could not prove it is Recued\'s server for this realm'));
        return;
      }
      resolve(socket);
      // `http.request` attaches its listeners on the next tick; resume after them.
      setImmediate(() => { if (!socket.destroyed) socket.resume(); });
    }, (error: Error) => { failed(error); });
  });
});

/** The door's side: read the pipe's hello, answer with the proof, then hand the
 *  socket on (to the HTTP server). Anything else is closed unanswered. */
export const acceptLocalMcpDoorHello = (
  socket: Socket,
  record: Pick<LocalMcpDoorRecord, 'pipe' | 'secret'>,
  onProven: (socket: Socket) => void,
  timeoutMs = 2_000,
): void => {
  readHelloLine(socket, timeoutMs).then(({ line }) => {
    const [hello, nonce] = line.split(' ');
    if (hello !== LOCAL_MCP_DOOR_HELLO || nonce === undefined || nonce.length < 16 || nonce.length > 128) {
      socket.destroy();
      return;
    }
    socket.write(`${LOCAL_MCP_DOOR_HELLO} ${localMcpDoorProof(record, nonce)}\n`);
    // The HTTP server attaches its listeners while it takes the connection.
    onProven(socket);
    socket.resume();
  }, () => { socket.destroy(); });
};
