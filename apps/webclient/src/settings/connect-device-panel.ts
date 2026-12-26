/** Settings — Server — Connect a device: the mount.
 *
 *  Renders `buildConnectDevicePlaces` + `hostedAppNote`. All wording and every
 *  decision about what is safe to offer lives in `connect-device.ts`; this file
 *  only puts it on screen, so the copy stays testable without a DOM.
 *
 *  ⚠ The certificate read is FIRE-AND-FORGET and starts as `null` (= nobody
 *  asked), not `[]` (= asked, none configured). Rendering the unread state as
 *  "you have no certificate" would be asserting a fact this panel had not
 *  fetched — the same mistake as calling an unprobed server unreachable. */

import {
  certificateRoutes,
  CERTIFICATE_ROUTES_HEADING,
  CHECK_FROM_OUTSIDE_AGAIN_LABEL,
  CONNECT_DEVICE_INTRO,
  CHECK_FROM_OUTSIDE_ERROR,
  CHECK_FROM_OUTSIDE_RUNNING_LABEL,
  CHECK_CONNECTION_LABEL,
  connectionCheckNote,
  connectionCheckSummary,
  type ConnectionCheckResult,
  CHECK_CONNECTION_RUNNING_NOTE,
  PAIRING_COMMAND,
  pairingSteps,
  PAIRING_FIRST_DEVICE_NOTE,
  proCertificateNote,
  buildConnectDevicePlaces,
  hostedAppNote,
  type ConnectDeviceFacts,
  type ConnectDevicePlaceCard,
} from './connect-device.js';
import { CONNECT_DEVICE_WORKSPACE_STYLES } from './connect-device-workspace-styles.js';

export const CONNECT_DEVICE_PANEL_ATTR = 'data-recued-connect-device-panel';
export const CONNECT_DEVICE_PLACE_ATTR = 'data-recued-connect-device-place';
export const CONNECT_DEVICE_ROUTES_ATTR = 'data-recued-connect-device-routes';
export const CONNECT_DEVICE_STEPS_ATTR = 'data-recued-connect-device-steps';
export const CONNECT_DEVICE_STEP_DONE_ATTR = 'data-recued-connect-device-step-done';
export const CONNECT_DEVICE_STEP_KEY_ATTR = 'data-recued-connect-device-step-key';
export const CONNECT_DEVICE_CHECK_BTN_ATTR = 'data-recued-connect-device-check';
export const CONNECT_DEVICE_CHECK_ERROR_ATTR = 'data-recued-connect-device-check-error';
export const CONNECT_DEVICE_CHECK_STATUS_ATTR = 'data-recued-connect-device-check-status';
export const CONNECT_DEVICE_STATE_ATTR = 'data-recued-connect-device-state';
export const CONNECT_DEVICE_NOTE_ATTR = 'data-recued-connect-device-note';
export const CONNECT_DEVICE_EXPOSURE_CHECK_BTN_ATTR =
  'data-recued-connect-device-exposure-check';
export const CONNECT_DEVICE_EXPOSURE_CHECK_ERROR_ATTR =
  'data-recued-connect-device-exposure-check-error';
export const CONNECT_DEVICE_HERE_CHECK_BTN_ATTR =
  'data-recued-connect-device-here-check';
export const CONNECT_DEVICE_PAIRING_ATTR = 'data-recued-connect-device-pairing';
export const CONNECT_DEVICE_PROBE_DETAIL_ATTR =
  'data-recued-connect-device-probe-detail';
export const CONNECT_DEVICE_HOSTED_NOTE_ATTR = 'data-recued-connect-device-hosted';
/** D-273 — the port-mapping control on the router step. */
export const CONNECT_DEVICE_STEP_ACTION_ATTR =
  'data-recued-connect-device-step-action';
export const CONNECT_DEVICE_STEP_ACTION_ERROR_ATTR =
  'data-recued-connect-device-step-action-error';
export const CONNECT_DEVICE_STEP_ACTION_STATUS_ATTR =
  'data-recued-connect-device-step-action-status';

/** D-272 — how long a from-this-device reachability verdict stays true.
 *
 *  🔑 IT IS AN ANSWER ABOUT A NETWORK, AND THE DEVICE CAN LEAVE THAT NETWORK
 *  WITHOUT TELLING US. A reader checks at home, closes the laptop, opens it in a
 *  cafe — the page is still mounted and the ✓ is still on screen, now describing
 *  somewhere else. Discarding the verdict on an address change (see
 *  `forgetAddressVerdict`) does not cover this: the address never moved, the
 *  DEVICE did.
 *
 *  ⚠ FIVE MINUTES, AND THE TRADE IS EXPLICIT. Long enough to read the line and
 *  act on it; short enough that a page left open overnight never reports last
 *  night's network. Expiring costs the reader nothing they needed — the copy
 *  falls back to the unchecked wording, which still explains the situation, with
 *  the button right there. Reporting a stale ✓ costs them a wrong belief about
 *  whether their phone will work. */
export const ADDRESS_VERDICT_TTL_MS = 5 * 60_000;

