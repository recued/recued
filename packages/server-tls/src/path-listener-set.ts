/** D-148 § A.6 + § A.6.1 — two-listener path-routed orchestrator (W3.4).
 *
 *  Replaces the per-port `createListenerSet` with a per-listener flow
 *  that binds two listeners (LAN port 80 plain HTTP + public port 443
 *  TLS) and fronts both with a `createPathRouter` dispatcher. The
 *  routing table is per-path (via `PathResolution { lan; public }` from
 *  the ExposureState); each listener consults its own bit to decide
 *  whether a path is served on it.
 *
 *  W3.4 ships the substrate alongside the legacy per-port factory; the
 *  legacy `createListenerSet` stays in place and existing tests pass
 *  unchanged. The ExposureState rewires + caller migration land in W3.5;
 *  multi-domain SNI production wiring lands in W3.6. With a certificate per
 *  name (`tls_domain_lookup`, which production always passes) the public
 *  listener speaks https and plain http on its one port (D-425 § 3); the
 *  single-cert `CertChainHolder` is for callers without one.
 *
 *  Listener bind rule per § A.6.1:
 *
 *  ```
 *  LAN listener (plain HTTP, port 80 by default):
 *    bind iff anyPathLan(resolution)
 *  Public listener (https and plain http, port 443 by default):
 *    bind iff anyPathPublic(resolution), or a name opens another program
 *  ```
 *
 *  Both listeners can bind simultaneously (typical non-maintenance
 *  config). `maintenance` preset binds neither. Failure handling per
 *  § P6 risk row carries forward: a listener whose `listen()` rejects
 *  is logged + kept out of the active set; the start does NOT fail —
 *  the Reachability Doctor surfaces the failure per listener.
 *
 *  Cross-listener isolation: each listener builds its own router with
 *  its own `listener` bit, so a path enabled only on the LAN bit
 *  returns 404 (no fingerprint) on the public listener and vice versa.
 *  Enforced at the routing table — not at the port number — which keeps
 *  the channel isolation invariant (`project_mcp_channel_invariant.md`)
 *  intact through path consolidation. */

import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import type { Server as NetServer, Socket } from 'node:net';
import type { SecureContext } from 'node:tls';
import {
  anyPathLan,
  anyPathPublic,
  PATH_ROLES,
  type HostnameCertSource,
  type HostnameTlsTopology,
  type PathResolution,
  type PathRole,
  type TLSDomainCertChain,
  type TLSDomainCertSource,
} from '@recued/contracts';
import type { CertChainHolder } from './cert-chain.js';
import {
  createPathRouter,
  type PathRouterLegacyAlias,
  type PathRouterListener,
} from './path-router.js';
import { createProgramHandover, type NamedPrograms, type ProgramVisitor } from './program-handover.js';
import { withStaffPrograms, type StaffPrograms } from './staff-program.js';
import type { ReceptionPrograms } from './reception-program.js';
import { createTwoWayServer } from './two-way-server.js';
import type {
  CertChain,
  ListenerFailureReason,
  PortRequestHandler,
  PortUpgradeHandler,
} from './types.js';

/** Spec default ports per § A.6 — standard ports universally pass
 *  through firewalls / NAT / corporate proxies / mobile carriers /
 *  tunnel vendors. Tests / dev override to OS-picked port 0. */
export const DEFAULT_LAN_PORT = 80 as const;
export const DEFAULT_PUBLIC_PORT = 443 as const;

/** Default bind address for the LAN listener — `'127.0.0.1'` loopback.
 *
 *  Per spec § A.7.5: "Default LAN bind for port 80 = the primary local
 *  interface IP (e.g., `192.168.1.42`); user can override in Settings →
 *  Server → Network. `127.0.0.1` for 'this machine only' mode (rare,
 *  but useful for dev)." Resolving the primary LAN interface IP is a
 *  runtime concern (`os.networkInterfaces()` + the user's override
 *  from Settings → Server → Network); the substrate cannot do it
 *  decoupled from that runtime state.
 *
 *  This substrate ships the **conservative fallback** so a caller that
 *  forgets to pass a resolved LAN address cannot accidentally over-
 *  expose LAN-only paths (`/ws`, `/mcp`, `/health` under `lan_only`
 *  preset) to every routable interface including WAN / VPN / tunnel
 *  interfaces. Production wiring in W3.5 (bin.ts caller) MUST resolve
 *  the detected LAN IP per § A.7.5 and pass it explicitly via
 *  `lan_bind_address`; using this default in production silently
 *  shrinks reachability to the host alone, which the Reachability
 *  Doctor surfaces. Codex W3.4 P1 fold — original default was the
 *  `'0.0.0.0'` wildcard, which would have bound LAN-only paths on
 *  every interface and broken the LAN/public boundary § A.7.5
 *  encodes. */
