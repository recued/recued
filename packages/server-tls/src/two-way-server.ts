/** D-425 § 3 — one port for both ways a connection can open: https, for every
 *  name whose certificate this server holds, and plain http, which a proxy in
 *  front of it sends.
 *
 *  Both are right on the same port, and which one comes is the caller's choice.
 *  Choosing at the bind instead was the defect: the public port asked once
 *  whether it had a certificate, was told no, and spoke plain http for good.
 *
 *  The first byte tells them apart. TLS opens with a handshake record (0x16),
 *  and no http request can start with that byte. */

import { createServer, type Server as NetServer, type Socket } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Server as HttpsServer } from 'node:https';

const TLS_HANDSHAKE_RECORD = 0x16;

/** How long a connection may stay open without saying anything. After its
 *  first byte the timeouts of the http or https server count. */
export const FIRST_BYTE_TIMEOUT_MS = 30_000;

/** The server to listen with. `plain` and `secure` must not listen themselves:
 *  they are handed their connections. */
export const createTwoWayServer = (options: {
  plain: HttpServer;
  secure: HttpsServer;
  first_byte_timeout_ms?: number;
}): NetServer => {
  const { plain, secure, first_byte_timeout_ms = FIRST_BYTE_TIMEOUT_MS } = options;

  // ⛔ Node ends a half-sent request (`headersTimeout`, `requestTimeout`) from a
  // timer it starts when a server begins to listen. These two never do, so
  // without this a caller could hold a connection open for ever.
  plain.emit('listening');
  secure.emit('listening');

  // What Node's own http server listens with.
  const server = createServer({ allowHalfOpen: true, noDelay: true }, (socket: Socket) => {
    const silent = setTimeout(() => socket.destroy(), first_byte_timeout_ms);
    silent.unref();
    socket.once('close', () => clearTimeout(silent));
    // The server it is handed to has its own; this one covers the time before.
    socket.on('error', () => { /* the socket destroys itself */ });

    let handed = false;
    const onReadable = (): void => {
      const first = socket.read(1) as Buffer | null;
      if (first === null) return;
      handed = true;
      socket.removeListener('readable', onReadable);
      clearTimeout(silent);
      socket.unshift(first);
      if (first[0] === TLS_HANDSHAKE_RECORD) {
        // As Node's own https server: a caller that hangs up in the middle of
        // the handshake is gone at once, not when that times out (2 minutes).
        socket.allowHalfOpen = false;
        secure.emit('connection', socket);
        return;
      }
      plain.emit('connection', socket);
    };
    socket.on('readable', onReadable);
    socket.once('end', () => {
      // The caller left without a word.
      if (!handed) socket.destroy();
    });
  });

  server.once('close', () => {
    // Stops the timers started above.
    plain.close();
    secure.close();
  });
  return server;
};