export interface MountConnectDevicePanelOptions {
  host: HTMLElement;
  document?: Document;
  /** Only available when the server settings include Exposure. */
  webclientAccess?: { href: string; reveal(): boolean };
  /** Clock seam. Defaults to `Date.now`; tests drive it to make expiry
   *  deterministic rather than sleeping. */
  now?: () => number;
  /** Opening guess at `bootstrap.bind_port`, used until `readPorts` answers.
   *  ⚠ A FALLBACK, NOT A FACT — see `readPorts`. */
  lanPort: number;
  /** Opening guess at `public_port`. ⚠ Same: a fallback, not a fact. */
  publicPort?: number;
  /** Reads the server's REAL ports. Fire-and-forget at mount, exactly like
   *  `readCertifiedHostnames`, and for the same reason: the panel is useful
   *  before it resolves.
   *
   *  ⛔⛔ BOTH PORTS ARE USER-CONFIGURABLE, SO NEITHER MAY BE A CONSTANT HERE.
   *  `bind_port` takes `--port` / `$PORT` / `config.toml`; `public_port` is a
   *  runtime config key the owner can change in Settings. This panel does not
   *  merely PRINT those numbers — `publicOrigin` builds the address it hands
   *  over out of the public one, so a wrong guess offers an address that does
   *  not serve. That is the "opens then stops" failure this whole page exists
   *  to prevent, produced by the page itself.
   *
   *  ⚠ EITHER FIELD MAY COME BACK UNDEFINED and that is not an error: a server
   *  older than this client does not send them (self-hosted, no deploy order).
   *  Absent leaves the opening guess in place. */
  readPorts?: () => Promise<{
    lan_port?: number;
    public_port?: number;
    /** D-273 — present ONLY when a live `public_port` change failed to bind, so
     *  the server is still on the old port. Absent is the normal case; forwarded
     *  verbatim and never derived. */
    public_port_requested?: number;
    /** D-272 — the LAN listener's bind posture. ⚠ Absent = the server did not
     *  say, which is NOT "not exposed"; it renders no note either way. */
    lan_exposure?: {
      publicly_routable: boolean;
      wildcard: boolean;
      public_addresses: readonly string[];
    };
  }>;
  /** Resolves the hostnames that hold a live certificate. Omit when no caller
   *  is wired — the panel then renders the honest "not read" wording. */
  readCertifiedHostnames?: () => Promise<readonly string[]>;
  /** The standing answer to "did a check from outside get in on the public
   *  port", read at every render so a check run on ANOTHER page lands here too.
   *
   *  ⚠ SYNCHRONOUS AND PULLED, not pushed. The caller holds the last probe; this
   *  panel holds no copy of it, so there is no second place for the verdict to go
   *  stale. Omit it and the router step stays unknown — which is what it was. */
  readPublicPortReachable?: (publicPort: number) => boolean | null;
  /** Runs a fresh check from outside and returns the verdict for the public port.
   *  Wired → the router step carries a button. Omitted → it points the reader at
   *  their router instead, because sending them to a check they cannot run is
   *  worse than telling them where to look. */
  /** D-272 — run the checks that ask from OUTSIDE, in one request.
   *
   *  🔑 ONE ACTION, SEVERAL ANSWERS. This page briefly had THREE check buttons —
   *  router, exposure, and from-this-device — each defensible alone and
   *  collectively unreadable: three mechanisms, three subjects, and no way for a
   *  reader to tell which one answers their question. D-272's own words about
   *  the Reachability tab apply one level down: *sending someone to press a
   *  button and interpret a diagnostic is the friction this page exists to
   *  remove*.
   *
   *  ⚠ THE VERDICTS COME BACK BY PULL, NOT FROM THIS PROMISE. The composition
   *  root holds the last probe and `readPublicPortReachable` /
   *  `readLanPortReachable` read it at every render — so a check run anywhere
   *  settles these rows, and there is no second copy to go stale.
   *
   *  ⚠ The caller decides which ports the request may carry; the panel only
   *  reports what it has. */
  runOutsideChecks?: (args: {
    publicPort: number;
    lanPort: number;
    lanExposed: boolean;
  }) => Promise<void>;
  /** Whether the probe may be asked about the LAN port, through `extra_port`.
   *  ⚠ A DIFFERENT PREDICATE FROM `canCheckPort` — that one is the closed list,
   *  this one is the single bounded door past it. */
  canCheckExtraPort?: (lanPort: number) => boolean;
  /** D-273 — reads `network.port_mapping`. Fire-and-forget at mount, like the
   *  ports and the certificate: the panel is useful before it resolves, and a
   *  failed read leaves the step with the wording it had rather than asserting
   *  anything about a router nobody reached. */
  readPortMapping?: () => Promise<ConnectDeviceFacts['port_mapping']>;
  /** D-273 audit P2-5 — is `/webclient/` served to the internet?
   *  ⚠ Absent, or a throw, leaves the fact UNREAD — no step, no claim. */
  readWebclientPublicExposed?: () => Promise<boolean | undefined>;
  /** D-273 — flip `network.auto_port_mapping`, through `server.setConfigField`.
   *
   *  ⛔ THE CONTROL IS GATED ON THIS, NOT ON THE FACTS. `portMappingAction`
   *  decides whether flipping it is a sensible thing to OFFER; this decides
   *  whether the panel can flip it AT ALL. A server whose config file is
   *  read-only (the shipped docker-compose bind-mounts it that way) will reject
   *  the write, and that is a failure to SHOW, not to hide — so the caller is
   *  forwarded whenever the rpc exists and the error surfaces in the row.
   *
   *  ⚠ It resolves when the FLAG is written, which is NOT when the router has
   *  answered. The supervisor reconciles off the config change on its own clock
   *  and coalesces concurrent runs, so awaiting a reconcile here could resolve
   *  against the PREVIOUS intent. The panel re-reads instead — see `flipPortMapping`. */
  setPortMappingEnabled?: (enabled: boolean) => Promise<void>;
  /** D-272 — the raw per-check rows from the last probe, for the reader who
   *  wants to see what was actually asked.
   *
   *  ⛔ THIS IS THE REACHABILITY TAB, FOLDED IN. That tab was a DESTINATION for a
   *  diagnostic, which D-272 already argued against one level up: "sending a
   *  beginner to an operator tab to press a button and interpret a diagnostic
   *  table is the friction this page exists to remove". It also only ever
   *  mounted for probe-havers — free self-hosters never saw it — and half its
   *  content (the recommendations engine) had no producer at all.
   *
   *  ⚠ PULLED, like every other verdict here. Absent ⇒ no detail block, which is
   *  the honest state before anything has been checked. */
  readProbeDetail?: () => ReadonlyArray<{
    kind: string;
    status: string;
    detail: string;
  }>;
  /** D-272 — asks whether THIS browser can reach `url` right now. The only
   *  instrument on this page that sits on the reader's side of the router, so
   *  the only one that can see NAT hairpin. `true` = it answered with a valid
   *  certificate; `false` = it did not, cause unknown and unnameable. */
  checkAddressFromHere?: (url: string) => Promise<boolean>;
  /** D-272 — the standing answer to "did a check from outside reach the LAN
   *  port". Read at every render, exactly like `readPublicPortReachable`, and
   *  for the same reason: the verdict lives in the composition root so a check
   *  run anywhere counts here. ⛔ `true` is the BAD answer for this one. */
  readLanPortReachable?: (lanPort: number) => boolean | null;
  /** Whether the check can answer about THIS port. Defaults to yes.
   *
   *  ⛔ TWO SEPARATE REASONS A CHECK IS UNAVAILABLE, AND ONLY ONE OF THEM IS
   *  KNOWN AT MOUNT. `checkFromOutside` being absent says this install has no
   *  probe at all; this predicate says the probe exists and is not allowed to be
   *  asked about the port this card resolved to. The second answer arrives with
   *  `readPorts`, i.e. AFTER the first render — so it cannot be folded into the
   *  presence of the caller, and a button placed on the caller alone would
   *  survive the port resolving to one nothing can answer.
   *
   *  ⚠ Both land on the same copy, which is the right copy for both: the reader
   *  is pointed at their router, because that is where the answer is. */
  canCheckPort?: (publicPort: number) => boolean;
}