export const DEFAULT_LAN_BIND_ADDRESS = '127.0.0.1' as const;
/** Default bind address for the public listener — `'0.0.0.0'` wildcard
 *  so the listener accepts WAN traffic post-port-forward / tunnel.
 *  Spec-aligned per § A.7.5. The per-path resolution table filters
 *  what the public listener actually serves; the wildcard bind is
 *  necessary because the public hostname's DNS A record terminates
 *  on whatever interface the upstream firewall forwards 443 to. */
export const DEFAULT_PUBLIC_BIND_ADDRESS = '0.0.0.0' as const;

/** D-426 § 4 — how many connections may wait in line until this server takes
 *  them. Node's own number is 511, and a waiting room that loads its page again
 *  brings more than that in a moment. Whoever comes beyond it is not told: the
 *  connection asks again after 1, 3 and 7 seconds, and some are cut off. The
 *  system has a most of its own (Linux 4,096, a Mac 128). */
export const CONNECTIONS_IN_LINE = 4096;

export interface HostnameSniBinding {
  hostname: string;
  cert_source: HostnameCertSource;
  tls_topology: HostnameTlsTopology;
}

export type HostnameSniBindingLookup = (servername: string) => HostnameSniBinding | null;

export type SniCertDispatchFailureReason =
  | 'tls_sni_required'
  | 'tls_hostname_unverified'
  | 'tls_topology_not_server_terminated'
  | 'tls_domain_lookup_required'
  | 'tls_domain_unknown'
  | 'tls_cert_source_mismatch';

export type SniCertDispatchResult =
  | { ok: true; entry: TLSDomainCertChain }
  | { ok: false; reason: SniCertDispatchFailureReason };

/** Map a registry `cert_source` onto the `tls_domains` row source the SNI
 *  dispatcher must find. `null` means "this source never serves a cert from the
 *  per-domain store", which fails the handshake closed.
 *
 *  ⛔ EXHAUSTIVE ON PURPOSE. A `Record`-shaped or `if`-chain-with-fallthrough
 *  mapping over a closed vocabulary fails OPEN: a member added later silently
 *  takes the default branch and nothing tells you. The `never` assignment below
 *  turns that into a compile error at the site that has to make the decision. */
export const tlsDomainSourceForHostnameCertSource = (
  source: HostnameCertSource,
): TLSDomainCertSource | null => {
  switch (source) {
    case 'recued_acme':
      return 'pro_acme';
    case 'byo_uploaded':
      return 'byo_upload';
    case 'byo_external':
      // TLS terminates upstream — there is no local cert to dispatch.
      return null;
    case 'recued_acme_custom':
      // D-235 P3 — the fleet issues this one too; it is stored under its own
      // `tls_domains` source so renewal, failure handling and the delegation
      // watch can differ from `pro_acme` without a second field to keep in
      // agreement. The SNI comparison below is what makes the split
      // load-bearing: a row whose stored source disagrees with the registry's
      // closes the connection rather than serving the wrong certificate.
      return 'pro_acme_custom';
    default: {
      const unreachable: never = source;
      return unreachable;
    }
  }
};

export const selectSniCertChain = (options: {
  servername: string;
  hostname_binding_lookup?: HostnameSniBindingLookup;
  tls_domain_lookup?: (servername: string) => TLSDomainCertChain | null;
}): SniCertDispatchResult => {
  const { servername, hostname_binding_lookup, tls_domain_lookup } = options;
  if (!servername) return { ok: false, reason: 'tls_sni_required' };

  if (hostname_binding_lookup) {
    const binding = hostname_binding_lookup(servername);
    if (!binding) return { ok: false, reason: 'tls_hostname_unverified' };
    if (binding.tls_topology !== 'server_terminated') {
      return { ok: false, reason: 'tls_topology_not_server_terminated' };
    }
    if (!tls_domain_lookup) return { ok: false, reason: 'tls_domain_lookup_required' };

    const expectedSource = tlsDomainSourceForHostnameCertSource(binding.cert_source);
    if (!expectedSource) return { ok: false, reason: 'tls_topology_not_server_terminated' };

    const entry = tls_domain_lookup(binding.hostname || servername);
    if (!entry || !entry.cert_pem || !entry.private_key_pem) {
      return { ok: false, reason: 'tls_domain_unknown' };
    }
    if (entry.source !== expectedSource) {
      return { ok: false, reason: 'tls_cert_source_mismatch' };
    }
    return { ok: true, entry };
  }

  if (!tls_domain_lookup) return { ok: false, reason: 'tls_domain_lookup_required' };
  const entry = tls_domain_lookup(servername);
  if (!entry || !entry.cert_pem || !entry.private_key_pem) {
    return { ok: false, reason: 'tls_domain_unknown' };
  }
  return { ok: true, entry };
};

export interface PathListenerSetOptions {
  /** Per-path resolution table from the ExposureState. The source of
   *  truth for which listener serves which path; each listener consults
   *  its own bit on each per-role entry. */
  resolution: Record<PathRole, PathResolution>;
  /** Per-role request handler map. Roles whose handler is omitted yield
   *  a generic 404 from the dispatcher (no fingerprint of which roles
   *  are wired). */
  handlers: Partial<Record<PathRole, PortRequestHandler>>;
  /** Per-role upgrade handler map. The `ws` role's real WebSocket
   *  handshake arrives via `server.on('upgrade', ...)` — this map
   *  routes upgrades by path role exactly like the request map. Roles
   *  whose upgrade handler is omitted yield a raw HTTP/1.1 404 +
   *  socket close from the dispatcher. */
  upgradeHandlers?: Partial<Record<PathRole, PortUpgradeHandler>>;
  /** D-148 W3.5b — optional legacy alias map. Threaded into both
   *  listeners' `createPathRouter` calls so existing path shapes
   *  (`/auth/pair`, `/status*`, `/v1/webhooks/*`,
   *  `/v1/connection/webhook/*`) keep dispatching to the
   *  appropriate role while the W3.5b production migration lands.
   *  Substrate tests leave this unset. */
  legacyAliases?: ReadonlyArray<PathRouterLegacyAlias>;
  /** D-148 follow-up #7 — bare-root request handler. Threaded ONLY
   *  onto the public listener; the LAN listener never sees it. When
   *  set, the public dispatcher invokes this for exact `path === '/'`
   *  requests ahead of role lookup. Production wiring supplies the
   *  bare-302 redirect handler that responds with HTTP 302 +
   *  `Location: https://app.recued.com/` for `<handle>.recued.net`
   *  Host headers, and a generic 404 for anything else (BYO custom
   *  domain, bare apex, multi-label subdomain). Unset → public-listener
   *  bare `/` 404s as today. */
  rootHandler?: PortRequestHandler;
  /** Offline-pairing convenience — bare-root (`/`) handler threaded ONLY
   *  onto the LAN listener (the mirror of `rootHandler`, which is public-
   *  only). Production supplies a handler that 302-redirects the operator's
   *  bare LAN `/` to the embedded webclient at `/webclient/` when a verified
   *  bundle is present, so a self-hoster can pair to their own server
   *  offline. Unset → LAN bare `/` 404s as today. */
  lanRootHandler?: PortRequestHandler;
  /** One certificate for every name, for callers that have no certificate
   *  per name. While it holds one, the public listener speaks https only, and
   *  reads through the holder so rotation is a pointer swap with no re-bind.
   *
   *  ⛔ Production creates it EMPTY and never fills it, and until 2026-12-25
   *  an empty holder made the public listener plain http for good: no name
   *  was ever served over https, whatever certificates the server held
   *  (D-425 § 3). `tls_domain_lookup` decides now. */
  cert_chain: CertChainHolder;
  /** D-148 W3.6 — optional per-handshake `SNICallback` lookup. When
   *  provided, the public listener routes every TLS handshake through
   *  `lookup(servername)` for per-domain cert dispatch. Unknown
   *  ServerName → connection close (the SNICallback signals the
   *  failure rather than serving the bootstrap cert with a mismatch
   *  warning). It is asked at every handshake, so a certificate counts from
   *  the moment it is stored. When omitted, the listener falls back to
   *  single-cert flow (legacy behavior reading through `cert_chain`).
   *
   *  Synchronous: one SQLite point query and a `Map.get()` per handshake.
   *  What needs waiting for, a key that is still encrypted, is
   *  `tls_domain_prepare`'s. */
  tls_domain_lookup?: (servername: string) => TLSDomainCertChain | null;
  /** Makes a certificate ready that `tls_domain_lookup` does not find yet
   *  though the server holds it: its private key is decrypted when it is first
   *  needed, not at boot. Awaited once per handshake that found none, then the
   *  lookup is asked again. */
  tls_domain_prepare?: (servername: string) => Promise<void>;
  /** D-152 P0 — optional multi-hostname registry gate. When supplied,
   *  every TLS handshake first reads the hostname registry binding for
   *  the ClientHello ServerName. Only enabled + ownership-verified +
   *  `server_terminated` hostnames may continue to the per-domain cert
   *  lookup. The resulting hostname cert source is also checked against
   *  the `tls_domains` row source (`recued_acme`→`pro_acme`,
   *  `byo_uploaded`→`byo_upload`) so a verified hostname cannot serve a
   *  cert from the wrong provenance. Unknown / pending / upstream-
   *  terminated hostnames close the TLS handshake instead of falling
   *  through to the bootstrap cert. */
  hostname_binding_lookup?: HostnameSniBindingLookup;
  /** D-425 — names that open another program on this computer. Asked by the
   *  PUBLIC listener only: the port for the owner's own network does not
   *  choose by name. */
  named_programs?: NamedPrograms;
  /** D-426 — shares Reception's public switch. A path never opens a port. */
  reception_programs?: ReceptionPrograms;
  /** Who visits either kind, when a proxy in front of Recued says so. */
  program_visitor?: ProgramVisitor;
  staff_programs?: StaffPrograms;
  /** Port for the LAN listener. Defaults to standard port 80. Pass 0
   *  in tests so the OS picks a free port. */
  lan_port?: number;
  /** Bind address for the LAN listener. Production callers (W3.5
   *  bin.ts) MUST pass the detected primary LAN-routable interface IP
   *  per § A.7.5 (e.g., `'192.168.1.42'`); otherwise LAN-only paths
   *  are reachable only from the host itself. Defaults to
   *  `DEFAULT_LAN_BIND_ADDRESS` (`'127.0.0.1'` — the safe fallback)
   *  rather than the `'0.0.0.0'` wildcard so a forgotten override
   *  cannot over-expose LAN-only paths to WAN / VPN / tunnel
   *  interfaces. */
  lan_bind_address?: string;
  /** Port for the public listener. Defaults to standard port 443. */
  public_port?: number;
  /** Bind address for the public listener. Defaults to `'0.0.0.0'`
   *  (`DEFAULT_PUBLIC_BIND_ADDRESS`) so it accepts WAN traffic post-
   *  port-forward / tunnel. The per-path resolution table filters
   *  what the public listener serves; the bind is intentionally
   *  wildcard so the public hostname's DNS A record terminates on
   *  whatever interface the upstream firewall forwards 443 to. */
  public_bind_address?: string;
  /** Optional structured logger. Receives one entry per lifecycle
   *  transition (bind / unbind / failure) + per-handler failure. The
   *  dispatcher's own diagnostic logs flow through the same callback. */
  log?: (
    level: 'info' | 'warn' | 'error',
    msg: string,
    data?: Record<string, unknown>,
  ) => void;
}