export interface ConnectDevicePanelMount {
  focusNewDevice: () => void;
  setWebclientAccess: (enabled: boolean) => void;
  hasInFlightWork: () => boolean;
  /** Re-render from current facts. Safe to call after dispose (no-ops). */
  refresh: () => void;
  dispose: () => void;
}

let nextPanelId = 0;

export const mountConnectDevicePanel = (
  opts: MountConnectDevicePanelOptions,
): ConnectDevicePanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountConnectDevicePanel: no document available — pass `opts.document`',
    );
  }

  let disposed = false;
  let checking = false;
  let checkResult: ConnectionCheckResult | null = null;
  let portMappingSaved = false;
  type FocusKey = 'check' | 'router' | 'setup' | 'retry' | 'webclient'
    | `method:${number}` | `command:${number}` | `address:${ConnectDevicePlaceCard['place']}`;
  const focusTargets = new Map<FocusKey, HTMLElement>();
  /** Set only when the CHECK failed — never when it answered. A failed check
   *  leaves the router step unknown, which is the truth. */
  let checkError: string | null = null;
  let addressReachableHere: boolean | null = null;
  let addressVerdictAt: number | null = null;
  let verdictExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  const clock = (): number => (opts.now ?? Date.now)();

  /** ⛔⛔ A VERDICT BELONGS TO THE ADDRESS IT WAS EARNED AGAINST. Both inputs to
   *  that address arrive ASYNCHRONOUSLY and independently — `readCertifiedHostnames`
   *  and `readPorts` — so the reader can press the button while one of them is
   *  still the opening fallback. Measured: certs-first, ports-late, click in
   *  between ⇒ the check asked `https://host/webclient/` (443) and the card then
   *  rendered `https://host:8446/webclient/` still claiming it was reached.
   *
   *  That is the same failure the port READS were fixed for earlier in D-272 —
   *  "reports another port's answer under this one's label" — reintroduced by a
   *  verdict that outlived its subject. ⇒ Any change to what the address is built
   *  from DISCARDS the verdict, back to `null` (nobody checked), which is true. */
  const forgetAddressVerdict = (): void => {
    addressReachableHere = null;
    addressVerdictAt = null;
    if (verdictExpiryTimer !== null) {
      clearTimeout(verdictExpiryTimer);
      verdictExpiryTimer = null;
    }
  };

  /** ⛔ EVALUATED AT READ TIME, NOT ONLY ON A TIMER. A background tab throttles
   *  `setTimeout` to minutes, so a timer alone would leave an expired verdict on
   *  screen for exactly the reader who left the page open — the case this
   *  exists for. The timer below is what makes the screen redraw ON TIME; this
   *  is what makes it CORRECT whenever it draws. */
  const liveAddressVerdict = (): boolean | null => {
    if (addressReachableHere === null || addressVerdictAt === null) return null;
    return clock() - addressVerdictAt < ADDRESS_VERDICT_TTL_MS
      ? addressReachableHere
      : null;
  };
  let certifiedHostnames: readonly string[] | null = null;
  let readingAddress = opts.readCertifiedHostnames !== undefined;
  let addressReadFailed = false;
  // ⚠ The ports the SERVER reported, once it has. `undefined` means not yet (or
  // a server too old to say), and the opening guess stands.
  let lanPort: number | undefined;
  let publicPort: number | undefined;
  /** D-273 — the port the owner asked for, when the server is not on it.
   *  ⛔ NO FALLBACK AND NO OPENING GUESS, unlike the two above. There is nothing
   *  sensible to assume before the server answers: guessing a divergence would
   *  tell every reader their port change failed until the rpc said otherwise. */
  let requestedPublicPort: number | undefined;
  /** ⚠ STILL READ, THOUGH THE WARNING MOVED TO EXPOSURE. The check action needs
   *  to know whether the LAN port is worth asking the probe about; the FINDING
   *  is Exposure's to display. Reading a fact and rendering it are separate
   *  jobs, and only the second one moved. */
  let lanExposure: { publicly_routable: boolean } | undefined;
  let portMapping: ConnectDeviceFacts['port_mapping'];
  let webclientPublicExposed: boolean | undefined;
  /** ⚠ Its own in-flight flag, like each check above it. This one is a WRITE
   *  and the others are reads, which is all the more reason not to share. */
  let flippingPortMapping = false;
  /** Set only when the WRITE failed. A refused write leaves the toggle where it
   *  was, and the row must say so rather than redraw as if it took. */
  let portMappingError: string | null = null;

  const effectiveLanPort = (): number => lanPort ?? opts.lanPort;
  const effectivePublicPort = (): number => publicPort ?? opts.publicPort ?? 443;

  /** 🔑 ONE EXPRESSION, READ BY BOTH THE COPY AND THE BUTTON. The hint and the
   *  control are two renderings of one fact; deriving them separately is how a
   *  panel comes to say "your router settings screen shows this" beside a button
   *  offering to look for the reader. D-272 already caught that shape once, with
   *  a ✓ row next to "Check this now", and only a real browser showed it. */
  const canCheckFromOutside = (): boolean =>
    opts.runOutsideChecks !== undefined
    && (opts.canCheckPort?.(effectivePublicPort()) ?? true);

  /** ⛔ THE SAME SHAPE AS ABOVE, ASKED OF THE OTHER PORT — and deliberately not
   *  derived from it. Two ports, two allowlist rules; a server can be able to
   *  answer one and not the other, in either direction. */
  /** Has the exposure been checked at all? ⛔ EITHER VERDICT COUNTS — unlike the
   *  router step, whose label flips only on `true`. Here `false` means a check
   *  ran and was refused entry, which is a check that HAPPENED; offering "Check
   *  from the internet" again would ask the reader to do something they just
   *  did. The verdict is a MOMENT, not a property, so the control stays — it
   *  just stops pretending nothing has looked. */
  /** Has ANY of the three answered? Drives the label, so a reader who has
   *  checked once is offered a re-check rather than the first-time wording. */
  const anythingChecked = (): boolean =>
    (opts.readPublicPortReachable?.(effectivePublicPort()) ?? null) !== null
    || (opts.readLanPortReachable?.(effectiveLanPort()) ?? null) !== null
    || liveAddressVerdict() !== null;

  const addressToCheck = (): string | null =>
    buildConnectDevicePlaces(currentFacts())
      .find((c) => c.place === 'other_devices')?.url ?? null;

  /** ⚠ Offered when ANY of the three can run. A single control that sometimes
   *  answers two questions and sometimes one is still one decision for the
   *  reader; three controls that each answer one is three. */
  const canCheckAnything = (): boolean =>
    (opts.runOutsideChecks !== undefined
      && (canCheckFromOutside() || canCheckLanExposure()))
    || (opts.checkAddressFromHere !== undefined && addressToCheck() !== null);

  const canCheckLanExposure = (): boolean =>
    opts.runOutsideChecks !== undefined
    && lanExposure?.publicly_routable === true
    && (opts.canCheckExtraPort?.(effectiveLanPort()) ?? true);

  const currentFacts = (): ConnectDeviceFacts => ({
    lan_port: effectiveLanPort(),
    public_port: effectivePublicPort(),
    ...(requestedPublicPort !== undefined
      ? { public_port_requested: requestedPublicPort }
      : {}),
    certified_hostnames: certifiedHostnames,
    reading_address: readingAddress,
    // ⛔ ASKED ABOUT THE PORT THIS CARD IS ACTUALLY TALKING ABOUT. Reading a
    // verdict for 443 while the card names 8446 would report another port's
    // answer under this one's label.
    public_port_reachable:
      opts.readPublicPortReachable?.(effectivePublicPort()) ?? null,
    can_check_from_outside: canCheckFromOutside(),
    can_check_address_here: opts.checkAddressFromHere !== undefined,
    ...(portMapping !== undefined ? { port_mapping: portMapping } : {}),
    ...(webclientPublicExposed !== undefined
      ? { webclient_public_exposed: webclientPublicExposed }
      : {}),
    address_reachable_here: liveAddressVerdict(),
  });

  const el = (tag: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** Re-read `network.port_mapping`. Used at mount and again after a flip.
   *
   *  ⚠ ASSIGNED ONLY WHEN THE SERVER ACTUALLY ANSWERED. A server too old to know
   *  this rpc leaves the field absent, which the copy reads as "nobody asked"
   *  rather than as a verdict about a router. A throw keeps whatever we had —
   *  the same rule, one level up. */
  const refreshPortMapping = async (): Promise<void> => {
    if (opts.readPortMapping === undefined) return;
    try {
      const result = await opts.readPortMapping();
      if (disposed) return;
      if (result !== undefined) portMapping = result;
      render();
    } catch {
      /* keep the wording the step had — see the option's note */
    }
  };

  /** D-273 — flip the toggle, then go and look.
   *
   *  ⛔⛔ THE WRITE AND THE OUTCOME ARE TWO DIFFERENT FACTS, AND THIS WAITS FOR
   *  THE FIRST ONLY. `server.setConfigField` resolves when the key is validated
   *  and persisted; the supervisor then reconciles on its own clock. It also
   *  COALESCES — `reconcile()` called during an in-flight run returns THAT run's
   *  promise — so a server-side await would have been able to resolve against
   *  the intent this flip replaced. ⇒ We re-read instead, which reports whatever
   *  is true when it is asked, and is honest at every point in between: before
   *  the reconcile the row shows `enabled` with the previous outcome, which is
   *  exactly the state the server is in.
   *
   *  ⚠ THE RE-READ IS NOT RETRIED. One look, and the reader has the check button
   *  and the page for the rest. A poll would be a loop with no completion
   *  criterion — there is no answer that means "done", since a router can refuse
   *  on the fourth renewal as easily as the first. */
  const flipPortMapping = (enable: boolean): void => {
    if (disposed || opts.setPortMappingEnabled === undefined || flippingPortMapping) return;
    flippingPortMapping = true;
    portMappingSaved = false;
    portMappingError = null;
    render();
    void (async () => {
      try {
        await opts.setPortMappingEnabled!(enable);
        if (disposed) return;
        portMappingSaved = true;
        await refreshPortMapping();
      } catch (err) {
        if (disposed) return;
        // ⛔ NAMED, NOT SWALLOWED. The write is the one thing on this page that
        // CHANGES the server, and the shipped docker-compose bind-mounts
        // `config.toml` read-only — so "it did not take" is a real outcome a
        // reader must be told about rather than left to infer from a switch
        // that sprang back.
        portMappingError = err instanceof Error && err.message.length > 0
          ? err.message
          : 'The server did not accept that change.';
      } finally {
        if (!disposed) {
          flippingPortMapping = false;
          render();
        }
      }
    })();
  };

  /** The one action. ⛔ Runs every applicable check CONCURRENTLY and settles
   *  them independently: a cloud probe that fails must not discard the answer
   *  the browser already got, and vice versa. `allSettled`, never `all`. */
  const runChecks = (): void => {
    if (disposed || !canCheckAnything() || checking) return;
    checking = true;
    checkResult = null;
    checkError = null;
    render();
    void (async () => {
      const address = addressToCheck();
      // ⛔⛔ THE VERDICT BELONGS TO THE ADDRESS IT WAS ASKED ABOUT, and a pending
      // check cannot be un-fired. `forgetAddressVerdict` clears a SETTLED verdict
      // when the address moves, but a check already in flight settled afterwards
      // and was committed against whatever the card had become: a check started
      // against `https://host/webclient/` at the fallback 443, a late
      // `readPorts` supplying 8446, and the card then showed the 8446 link over
      // "this device reached that address just now".
      // ⇒ Captured here and compared at commit time. Same rule as the stored
      // verdict, applied to the one window that rule could not see.
      const port = canCheckFromOutside() ? effectivePublicPort() : undefined;
      const runOutside = port !== undefined || canCheckLanExposure();
      const runHere = address !== null && opts.checkAddressFromHere !== undefined;
      const [outside, here] = await Promise.allSettled([
        runOutside ? opts.runOutsideChecks!({
          publicPort: effectivePublicPort(),
          lanPort: effectiveLanPort(),
          lanExposed: lanExposure?.publicly_routable === true,
        }) : undefined,
        runHere ? opts.checkAddressFromHere!(address) : undefined,
      ]);
      if (disposed) return;
      // ⛔ THE ROUTER ROW IS PART OF WHAT THIS BUTTON ANSWERS. The panel read
      // `network.port_mapping` once at mount and never again, so pressing Check
      // connection left a stale `idle`/`unsupported` on screen no matter what
      // had changed on the router since — and re-opening the page was the only
      // refresh. ⚠ Not awaited with the others: it is a local read that must not
      // be able to delay or fail the checks the button is named for.
      void refreshPortMapping();
      if (runHere && address === addressToCheck()
        && here.status === 'fulfilled'
        && typeof here.value === 'boolean') {
        addressReachableHere = here.value;
        addressVerdictAt = clock();
        if (verdictExpiryTimer !== null) clearTimeout(verdictExpiryTimer);
        verdictExpiryTimer = setTimeout(() => {
          verdictExpiryTimer = null;
          render();
        }, ADDRESS_VERDICT_TTL_MS);
      }
      // A skipped check is neutral, and a browser reporting false is an
      // answer. Only show the retry error if every attempted check failed.
      const outsideFailed = outside.status === 'rejected';
      const hereFailed = here.status === 'rejected';
      if ((!runOutside || outsideFailed) && (!runHere || hereFailed)) {
        checkError = CHECK_FROM_OUTSIDE_ERROR;
      } else {
        checkResult = {
          ...(port !== undefined ? { port } : {}),
          ...(runHere ? { address } : {}),
          outsideFailed, hereFailed,
        };
      }
      checking = false;
      render();
    })();
  };

  // Keep the tab strip and panels mounted. Host reads, probe completion and
  // settings search must all preserve the chosen device and keyboard owner.
  const panel = el('div');
  panel.className = 'connect-device-panel';
  panel.setAttribute(CONNECT_DEVICE_PANEL_ATTR, 'true');
  const viewId = 'connect-device-' + ++nextPanelId;
  const tabs = el('div');
  tabs.className = 'connect-device-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', CONNECT_DEVICE_INTRO);
  panel.appendChild(tabs);
  const makeView = (place: ConnectDevicePlaceCard['place'], name: string) => {
    const tab = doc.createElement('button');
    tab.setAttribute('type', 'button');
    tab.setAttribute('role', 'tab');
    tab.id = viewId + '-' + place + '-tab';
    tab.textContent = name;
    const view = el('div');
    view.id = viewId + '-' + place;
    view.setAttribute('role', 'tabpanel');
    view.setAttribute('aria-labelledby', tab.id);
    view.setAttribute('data-recued-connect-device-view', place);
    tab.setAttribute('aria-controls', view.id);
    tabs.appendChild(tab);
    panel.appendChild(view);
    return { tab, view };
  };
  const other = makeView('other_devices', 'Another device');
  const local = makeView('this_computer', 'This computer');
  const views = [other, local];
  const choose = (target: typeof other): void => {
    if (disposed) return;
    for (const item of views) {
      const active = target === item;
      item.tab.setAttribute('aria-selected', String(active));
      item.tab.setAttribute('tabindex', active ? '0' : '-1');
      item.view.hidden = !active;
    }
  };
  for (const item of views) {
    item.tab.addEventListener('click', () => choose(item));
    item.tab.addEventListener('keydown', event => {
      const target = event.key === 'Home' ? other : event.key === 'End' ? local
        : event.key === 'ArrowLeft' || event.key === 'ArrowRight'
        ? (item === other ? local : other) : null;
      if (!target) return;
      event.preventDefault();
      choose(target);
      target.tab.focus();
    });
  }
  choose(other);
  opts.host.innerHTML = '';
  opts.host.appendChild(panel);

  // Reuse the disclosure nodes so even nested choices survive a late read.
  const setup = doc.createElement('details');
  setup.className = 'connect-device-setup';
  const setupToggle = el('summary', 'Set up a safe address');
  setup.appendChild(setupToggle);
  const routes = el('div');
  routes.className = 'connect-device-routes';
  routes.setAttribute(CONNECT_DEVICE_ROUTES_ATTR, 'true');
  routes.appendChild(el('p', CERTIFICATE_ROUTES_HEADING));
  const methods = certificateRoutes(effectiveLanPort()).map(route => {
    const method = doc.createElement('details');
    const toggle = el('summary');
    toggle.appendChild(el('strong', route.title));
    toggle.appendChild(el('span', route.coversAway ? route.when + ' · Works away from home too' : route.when));
    method.appendChild(toggle);
    method.appendChild(el('p', route.detail));
    let code: HTMLElement | undefined;
    if (route.command !== undefined) {
      const pre = el('pre');
      pre.className = 'connect-device-command';
      pre.setAttribute('tabindex', '0');
      pre.setAttribute('aria-label', route.title + ' example');
      code = el('code', route.command);
      pre.appendChild(code);
      method.appendChild(pre);
    }
    routes.appendChild(method);
    return { toggle, code };
  });
  const payoff = el('p');
  routes.appendChild(payoff);
  const pro = el('p');
  routes.appendChild(pro);
  setup.appendChild(routes);

  const renderAddress = (card: ConnectDevicePlaceCard, failedHere = false): HTMLElement => {
    const section = el('section');
    section.className = 'connect-device-card';
    section.setAttribute(CONNECT_DEVICE_PLACE_ATTR, card.place);
    section.setAttribute(CONNECT_DEVICE_STATE_ATTR, card.state);
    const pairing = card.place === 'other_devices';
    if (pairing) section.setAttribute(CONNECT_DEVICE_PAIRING_ATTR, 'true');
    const heading = el('h3', card.title);
    heading.className = 'connect-device-card-title';
    const chip = el('span', card.status);
    chip.className = 'connect-device-chip ' + (card.state === 'ready' && !failedHere
      ? 'connect-device-chip-ok' : 'connect-device-chip-todo');
    heading.appendChild(chip);
    section.appendChild(heading);
    if (card.body) section.appendChild(el('p', card.body));
    if (card.url !== undefined) {
      const link = doc.createElement('a');
      link.className = 'connect-device-url';
      link.setAttribute('href', card.url);
      link.setAttribute('rel', 'noreferrer');
      link.textContent = card.url;
      focusTargets.set(`address:${card.place}`, link);
      section.appendChild(link);
    }

    if (!pairing) {
      const port = el('p', card.portNote);
      port.className = 'connect-device-port-note';
      section.appendChild(port);
      return section;
    }

    if (addressReadFailed) {
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.className = 'rx-btn rx-btn-secondary';
      retry.textContent = readingAddress ? 'Looking up address…' : 'Retry address lookup';
      retry.setAttribute('aria-disabled', String(readingAddress));
      retry.addEventListener('click', () => {
        if (disposed || readingAddress || focusTargets.get('retry') !== retry) return;
        retry.focus?.({ preventScroll: true });
        readingAddress = true;
        render();
        void readAddress();
      });
      focusTargets.set('retry', retry);
      section.appendChild(retry);
    }
    if (!card.url) {
      payoff.textContent = card.payoff ?? '';
      pro.textContent = proCertificateNote(effectivePublicPort());
      focusTargets.set('setup', setupToggle);
      const examples = certificateRoutes(effectiveLanPort());
      methods.forEach(({ toggle, code }, index) => {
        focusTargets.set(`method:${index}`, toggle);
        if (code) {
          code.textContent = examples[index]!.command!;
          if (code.parentElement) focusTargets.set(`command:${index}`, code.parentElement);
        }
      });
      section.appendChild(setup);
    }
    const list = el('ol');
    list.className = 'connect-device-pairing-steps';
    list.setAttribute('role', 'list');
    pairingSteps(!!card.url).forEach((step, index) => {
      const item = el('li');
      const text = el('span', step);
      if (index === 0) text.appendChild(el('code', PAIRING_COMMAND));
      item.appendChild(text);
      list.appendChild(item);
    });
    section.appendChild(list);
    const firstNote = el('p', PAIRING_FIRST_DEVICE_NOTE);
    firstNote.className = 'connect-device-note';
    section.appendChild(firstNote);
    return section;
  };

  const renderConnection = (card: ConnectDevicePlaceCard, facts: ConnectDeviceFacts): HTMLElement => {
    const section = el('section');
    section.className = 'connect-device-card connect-device-connection';
    const heading = el('h3', 'Connection');
    heading.className = 'connect-device-card-title';
    section.appendChild(heading);
    if (canCheckAnything() || checking || checkResult !== null || checkError !== null) {
      const checkBlock = el('section');
      checkBlock.className = 'connect-device-check-block';
      let feedback: HTMLElement | undefined;
      if (canCheckAnything() || checking) {
        const button = doc.createElement('button');
        button.className = 'rx-btn rx-btn-secondary';
        button.setAttribute('type', 'button');
        button.setAttribute(CONNECT_DEVICE_CHECK_BTN_ATTR, 'true');
        button.textContent = checking
          ? CHECK_FROM_OUTSIDE_RUNNING_LABEL
          : anythingChecked()
          ? CHECK_FROM_OUTSIDE_AGAIN_LABEL
          : CHECK_CONNECTION_LABEL;
        if (checking) {
          button.setAttribute('disabled', 'true');
          button.setAttribute('aria-busy', 'true');
        } else {
          focusTargets.set('check', button);
        }
        button.addEventListener('click', () => {
          if (disposed || checking || focusTargets.get('check') !== button) return;
          // WebKit leaves a tapped button unfocused. Set the owner at
          // activation, then let a move elsewhere release it as usual.
          button.focus?.({ preventScroll: true });
          runChecks();
        });
        checkBlock.appendChild(button);
      }
      if (!checking && checkError === null && checkResult === null) {
        const blurb = el('span', connectionCheckNote(
          canCheckFromOutside() || canCheckLanExposure(),
          card.url !== undefined && opts.checkAddressFromHere !== undefined,
        ));
        blurb.className = 'connect-device-note';
        checkBlock.appendChild(blurb);
      }
      if (checkError !== null) {
        const err = el('span', checkError);
        err.className = 'connect-device-check-error';
        err.setAttribute(CONNECT_DEVICE_CHECK_ERROR_ATTR, 'true');
        err.setAttribute('role', 'alert');
        err.setAttribute('aria-atomic', 'true');
        feedback = err;
        checkBlock.appendChild(err);
      } else if (checking || checkResult !== null) {
        const status = el('span', checking
          ? CHECK_CONNECTION_RUNNING_NOTE : connectionCheckSummary(facts, checkResult!, card.url));
        status.className = 'connect-device-check-status';
        status.setAttribute(CONNECT_DEVICE_CHECK_STATUS_ATTR, 'true');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-atomic', 'true');
        feedback = status;
        checkBlock.appendChild(status);
      }
      // The disabled button cannot hold keyboard focus. Its progress message
      // carries the same owner until the check/retry button is available again.
      if (feedback) {
        const button = focusTargets.get('check');
        if (button) {
          feedback.id = viewId + '-feedback';
          button.setAttribute('aria-describedby', feedback.id);
        } else {
          feedback.setAttribute('tabindex', '-1');
          focusTargets.set('check', feedback);
        }
      }
      // A failed retry must not present an older pass as its answer.
      const detail = checking || checkError !== null || checkResult?.outsideFailed
        ? [] : opts.readProbeDetail?.() ?? [];
      if (detail.length > 0) {
        const list = el('ul');
        list.className = 'connect-device-probe-detail';
        list.setAttribute(CONNECT_DEVICE_PROBE_DETAIL_ATTR, 'true');
        for (const row of detail) {
          list.appendChild(el('li', `${row.kind}: ${row.status}${
            row.detail.length > 0 ? ` — ${row.detail}` : ''}`));
        }
        checkBlock.appendChild(list);
      }
      section.appendChild(checkBlock);
    }

    if (card.note !== undefined) {
      const note = el('p', card.note);
      note.className = 'connect-device-note';
      note.setAttribute(CONNECT_DEVICE_NOTE_ATTR, 'true');
      section.appendChild(note);
    }

    if (card.steps !== undefined && card.steps.length > 0) {
      const list = el('ul');
      list.className = 'connect-device-steps';
      list.setAttribute(CONNECT_DEVICE_STEPS_ATTR, 'true');
      for (const step of card.steps) {
        const li = el('li');
        li.setAttribute(CONNECT_DEVICE_STEP_KEY_ATTR, step.key);
        li.setAttribute(
          CONNECT_DEVICE_STEP_DONE_ATTR,
          step.done === null ? 'unknown' : String(step.done),
        );
        // ⚠ Three marks for three states. `null` is "we cannot see this from
        // here" and gets its own, because a hollow box reads as "not done" —
        // a claim this machine is in no position to make about a router.
        const mark = el('span', step.done === true ? '✓' : step.done === false ? '○' : '?');
        mark.className = 'connect-device-step-mark';
        li.appendChild(mark);
        const text = el('span');
        text.className = 'connect-device-step-text';
        text.appendChild(el('strong', step.label));
        const access = opts.webclientAccess;
        if (step.key === 'app_path' && access) {
          text.appendChild(el('span', ' Remote access to the app is off.'));
          const link = doc.createElement('a');
          link.setAttribute('href', access.href);
          link.textContent = 'Review web app access in Exposure';
          // A tab change can leave the previous bookmark in the address bar.
          // Following that same URL again won't fire a hashchange.
          link.addEventListener('click', event => {
            if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (doc.location?.hash === access.href && access.reveal()) event.preventDefault();
          });
          focusTargets.set('webclient', link);
          text.appendChild(link);
        } else {
          text.appendChild(el('span', ` ${step.hint}`));
        }
        li.appendChild(text);
        // ⛔ THE SETTING, HOWEVER, DOES BELONG HERE — see `ConnectDeviceStep.action`.
        // It is not a check, it answers nothing, and it is the row's own.
        // ⚠ GATED ON THE CALLER TOO: the copy decides whether flipping it is
        // worth OFFERING, this decides whether the panel can flip it at all. A
        // control rendered without a writer is a button that does nothing.
        if (step.key === 'router' && opts.setPortMappingEnabled !== undefined
          && (step.action !== undefined || flippingPortMapping || portMappingSaved || portMappingError !== null)) {
          const action = step.action;
          const actionWrap = el('span');
          actionWrap.className = 'connect-device-step-action';
          if (action !== undefined) {
            const actionBtn = doc.createElement('button');
            actionBtn.className = 'rx-btn rx-btn-secondary';
            actionBtn.setAttribute('type', 'button');
            actionBtn.setAttribute(CONNECT_DEVICE_STEP_ACTION_ATTR, action.kind);
            // ⚠ The DIRECTION is on the element, not inferred from the label —
            // the label is copy, and a test that read it would break on a reword.
            actionBtn.setAttribute(
              'data-recued-connect-device-step-action-enable',
              String(action.enable),
            );
            actionBtn.textContent = flippingPortMapping ? 'Working…' : action.label;
            if (flippingPortMapping) {
              actionBtn.setAttribute('disabled', 'true');
              actionBtn.setAttribute('aria-busy', 'true');
            }
            actionBtn.addEventListener('click', () => {
              if (disposed || focusTargets.get('router') !== actionBtn) return;
              actionBtn.focus?.({ preventScroll: true });
              flipPortMapping(action.enable);
            });
            if (!flippingPortMapping) focusTargets.set('router', actionBtn);
            actionWrap.appendChild(actionBtn);
            const actionNote = el('span', ` ${action.note}`);
            actionNote.className = 'connect-device-step-action-note';
            actionWrap.appendChild(actionNote);
          }
          if (flippingPortMapping || portMappingSaved) {
            const status = el('span', flippingPortMapping
              ? 'Updating the router setting…'
              : 'Setting saved. Check the connection to see what your router did.');
            status.className = 'connect-device-step-action-status';
            status.setAttribute(CONNECT_DEVICE_STEP_ACTION_STATUS_ATTR, 'true');
            status.setAttribute('role', 'status');
            status.setAttribute('aria-atomic', 'true');
            status.setAttribute('tabindex', '-1');
            actionWrap.appendChild(status);
            if (!focusTargets.has('router')) focusTargets.set('router', status);
          }
          if (portMappingError !== null) {
            const err = el('span', portMappingError);
            err.className = 'connect-device-step-action-error';
            err.setAttribute(CONNECT_DEVICE_STEP_ACTION_ERROR_ATTR, 'true');
            err.setAttribute('role', 'alert');
            err.setAttribute('aria-atomic', 'true');
            err.setAttribute('tabindex', '-1');
            actionWrap.appendChild(err);
            if (!focusTargets.has('router')) focusTargets.set('router', err);
          }
          li.appendChild(actionWrap);
        }
        list.appendChild(li);
      }
      section.appendChild(list);
    }

    const port = el('p', card.portNote);
    port.className = 'connect-device-port-note';
    section.appendChild(port);
    const hosted = el('p', hostedAppNote(facts));
    hosted.className = 'connect-device-hosted-note';
    hosted.setAttribute(CONNECT_DEVICE_HOSTED_NOTE_ATTR, 'true');
    section.appendChild(hosted);
    return section;
  };

  const render = (): void => {
    if (disposed) return;
    const owner = [...focusTargets].find(([, node]) => node === doc.activeElement)?.[0];
    focusTargets.clear();
    const facts = currentFacts();
    const [here, away] = buildConnectDevicePlaces(facts);
    local.view.innerHTML = '';
    other.view.innerHTML = '';
    local.view.appendChild(renderAddress(here));
    other.view.appendChild(renderAddress(away, facts.address_reachable_here === false));
    other.view.appendChild(renderConnection(away, facts));
    if (owner !== undefined) {
      // An address arriving can retire the setup choices and Retry.
      const destination = focusTargets.get(owner)
        ?? (other.view.hidden ? local.tab : focusTargets.get('address:other_devices') ?? setupToggle);
      destination.focus?.({ preventScroll: true });
      destination.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      if (owner === 'check' && !other.view.hidden) {
        other.view.querySelector?.<HTMLElement>(
          '[' + CONNECT_DEVICE_CHECK_STATUS_ATTR + '], [' + CONNECT_DEVICE_CHECK_ERROR_ATTR + ']',
        )?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }
  };

  render();

  // Fire-and-forget: the panel is useful before this resolves, and a failed read
  // leaves `null` (not read) rather than `[]` (read, none) on purpose.
  if (opts.readPorts !== undefined) {
    void (async () => {
      try {
        const ports = await opts.readPorts!();
        if (disposed) return;
        // Each independently: a server may know one and not the other.
        if (typeof ports.lan_port === 'number') lanPort = ports.lan_port;
        if (typeof ports.public_port === 'number') {
          // ⛔ COMPARED AGAINST THE EFFECTIVE PORT, NOT THE STORED ONE. The
          // stored value is `undefined` until this resolves, so comparing it
          // would discard a verdict every time — including the ordinary case
          // where the rpc simply CONFIRMS the fallback and the address never
          // changed. What invalidates a verdict is the address moving, not a
          // field being filled in.
          if (effectivePublicPort() !== ports.public_port) forgetAddressVerdict();
          publicPort = ports.public_port;
        }
        // ⚠ Same rule again: assigned only when the server actually sent it, so
        // a server that cannot tell leaves the note unrendered rather than
        // asserting "not exposed" on nobody's behalf.
        // D-273 — ⛔ ASSIGNED EVEN WHEN ABSENT, unlike its neighbours. For every
        // other field here absent means "this server did not say" and the right
        // move is to keep what we had. This one is a LIVE divergence that the
        // server clears the moment a later port change succeeds — so holding a
        // stale value would keep telling the reader their port did not apply
        // after it did. Absent is a fact about now, not a silence.
        requestedPublicPort = ports.public_port_requested;
        if (ports.lan_exposure !== undefined) lanExposure = ports.lan_exposure;
        render();
      } catch {
        /* keep the opening guess — see the option's note */
      }
    })();
  }

  if (opts.readPortMapping !== undefined) void refreshPortMapping();

  if (opts.readWebclientPublicExposed !== undefined) {
    void (async () => {
      try {
        const exposed = await opts.readWebclientPublicExposed!();
        if (disposed) return;
        // ⚠ Assigned only when the server actually answered — same rule as the
        // ports and the mapping. A throw leaves the step unrendered, which is
        // "nobody asked", not "it is open".
        if (exposed !== undefined) webclientPublicExposed = exposed;
        render();
      } catch { /* unread — see the option's note */ }
    })();
  }

  const readAddress = async (): Promise<void> => {
    if (!opts.readCertifiedHostnames) return;
    try {
      const hostnames = await opts.readCertifiedHostnames();
      if (disposed) return;
      if (certifiedHostnames?.[0] !== hostnames[0]) forgetAddressVerdict();
      certifiedHostnames = hostnames;
      addressReadFailed = false;
    } catch {
      if (disposed) return;
      addressReadFailed = true;
    }
    readingAddress = false;
    render();
  };
  if (readingAddress) void readAddress();

  return {
    setWebclientAccess: enabled => {
      if (disposed || webclientPublicExposed === enabled) return;
      webclientPublicExposed = enabled;
      render();
    },
    focusNewDevice: () => {
      if (disposed) return;
      choose(other);
      panel.scrollIntoView?.({ block: 'start', inline: 'nearest' });
      other.tab.focus?.({ preventScroll: true });
    },
    hasInFlightWork: () => !disposed && flippingPortMapping,
    refresh: render,
    dispose: () => {
      disposed = true;
      focusTargets.clear();
      // ⚠ A pending expiry timer would call `render()` after teardown. `render`
      // already no-ops on `disposed`, so this is about not holding the closure
      // alive, not about correctness.
      if (verdictExpiryTimer !== null) {
        clearTimeout(verdictExpiryTimer);
        verdictExpiryTimer = null;
      }
    },
  };
};

export const CONNECT_DEVICE_PANEL_STYLES = CONNECT_DEVICE_WORKSPACE_STYLES;