export interface PathListenerStatus {
  /** Which listener this row describes. */
  listener: PathRouterListener;
  /** Resolved bound port (request port 0 yields the OS-picked port). */
  port: number;
  /** True iff the listener is actively bound. False when the listener
   *  was elected off (no path enabled for this listener's bit) OR when
   *  bind failed. */
  listening: boolean;
  /** The interface the listener bound to. Null when not bound. */
  bind_address: string | null;
  /** True iff the listener speaks https, for the names it has a certificate
   *  for. False for plaintext binds (LAN listener always; public listener when
   *  it has nowhere to get a certificate from). */
  tls: boolean;
  /** Closed-list failure reason when `listening === false` and the
   *  listener was supposed to bind (i.e., at least one path enabled
   *  for the listener's bit). Surfaces in the Reachability Doctor. */
  failure?: ListenerFailureReason;
}

export interface PathListenerSet {
  /** Start both listeners (the ones whose bind rule says they should
   *  serve). Listeners that fail to bind are recorded under `failure`
   *  but don't reject the promise. */
  start(): Promise<PathListenerStatus[]>;
  /** D-148 exposure-flip robustness — apply a new per-path resolution to
   *  the ALREADY-RUNNING set WITHOUT tearing down listeners that stay up.
   *
   *  The dispatcher reads `resolution[role][listener]` live on every
   *  request/upgrade, so a routing change (e.g., reception toggled on for
   *  LAN) takes effect by mutating the shared resolution in place — no
   *  router rebuild, no listening-socket close. Only a listener whose
   *  bind decision actually flips is touched: off→on binds a fresh
   *  listener, on→off force-closes the retired one (its connections are
   *  intentionally going away). A listener that stays up (the common case
   *  for a path content-flip) is left exactly as-is — which is what keeps
   *  a live control WS from wedging the rebind via a `server.close()` that
   *  blocks forever on the never-draining upgraded socket. */
  /** @param ports Optional live port override. Omitted ⇒ the ports this set
   *  was constructed with. ⛔ A listener whose port CHANGES is stopped and
   *  rebound — a bound socket cannot move ports any more than it can move
   *  addresses — and ONLY that listener is touched. */
  applyResolution(
    next: Record<PathRole, PathResolution>,
    ports?: { lan?: number; public?: number },
  ): Promise<PathListenerStatus[]>;
  /** Stop every active listener and drop every connection still open on it.
   *  ⛔ FORCED, NOT GRACEFUL. This used to let pending requests drain and
   *  leave the deadline to the caller, but `server.close()` waits for every
   *  open connection and an AI app's MCP event stream never ends on its own.
   *  The stop then ran until the restart drain's close_ws deadline, and an
   *  update refuses to swap when a drain step does not finish: on 2026-10-26
   *  a Cline session's stream turned two updates on the owner's server into
   *  nothing. The drain reaches this only after it has stopped taking
   *  requests and awaited in-flight runs, so what is left is streams and idle
   *  sockets; a client that reconnects reaches the next process. */
  stop(): Promise<void>;
  /** Per-listener status snapshot. Reads in-memory state — no IO. */
  status(): PathListenerStatus[];
}

const LAN_LISTENER: PathRouterListener = 'lan';
const PUBLIC_LISTENER: PathRouterListener = 'public';

/** Reduce a Node `listen()` error to one of the closed-list failure
 *  reasons. The Reachability Doctor maps each reason to a remediation
 *  hint. Same taxonomy as legacy listener-set so the doctor's renderer
 *  doesn't need to special-case the path-routed flow. */
const classifyListenError = (err: unknown): ListenerFailureReason => {
  const code = (err as { code?: string } | null | undefined)?.code;
  if (code === 'EADDRINUSE') return 'port_in_use';
  if (code === 'EACCES') return 'permission_denied';
  if (code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND' || code === 'EAFNOSUPPORT') return 'address_unreachable';
  return 'unknown';
};

interface ActivePathListener {
  listener: PathRouterListener;
  server: NetServer;
  bind_address: string;
  port: number;
  tls: boolean;
  /** Live sockets on this listener, tracked via the server's `connection`
   *  event. Needed for a FORCED close: Node's `server.close()` blocks on
   *  any open connection and `closeAllConnections()` does NOT drop an
   *  upgraded (WebSocket) socket — so a stopping listener destroys these
   *  directly to release the bind. */
  sockets: Set<Socket>;
}

/** Lazy-import keeps node:tls out of the substrate's top-level imports — it is
 *  only loaded when at least one TLS handshake fires. */
const secureContext = (
  cert: string,
  key: string,
  cb: (err: Error | null, ctx?: SecureContext) => void,
): void => {
  void import('node:tls')
    .then(({ createSecureContext }) => createSecureContext({ cert, key }))
    .then((ctx) => cb(null, ctx), (err: unknown) => cb(err as Error));
};

/** Build the two-listener orchestrator. The set is dormant until
 *  `.start()` — listener servers are constructed at start time, not at
 *  factory time, so a `cert_chain.rotate(...)` between factory and start
 *  is observed by the public listener's initial bind. */
export const createPathListenerSet = (options: PathListenerSetOptions): PathListenerSet => {
  const {
    resolution,
    handlers,
    upgradeHandlers,
    legacyAliases,
    rootHandler,
    lanRootHandler,
    cert_chain,
    tls_domain_lookup,
    tls_domain_prepare,
    hostname_binding_lookup,
    named_programs,
    reception_programs,
    program_visitor,
    staff_programs,
    lan_port = DEFAULT_LAN_PORT,
    lan_bind_address = DEFAULT_LAN_BIND_ADDRESS,
    public_port = DEFAULT_PUBLIC_PORT,
    public_bind_address = DEFAULT_PUBLIC_BIND_ADDRESS,
    log,
  } = options;

  const active = new Map<PathRouterListener, ActivePathListener>();
  const failures = new Map<PathRouterListener, ListenerFailureReason>();

  const publicWanted = (): boolean => anyPathPublic(resolution) || named_programs?.any() === true || staff_programs?.any() === true;

  const usableChain = (): CertChain | null => {
    const chain = cert_chain.current();
    return chain && chain.cert_pem && chain.private_key_pem ? chain : null;
  };

  /** Wrap the dispatcher so a handler-returned rejected promise lands
   *  a controlled 500 response + log instead of bubbling to the
   *  process as an unhandled rejection. Mirrors the same fold the
   *  legacy listener-set received (Codex P1 #2 there) — modern Node
   *  can terminate the server on `Promise<void>` rejections. */
  const safeDispatch = (
    requestHandler: PortRequestHandler,
    listener: PathRouterListener,
  ): ((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void) => {
    return (req, res) => {
      let result: void | Promise<void>;
      try {
        result = requestHandler(req, res);
      } catch (err) {
        respondToHandlerFailure(res, err, listener);
        return;
      }
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch((err) => respondToHandlerFailure(res, err, listener));
      }
    };
  };

  const respondToHandlerFailure = (
    res: import('node:http').ServerResponse,
    err: unknown,
    listener: PathRouterListener,
  ): void => {
    log?.('error', 'path listener handler failed', {
      listener,
      error: err instanceof Error ? err.message : String(err),
    });
    if (res.writableEnded || res.headersSent) {
      try { res.end(); } catch { /* socket already closed */ }
      return;
    }
    try {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: { code: 'internal_error' } }));
    } catch { /* socket already closed */ }
  };

  const buildLanServer = (): HttpServer => {
    const router = createPathRouter({
      resolution,
      handlers,
      upgradeHandlers,
      ...(legacyAliases ? { legacyAliases } : {}),
      // Offline-pairing convenience — the LAN-only bare-`/` handler. Threading
      // it here (not into `buildPublicServer`) is the structural mirror of the
      // public `rootHandler`: LAN bare `/` lands the operator on their own
      // embedded webclient; the public bare `/` redirects a stranger to
      // app.recued.com.
      ...(lanRootHandler ? { lanRootHandler } : {}),
      listener: LAN_LISTENER,
      log,
    });
    const httpServer = createHttpServer(safeDispatch(router.request, LAN_LISTENER));
    httpServer.on('upgrade', router.upgrade);
    return httpServer;
  };

  /** The public listener's certificate for one handshake. */
  const answerSni = (
    servername: string,
    cb: (err: Error | null, ctx?: SecureContext) => void,
  ): void => {
    // W3.6 multi-domain dispatch — route the per-handshake ServerName through
    // `tls_domain_lookup` for per-domain cert resolution. Unknown domain →
    // close the connection by signalling an error to the callback (Node's TLS
    // layer aborts the handshake without serving the bootstrap cert).
    if (tls_domain_lookup || hostname_binding_lookup) {
      const select = (): SniCertDispatchResult => selectSniCertChain({
        servername,
        ...(hostname_binding_lookup ? { hostname_binding_lookup } : {}),
        ...(tls_domain_lookup ? { tls_domain_lookup } : {}),
      });
      const answer = (selected: SniCertDispatchResult): void => {
        if (!selected.ok) {
          cb(new Error(selected.reason));
          return;
        }
        // Codex W3.6 P1 #3 fold — intermediates MUST be concatenated into the
        // `cert` value, NOT placed in `ca`. `ca` configures trusted CAs for
        // **client** cert verification; the server's chain sent to browsers
        // comes from `cert`. Concatenating the leaf + chain into `cert` is the
        // canonical multi-PEM pattern for `tls.createSecureContext`.
        const { cert_pem, chain_pem, private_key_pem } = selected.entry;
        secureContext(chain_pem ? `${cert_pem}\n${chain_pem}` : cert_pem, private_key_pem, cb);
      };
      try {
        const selected = select();
        if (selected.ok || selected.reason !== 'tls_domain_unknown' || !tls_domain_prepare) {
          answer(selected);
          return;
        }
      } catch (err) {
        cb(err as Error);
        return;
      }
      void tls_domain_prepare(servername).then(select)
        .then(answer, (err: unknown) => cb(err as Error));
      return;
    }
    // Legacy single-cert flow — read through the holder so rotation propagates
    // without a re-bind. Used by tests + pre-W3.6 dev configs.
    const c = cert_chain.current();
    if (!c || !c.cert_pem || !c.private_key_pem) {
      cb(new Error('tls_cert_unavailable'));
      return;
    }
    secureContext(c.cert_pem, c.private_key_pem, cb);
  };

  // Share the limits across HTTP, HTTPS and upgrades, even when the public port moves.
  const handover = named_programs || reception_programs
    ? createProgramHandover({
        ...(named_programs ? { programs: named_programs } : {}),
        ...(reception_programs ? { reception: {
          portFor: (word) => reception_programs.portFor(word),
          isPaused: () => reception_programs.isPaused(),
          isPublic: () => resolution.reception.public,
        } } : {}),
        ...(program_visitor ? { visitorOf: program_visitor } : {}),
        isOwnPort: (port) => [...active.values()].some((entry) => entry.port === port),
        ...(log ? { log } : {}),
      })
    : undefined;

  const buildPublicServer = (): { server: NetServer; tls: boolean } => {
    const router = createPathRouter({
      resolution,
      handlers,
      upgradeHandlers,
      ...(legacyAliases ? { legacyAliases } : {}),
      // D-148 FU#7 — root handler is public-only. Threading it here
      // (not into the LAN router below) is the structural enforcement
      // of "LAN visitors are the user themselves; no stranger to
      // redirect to app.recued.com".
      ...(rootHandler ? { rootHandler } : {}),
      listener: PUBLIC_LISTENER,
      log,
    });
    const route = staff_programs ? withStaffPrograms(staff_programs, router.request,
      (port) => [...active.values()].some((entry) => entry.port === port)) : router.request;
    const request = safeDispatch(handover?.request(route) ?? route, PUBLIC_LISTENER);
    const upgrade = handover?.upgrade(router.upgrade) ?? router.upgrade;
    const chain = usableChain();
    if (chain) {
      // One certificate for every name: https only. The bootstrap `cert` + `key`
      // are what a caller without a ServerName gets.
      const httpsServer = createHttpsServer(
        { SNICallback: answerSni, cert: chain.cert_pem, key: chain.private_key_pem },
        request,
      );
      httpsServer.on('upgrade', upgrade);
      return { server: httpsServer, tls: true };
    }
    const httpServer = createHttpServer(request);
    httpServer.on('upgrade', upgrade);
    // Nowhere to get a certificate from: plain http is all it can speak.
    if (!tls_domain_lookup) return { server: httpServer, tls: false };
    // A certificate per name. No default one: a caller that names nothing, or
    // a name this server holds no certificate for, is closed rather than
    // served a mismatch warning (§ A.6.3).
    const httpsServer = createHttpsServer({ SNICallback: answerSni }, request);
    httpsServer.on('upgrade', upgrade);
    return { server: createTwoWayServer({ plain: httpServer, secure: httpsServer }), tls: true };
  };

  const startListener = (
    listener: PathRouterListener,
    shouldBind: boolean,
    port: number,
    bind_address: string,
    build: () => { server: NetServer; tls: boolean },
  ): Promise<PathListenerStatus> => {
    if (!shouldBind) {
      // Listener elected off — no path enabled for this listener's
      // bit. Status row carries listening=false with no failure (off
      // is not a failure mode, just an explicit non-bind decision).
      return Promise.resolve({
        listener,
        port,
        listening: false,
        bind_address: null,
        tls: false,
      });
    }
    let built: { server: NetServer; tls: boolean };
    try {
      built = build();
    } catch (err) {
      failures.set(listener, 'tls_load_failed');
      log?.('error', 'path listener build failed', {
        listener,
        error: err instanceof Error ? err.message : String(err),
      });
      return Promise.resolve({
        listener,
        port,
        listening: false,
        bind_address,
        tls: false,
        failure: 'tls_load_failed',
      });
    }
    const { server, tls } = built;
    // Track every socket so stopping the listener can drop live
    // connections — `server.close()` blocks on them and Node's
    // `closeAllConnections()` misses upgraded WS sockets. The `connection`
    // event fires for ALL inbound sockets (before any HTTP upgrade), so
    // this set captures WS sockets too.
    const sockets = new Set<Socket>();
    server.on('connection', (s: Socket) => {
      sockets.add(s);
      s.once('close', () => sockets.delete(s));
    });
    return new Promise<PathListenerStatus>((resolve) => {
      const onError = (err: unknown): void => {
        const failure = classifyListenError(err);
        failures.set(listener, failure);
        log?.('error', 'path listener bind failed', {
          listener,
          port,
          bind: bind_address,
          code: (err as { code?: string } | null)?.code,
        });
        try { server.close(); } catch { /* swallow — listener never bound */ }
        resolve({
          listener,
          port,
          listening: false,
          bind_address,
          tls,
          failure,
        });
      };
      server.once('error', onError);
      server.listen({ port, host: bind_address, backlog: CONNECTIONS_IN_LINE }, () => {
        server.removeListener('error', onError);
        const addr = server.address();
        const resolvedPort = typeof addr === 'object' && addr ? addr.port : port;
        active.set(listener, {
          listener,
          server,
          bind_address,
          port: resolvedPort,
          tls,
          sockets,
        });
        failures.delete(listener);
        log?.('info', 'path listener bound', {
          listener,
          port: resolvedPort,
          bind: bind_address,
          tls,
        });
        resolve({
          listener,
          port: resolvedPort,
          listening: true,
          bind_address,
          tls,
        });
      });
    });
  };

  const stopListener = (listener: PathRouterListener): Promise<void> => {
    const entry = active.get(listener);
    if (!entry) return Promise.resolve();
    return new Promise<void>((resolve) => {
      entry.server.close(() => {
        active.delete(listener);
        log?.('info', 'path listener unbound', { listener });
        resolve();
      });
      // A listener stops only when its connections are meant to go: its
      // resolution bit flipped off, its port or TLS mode moved, or the whole
      // set is stopping. Drop them so `close()` completes instead of
      // blocking forever on a WebSocket or an event stream that never ends
      // on its own. ⛔ There is deliberately no graceful variant: the one
      // caller that had it was `stop()`, and that is what held updates open
      // (see `PathListenerSet.stop`). Destroy the tracked sockets directly:
      // Node's `closeAllConnections()` does NOT drop an upgraded (WebSocket)
      // socket, so tracking + destroy is the only reliable release path.
      for (const s of entry.sockets) {
        try { s.destroy(); } catch { /* already destroyed */ }
      }
    });
  };

  const buildStatus = (listener: PathRouterListener): PathListenerStatus => {
    const entry = active.get(listener);
    if (entry) {
      return {
        listener,
        port: entry.port,
        listening: true,
        bind_address: entry.bind_address,
        tls: entry.tls,
      };
    }
    const failure = failures.get(listener);
    // Off-by-resolution → no failure recorded; render listening=false
    // with the configured port + null bind_address.
    const shouldBind = listener === LAN_LISTENER ? anyPathLan(resolution) : publicWanted();
    const status: PathListenerStatus = {
      listener,
      port: listener === LAN_LISTENER ? lan_port : public_port,
      listening: false,
      bind_address: shouldBind ? (listener === LAN_LISTENER ? lan_bind_address : public_bind_address) : null,
      tls: false,
    };
    if (failure) status.failure = failure;
    return status;
  };

  return {
    start: async () => {
      const out: PathListenerStatus[] = [];
      // Sequential to mirror the legacy listener-set ordering — TLS
      // load happens once on the public listener; LAN is plaintext
      // and never contends for the cert.
      out.push(
        await startListener(
          LAN_LISTENER,
          anyPathLan(resolution),
          lan_port,
          lan_bind_address,
          () => ({ server: buildLanServer(), tls: false }),
        ),
      );
      out.push(
        await startListener(
          PUBLIC_LISTENER,
          publicWanted(),
          public_port,
          public_bind_address,
          () => buildPublicServer(),
        ),
      );
      return out;
    },
    applyResolution: async (
      next: Record<PathRole, PathResolution>,
      ports?: { lan?: number; public?: number },
    ) => {
      // (1) Update the shared resolution IN PLACE. Both dispatchers
      // (LAN + public) read `resolution[role][listener]` live on every
      // request/upgrade through this same object reference, so the new
      // path set is served the instant the assignment lands — no router
      // rebuild, no socket teardown. Shallow-copy each entry so a later
      // caller mutation of `next` can't reach into the live router.
      for (const role of PATH_ROLES) {
        resolution[role] = { lan: next[role].lan, public: next[role].public };
      }
      // (2) Reconcile only the listeners whose bind decision flipped.
      // A listener that stays up is never touched — that's what keeps a
      // live control WS from wedging the rebind. A listener going off→on
      // binds fresh; on→off force-closes (its connections are leaving).
      const reconcile = async (
        listener: PathRouterListener,
        shouldBind: boolean,
        port: number,
        bind_address: string,
        build: () => { server: NetServer; tls: boolean },
        wantsTls: boolean,
      ): Promise<PathListenerStatus> => {
        const isUp = active.has(listener);
        // off→on (incl. retry after a prior bind failure): bind fresh.
        if (shouldBind && !isUp) {
          return startListener(listener, true, port, bind_address, build);
        }
        // Intentionally off: drop the listener if it's up, and clear any
        // stale failure (the old full-rebuild path got a fresh failures
        // map each transition; the in-place path must clear it itself).
        if (!shouldBind) {
          if (isUp) await stopListener(listener);
          failures.delete(listener);
          return buildStatus(listener);
        }
        // up→up: the live router already reflects the new resolution from
        // step (1), so a CONTENT flip touches no socket. The one case that
        // still needs a rebuild is a TLS-mode flip (plaintext↔https): the
        // server type is baked at `build()` time and can't be swapped on a
        // live socket. The old full-rebuild path re-read the cert holder
        // every apply, so preserve that — rebuild only this listener when
        // its bound mode no longer matches the cert holder.
        const entry = active.get(listener)!;
        // ⛔ A PORT CHANGE IS THE SAME SHAPE AS A TLS-MODE FLIP: the socket is
        // bound to a number that cannot be swapped underneath it, so this one
        // listener is stopped and rebound. The OTHER listener is untouched —
        // which is what keeps a live control WS on the LAN side from wedging
        // the rebind, the failure the in-place path exists to avoid.
        //
        // ⚠ STOP-THEN-START, so a bind failure on the new port leaves this
        // listener DOWN with a recorded failure rather than silently serving
        // the old one. `startListener` resolves with `{ listening: false,
        // failure }` instead of throwing, so the set and the process survive
        // and the owner can set the port back. ⚠ Binding the new port BEFORE
        // dropping the old would close that window; it needs the active map to
        // hold two sockets for one listener, which it cannot express today.
        // ⚠⚠ PORT 0 MEANS "OS PICKS" AND NEVER EQUALS WHAT WE BOUND. A naive
        // `entry.port !== port` therefore reported a change on EVERY apply for
        // an ephemeral-port listener — rebuilding the LAN socket on every
        // exposure flip and destroying the in-place guarantee this whole branch
        // exists for. Caught by the two tests that guard exactly that ("port
        // stable", "does NOT wedge while a live WS is held").
        const portMoved = port !== 0 && entry.port !== port;
        if (entry.tls !== wantsTls || portMoved) {
          await stopListener(listener);
          return startListener(listener, true, port, bind_address, build);
        }
        return buildStatus(listener);
      };
      // What `buildPublicServer` would build now. LAN is always plaintext.
      const publicWantsTls = usableChain() !== null || tls_domain_lookup !== undefined;
      const out: PathListenerStatus[] = [];
      out.push(
        await reconcile(
          LAN_LISTENER,
          anyPathLan(resolution),
          ports?.lan ?? lan_port,
          lan_bind_address,
          () => ({ server: buildLanServer(), tls: false }),
          false,
        ),
      );
      out.push(
        await reconcile(
          PUBLIC_LISTENER,
          publicWanted(),
          ports?.public ?? public_port,
          public_bind_address,
          () => buildPublicServer(),
          publicWantsTls,
        ),
      );
      return out;
    },
    stop: async () => {
      const listeners = Array.from(active.keys());
      await Promise.all(listeners.map((l) => stopListener(l)));
    },
    status: () => [LAN_LISTENER, PUBLIC_LISTENER].map(buildStatus),
  };
};
