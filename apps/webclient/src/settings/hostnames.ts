/** D-152 P6 - Settings -> Server hostnames panel.
 *
 * First webclient consumer for the D-152 `collection.hostname.*` RPC
 * surface. The panel now covers the full local CRUD loop: list/add/get detail,
 * update, remove, and drive `verifyOwnership`.
 */

import { HOSTNAME_ADDRESS_USES, HOSTNAME_LISTENER_PORTS } from '@recued/contracts';
import type {
  DdnsEnabledStatus,
  DdnsSetEnabledRequest,
  DiagnosticResponse,
  HostnameAddRequest,
  HostnameAddressUse,
  HostnameAddressUseState,
  HostnameAddressUsesResponse,
  HostnameCertSource,
  HostnameGetRequest,
  HostnameGetResponse,
  HostnameListenerPort,
  HostnameListResponse,
  HostnameMutationResponse,
  HostnameOwnershipProofInput,
  HostnameOwnershipProofResult,
  HostnameCertProvisioningState,
  HostnameOwnershipStatus,
  HostnameProjection,
  HostnameRemoveRequest,
  HostnameRemoveResponse,
  HostnameSetAddressUseRequest,
  HostnameSetProgramRequest,
  HostnameSetProgramResponse,
  HostnameTlsTopology,
  HostnameUpdateRequest,
  HostnameVerificationMethod,
  LocalServerUrl,
  NetworkLocalUrlsResponse,
  NetworkPortMappingResponse,
} from '@recued/contracts';
import { formatClientDateTime, renderActionLabel, type IconName } from '@recued/ui-shared';
import type { ReachabilityExternalProbeCaller } from './reachability.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { scrollSettingsTarget } from './settings-scroll.js';
import { HOSTNAMES_WORKSPACE_STYLES } from './hostnames-workspace-styles.js';
import { mountHostnamePaths, type ReceptionProgramCallers } from './hostnames-paths.js';
import {
  INVALID_PROGRAM_PORT, PROGRAM_PORT_HINT, PROGRAM_PORT_LABEL, RECUED_PROGRAM_PORT, programPort, publicPortProblem,
} from './program-port.js';

// ---------------------------------------------------------------------------
// Stable DOM hooks
// ---------------------------------------------------------------------------

export const HOSTNAMES_PANEL_ATTR = 'data-recued-hostnames-panel';
export const HOSTNAMES_PANEL_STATUS_ATTR = 'data-recued-hostnames-status';
export const HOSTNAMES_PANEL_ERROR_ATTR = 'data-recued-hostnames-error';
export const HOSTNAMES_PANEL_EMPTY_ATTR = 'data-recued-hostnames-empty';
export const HOSTNAMES_ROW_ATTR = 'data-recued-hostnames-row';
export const HOSTNAMES_ROW_STATUS_ATTR = 'data-recued-hostnames-row-status';
// R26.4 Delta 4 — the cert-expiry chip's attr value carries the severity
// (`ok` / `warning` / `expired`) so the at-a-glance signal is testable +
// the host can introspect cert health without parsing copy.
export const HOSTNAMES_ROW_CERT_EXPIRY_ATTR = 'data-recued-hostnames-row-cert-expiry';
/** D-235 § 5.1 — carries the delegation URGENCY, not the raw state, so a test
 *  or a stylesheet targets the thing that decides how loud the row is. */
export const HOSTNAMES_ROW_DELEGATION_ATTR = 'data-recued-hostnames-row-delegation';
export const HOSTNAMES_ADD_OPEN_BTN_ATTR = 'data-recued-hostnames-add-open';
export const HOSTNAMES_ADD_FORM_ATTR = 'data-recued-hostnames-add-form';
export const HOSTNAMES_ADD_FIELD_ATTR = 'data-recued-hostnames-add-field';
export const HOSTNAMES_ADD_SUBMIT_BTN_ATTR = 'data-recued-hostnames-add-submit';
export const HOSTNAMES_ADD_CANCEL_BTN_ATTR = 'data-recued-hostnames-add-cancel';
export const HOSTNAMES_VERIFY_OPEN_BTN_ATTR = 'data-recued-hostnames-verify-open';
export const HOSTNAMES_VERIFY_FORM_ATTR = 'data-recued-hostnames-verify-form';
export const HOSTNAMES_VERIFY_FIELD_ATTR = 'data-recued-hostnames-verify-field';
export const HOSTNAMES_VERIFY_SUBMIT_BTN_ATTR =
  'data-recued-hostnames-verify-submit';
export const HOSTNAMES_VERIFY_AUTO_PROBE_STATUS_ATTR =
  'data-recued-hostnames-verify-auto-probe-status';
export const HOSTNAMES_VERIFY_CANCEL_BTN_ATTR =
  'data-recued-hostnames-verify-cancel';
export const HOSTNAMES_DETAIL_OPEN_BTN_ATTR = 'data-recued-hostnames-detail-open';
export const HOSTNAMES_DETAIL_PANEL_ATTR = 'data-recued-hostnames-detail';
export const HOSTNAMES_DETAIL_CLOSE_BTN_ATTR =
  'data-recued-hostnames-detail-close';
export const HOSTNAMES_UPDATE_OPEN_BTN_ATTR = 'data-recued-hostnames-update-open';
export const HOSTNAMES_UPDATE_FORM_ATTR = 'data-recued-hostnames-update-form';
export const HOSTNAMES_UPDATE_FIELD_ATTR = 'data-recued-hostnames-update-field';
export const HOSTNAMES_UPDATE_SUBMIT_BTN_ATTR =
  'data-recued-hostnames-update-submit';
export const HOSTNAMES_UPDATE_CANCEL_BTN_ATTR =
  'data-recued-hostnames-update-cancel';
export const HOSTNAMES_PROGRAM_OPEN_BTN_ATTR = 'data-recued-hostnames-program-open';
export const HOSTNAMES_PROGRAM_FORM_ATTR = 'data-recued-hostnames-program-form';
export const HOSTNAMES_PROGRAM_FIELD_ATTR = 'data-recued-hostnames-program-field';
export const HOSTNAMES_PROGRAM_BLOCKED_ATTR = 'data-recued-hostnames-program-blocked';
export const HOSTNAMES_PROGRAM_SUBMIT_BTN_ATTR = 'data-recued-hostnames-program-submit';
export const HOSTNAMES_PROGRAM_CANCEL_BTN_ATTR = 'data-recued-hostnames-program-cancel';
export const HOSTNAMES_REMOVE_OPEN_BTN_ATTR = 'data-recued-hostnames-remove-open';
export const HOSTNAMES_REMOVE_CONFIRM_PANEL_ATTR =
  'data-recued-hostnames-remove-confirm-panel';
export const HOSTNAMES_REMOVE_CONFIRM_BTN_ATTR =
  'data-recued-hostnames-remove-confirm';
export const HOSTNAMES_REMOVE_CANCEL_BTN_ATTR =
  'data-recued-hostnames-remove-cancel';
// LAN-URL kickstart (slice 2) — the read-only "Reachable on your network"
// section listing the loopback + LAN addresses the server binds locally. The
// row attr carries the URL (test lookup by address); the kind attr carries
// `loopback` / `lan` so the at-a-glance chip is testable.
export const HOSTNAMES_LOCAL_URLS_ATTR = 'data-recued-hostnames-local-urls';
export const HOSTNAMES_LOCAL_URL_ROW_ATTR = 'data-recued-hostnames-local-url';
export const HOSTNAMES_LOCAL_URL_KIND_ATTR =
  'data-recued-hostnames-local-url-kind';
// R27 delta-B — Pro DDNS pause/resume control (the `<handle>.recued.net`
// publication toggle).
export const HOSTNAMES_DDNS_SECTION_ATTR = 'data-recued-hostnames-ddns';
export const HOSTNAMES_DDNS_STATE_ATTR = 'data-recued-hostnames-ddns-state';
export const HOSTNAMES_DDNS_TOGGLE_ATTR = 'data-recued-hostnames-ddns-toggle';
export const HOSTNAMES_DDNS_BLOCKED_ATTR = 'data-recued-hostnames-ddns-blocked';
export const HOSTNAMES_DDNS_ERROR_ATTR = 'data-recued-hostnames-ddns-error';
export const HOSTNAMES_DDNS_PROGRESS_ATTR = 'data-recued-hostnames-ddns-progress';
/** Listener-port checkbox group. The FIELDSET carries this attr (value =
 *  `add` / `update`) so a test can assert the control exists at all; each
 *  checkbox carries the form's own field attr with value `listener_port_<port>`
 *  so it is reachable the same way every other field in that form is. */
export const HOSTNAMES_PORTS_FIELDSET_ATTR = 'data-recued-hostnames-ports';
/** Present on a `byo_uploaded` row that has no certificate installed — the
 *  state in which the row can neither serve TLS nor pass `cert_proof`. */
export const HOSTNAMES_ROW_NEEDS_CERT_ATTR = 'data-recued-hostnames-row-needs-cert';
/** "Addresses you hand out" — one select per use an address is kept for
 *  (value = the use), its status line, the webhooks move confirmation, and the
 *  read-only line about links in notices. */
export const HOSTNAMES_ADDRESSES_ATTR = 'data-recued-hostnames-addresses';
export const HOSTNAMES_ADDRESS_SELECT_ATTR = 'data-recued-hostnames-address-select';
export const HOSTNAMES_ADDRESS_STATUS_ATTR = 'data-recued-hostnames-address-status';
export const HOSTNAMES_ADDRESS_CONFIRM_ATTR = 'data-recued-hostnames-address-confirm';
export const HOSTNAMES_ADDRESS_CONFIRM_BTN_ATTR = 'data-recued-hostnames-address-confirm-btn';
export const HOSTNAMES_ADDRESS_CANCEL_BTN_ATTR = 'data-recued-hostnames-address-cancel-btn';
export const HOSTNAMES_ADDRESS_ERROR_ATTR = 'data-recued-hostnames-address-error';
export const HOSTNAMES_ADDRESS_PROGRESS_ATTR = 'data-recued-hostnames-address-progress';
export const HOSTNAMES_ADDRESS_LINKS_ATTR = 'data-recued-hostnames-address-links';
/** On a remove confirmation or an edit form whose name is kept for a use
 *  (value = the name). */
export const HOSTNAMES_KEPT_WARNING_ATTR = 'data-recued-hostnames-kept-warning';
export const portFieldName = (port: HostnameListenerPort): string =>
  `listener_port_${port}`;

const LOCAL_URL_KIND_LABELS: Record<LocalServerUrl['kind'], string> = {
  loopback: 'This device',
  lan: 'LAN',
};

const CERT_SOURCE_LABELS: Record<HostnameCertSource, string> = {
  recued_acme: 'Managed by Recued',
  // D-235 — labelled so an existing row renders, but deliberately NOT offered
  // in the add/update dropdown below: the Domains panel is the supported way
  // to create one, because it runs the DNS preflight and shows the two
  // records (see the note at the dropdown). Issuance itself is live; this said
  // "P3 does not exist yet" until 2026-10-10, long after D-235 shipped P1–P5.
  recued_acme_custom: 'My own domain, managed by Recued',
  byo_uploaded: 'Upload my own certificate',
  byo_external: 'Looked after somewhere else',
};

const VERIFICATION_METHOD_LABELS: Record<HostnameVerificationMethod, string> = {
  cert_proof: 'Certificate proof',
  http_token: 'HTTP token',
  dns_txt: 'DNS TXT',
};

const TLS_TOPOLOGY_LABELS: Record<HostnameTlsTopology, string> = {
  server_terminated: 'By this server',
  upstream_terminated: 'By another service',
};

const formatTlsTopology = (topology: HostnameTlsTopology): string =>
  Object.hasOwn(TLS_TOPOLOGY_LABELS, topology) ? TLS_TOPOLOGY_LABELS[topology] : 'Unknown';

const OWNERSHIP_LABELS: Record<HostnameOwnershipStatus, string> = {
  pending: 'Pending',
  verified: 'Verified',
  failed: 'Failed',
};

const OWNERSHIP_CLASS: Record<HostnameOwnershipStatus, string> = {
  pending: 'hostnames-pill-pending',
  verified: 'hostnames-pill-verified',
  failed: 'hostnames-pill-failed',
};

/** ⛔ THE PILL USED TO SHOW OWNERSHIP, WHICH ANSWERS A DIFFERENT QUESTION. A
 *  Pro DDNS row registered by the enrollment service is `ownership_status:
 *  'verified'` the instant it appears — the handle reservation IS the proof for
 *  a Recued-controlled zone — so the panel said "Verified" while there was no
 *  certificate at all, at exactly the moment a new user is watching to see
 *  whether their hostname works.
 *
 *  Certificate PROVISIONING is now its own field, so the pill can say what the
 *  user is actually waiting on. `cert_provisioning` takes precedence when
 *  present; ownership remains the fallback for BYO rows and for legacy rows
 *  written before the column existed (absent ⇒ unknown, not assumed). */
const CERT_PROVISIONING_LABELS: Record<HostnameCertProvisioningState, string> = {
  pending: 'Provisioning…',
  failed: 'The certificate failed. Trying again',
  ready: 'Verified',
};

const CERT_PROVISIONING_CLASS: Record<HostnameCertProvisioningState, string> = {
  pending: 'hostnames-pill-pending',
  failed: 'hostnames-pill-failed',
  ready: 'hostnames-pill-verified',
};

export const HOSTNAMES_PANEL_STYLES = `
[${HOSTNAMES_PANEL_ATTR}] {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--surface);
}
.hostnames-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.hostnames-panel-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.hostnames-panel-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hostnames-row {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--surface);
}
.hostnames-row-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.hostnames-row-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.hostnames-row-meta,
.hostnames-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.hostnames-meta-label,
.hostnames-field-label {
  display: block;
  color: var(--muted-fg);
  font-size: 11px;
  margin-bottom: 3px;
}
.hostnames-meta-value {
  overflow-wrap: anywhere;
}
.hostnames-pill {
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
}
.hostnames-pill-pending {
  background: var(--warn-bg);
  color: var(--warn);
}
.hostnames-pill-verified {
  background: var(--ok-bg);
  color: var(--ok-fg);
}
.hostnames-pill-failed {
  background: var(--danger-bg);
  color: var(--danger);
}
.hostnames-cert-chip {
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
}
.hostnames-cert-chip-ok {
  background: var(--ok-bg);
  color: var(--ok-fg);
}
.hostnames-cert-chip-warning {
  background: var(--warn-bg);
  color: var(--warn);
}
.hostnames-cert-chip-expired {
  background: var(--danger-bg);
  color: var(--danger);
}
/* D-235 § 5.1 — the delegation chip. Shares the cert chip's shape so the two
   read as one row of status, and escalates colour with remaining lifetime:
   the same broken CNAME is a footnote three months out and an emergency next
   week. */
.hostnames-delegation-chip {
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
}
.hostnames-delegation-chip-notice {
  background: var(--warn-bg);
  color: var(--warn);
}
.hostnames-delegation-chip-warning {
  background: var(--warn-bg);
  color: var(--warn);
}
.hostnames-delegation-chip-incident {
  background: var(--danger-bg);
  color: var(--danger);
}
.hostnames-form,
.hostnames-verify-form,
.hostnames-detail-panel {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--surface);
}
.hostnames-input,
.hostnames-select {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 7px 8px;
  font: inherit;
  background: var(--surface);
}
.hostnames-checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
}
/* Which ports to listen on — spans both grid columns so the four checkboxes sit on one
   row rather than wrapping inside a half-width cell. */
.hostnames-ports-field {
  grid-column: 1 / -1;
}
.hostnames-ports {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  border: 0;
  margin: 0;
  padding: 0;
}
.hostnames-ports-hint {
  display: block;
  color: var(--muted-fg);
  font-size: 11px;
  margin-top: 4px;
}
.hostnames-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.hostnames-error {
  border-radius: 6px;
  background: var(--danger-bg);
  color: var(--danger);
  padding: 8px;
}
.hostnames-detail-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.hostnames-muted {
  color: var(--muted-fg);
}
.hostnames-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}
.hostnames-local-urls,
.hostnames-ddns {
  border-top: 1px solid var(--border);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hostnames-ddns {
  align-items: flex-start;
}
.hostnames-local-urls-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.hostnames-local-urls-desc {
  margin: 0;
}
.hostnames-local-url-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
}
.hostnames-local-url-value {
  overflow-wrap: anywhere;
  user-select: all;
}
.hostnames-local-url-kind-loopback {
  background: var(--surface);
  color: var(--muted-fg);
  border: 1px solid var(--border);
}
.hostnames-local-url-kind-lan {
  background: var(--ok-bg);
  color: var(--ok-fg);
}
.hostnames-addresses {
  border-top: 1px solid var(--border);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hostnames-addresses > p {
  margin: 0;
}
.hostnames-address-row {
  display: grid;
  grid-template-columns: minmax(0, 11rem) minmax(0, 1fr);
  gap: 4px 12px;
  align-items: center;
}
.hostnames-address-row > p {
  grid-column: 2;
  margin: 0;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.hostnames-address-problem {
  color: var(--danger);
}
@media (max-width: 640px) {
  .hostnames-address-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .hostnames-address-row > p {
    grid-column: 1;
  }
}
@media (max-width: 640px) {
  .hostnames-panel-header,
  .hostnames-row-main {
    align-items: stretch;
    flex-direction: column;
  }
  .hostnames-row-meta,
  .hostnames-form-grid {
    grid-template-columns: 1fr;
  }
}
` + '\n' + HOSTNAMES_WORKSPACE_STYLES;

// ---------------------------------------------------------------------------
// Caller seams and state
// ---------------------------------------------------------------------------

export type HostnamesListCaller = () => Promise<HostnameListResponse>;
export type HostnamesGetCaller = (
  input: HostnameGetRequest,
) => Promise<HostnameGetResponse>;
export type HostnamesAddCaller = (
  input: HostnameAddRequest,
) => Promise<HostnameMutationResponse>;
export type HostnamesUpdateCaller = (
  input: HostnameUpdateRequest,
) => Promise<HostnameMutationResponse>;
export type HostnamesRemoveCaller = (
  input: HostnameRemoveRequest,
) => Promise<HostnameRemoveResponse>;
export type HostnamesVerifyOwnershipCaller = (
  input: HostnameOwnershipProofInput,
) => Promise<HostnameOwnershipProofResult>;
/** LAN-URL kickstart (slice 2) — `network.local_urls` caller. Returns the
 *  loopback + LAN addresses the server binds locally, for the read-only
 *  "Reachable on your network" section. Optional: absent → the section is
 *  not rendered. */
export type NetworkLocalUrlsCaller = () => Promise<NetworkLocalUrlsResponse>;
export type HostnamesAddressUsesCaller = () => Promise<HostnameAddressUsesResponse>;
export type HostnamesSetAddressUseCaller = (
  args: HostnameSetAddressUseRequest,
) => Promise<HostnameAddressUsesResponse>;

/** D-425 — `collection.hostname.setProgram`. */
export type HostnamesSetProgramCaller = (
  args: HostnameSetProgramRequest,
) => Promise<HostnameSetProgramResponse>;

/** D-273 — `network.port_mapping` caller. Optional: absent → the router step
 *  keeps the wording it had before anything asked a router. */
export type NetworkPortMappingCaller = () => Promise<NetworkPortMappingResponse>;

/** R27 delta-B — Pro DDNS pause/resume control seams. */
export type DdnsStatusCaller = () => Promise<DdnsEnabledStatus>;
export type DdnsSetEnabledCaller = (
  input: DdnsSetEnabledRequest,
) => Promise<DdnsEnabledStatus>;

/** Cross-domain gate context for the Pro DDNS toggle, composed by the settings
 *  route (which holds the pro-convenience caller + the local store):
 *    - `published` — DDNS is actually live (`pro_convenience.status.items.ddns
 *      === 'active'`). The toggle is OFFERED only when true, so a pause can
 *      never be issued before a cloud record exists (Slice-1 no-row case).
 *    - `ddnsHostname` — the `<handle>.recued.net` FQDN (for the guard message).
 *    - `blockToggle` — the self-disconnect guard: BLOCK the toggle (don't offer
 *      pause) when this webclient reaches its server VIA that FQDN — OR when we
 *      cannot PROVE it doesn't (unreadable/unparseable `server_url`, missing
 *      hostname). Fail-CLOSED: an unprovable case blocks, so a user can never
 *      cut the connection issuing the pause. */
export interface DdnsControlContext {
  published: boolean;
  ddnsHostname: string | null;
  blockToggle: boolean;
}

export type DdnsControlContextCaller = () => Promise<DdnsControlContext>;

/** Normalize a DNS host for comparison: trim, lower-case, strip the trailing
 *  root dot(s) (`alice.recued.net.` ≡ `alice.recued.net`). Null for empty. */
const normalizeDnsHost = (host: string | null | undefined): string | null => {
  if (typeof host !== 'string') return null;
  const trimmed = host.trim().toLowerCase().replace(/\.+$/, '');
  return trimmed.length > 0 ? trimmed : null;
};

/** Pure self-disconnect guard (R27 delta-B): should the Pro DDNS pause toggle be
 *  BLOCKED? TRUE when this client is — or might be — connected to its server via
 *  the Pro DDNS handle: the dialed `server_url` host equals `<handle>.recued.net`
 *  (normalized), OR we cannot PROVE it differs (unreadable/unparseable
 *  `server_url`, or a missing hostname). FAILS CLOSED — an unprovable case
 *  blocks the toggle, so a user can never sever the connection issuing the pause.
 *  Exported for the route + unit tests. */
export const ddnsPauseWouldSelfDisconnect = (
  serverUrl: string | null | undefined,
  ddnsHostname: string | null | undefined,
): boolean => {
  const handle = normalizeDnsHost(ddnsHostname);
  if (handle === null) return true; // no hostname to compare → block
  if (!serverUrl) return true; // can't read the dialed host → block
  let dialed: string | null;
  try {
    dialed = normalizeDnsHost(new URL(serverUrl).hostname);
  } catch {
    return true; // unparseable server_url → block
  }
  if (dialed === null) return true; // empty host → block
  return dialed === handle; // block iff the dialed host IS the handle
};

type AddValues = {
  hostname: string;
  cert_source: HostnameCertSource;
  verification_method: HostnameVerificationMethod;
  verification_token_hash: string;
  /** Ports the public listener answers this hostname on. Always SENT, never
   *  left to the server's default: `normalizePorts` silently substitutes
   *  `[443]` for an empty array, so a form that omits the field cannot be
   *  distinguished from one that chose 443 — and the row then disagrees with
   *  whatever the user saw. Validated non-empty before submit. */
  listener_ports: HostnameListenerPort[];
  enabled: boolean;
};

type UpdateValues = {
  cert_source: HostnameCertSource;
  verification_method: HostnameVerificationMethod;
  verification_token_hash: string;
  listener_ports: HostnameListenerPort[];
  enabled: boolean;
};

type DetailValues = {
  hostname: string | null;
  loading: boolean;
  error: string | null;
  projection: HostnameProjection | null;
};

type RemoveValues = {
  hostname: string | null;
  saving: boolean;
  error: string | null;
};

type VerifyValues = {
  hostname: string | null;
  method: HostnameVerificationMethod;
  observed_token_hash: string;
  cert_matches_hostname: boolean;
  saving: boolean;
  error: string | null;
  result: HostnameOwnershipProofResult | null;
};

type ProgramValues = {
  opens: 'recued' | 'program';
  /** As typed. */
  port: string;
};

type VerifyDraftValues = Pick<VerifyValues,
  'hostname' | 'method' | 'observed_token_hash' | 'cert_matches_hostname'>;

const verificationDraftFor = (values: VerifyValues): VerifyDraftValues | null =>
  values.hostname === null ? null : {
    hostname: values.hostname,
    method: values.method,
    observed_token_hash: values.observed_token_hash,
    cert_matches_hostname: values.cert_matches_hostname,
  };

export interface HostnamesPanelState {
  loading: boolean;
  error: string | null;
  hostnames: HostnameProjection[];
  /** LAN-URL kickstart (slice 2) — loopback + LAN URLs the server binds
   *  locally. Empty when no `runLocalUrls` caller is supplied, the call is
   *  still in flight, or it failed (the section renders only when non-empty). */
  localUrls: LocalServerUrl[];
  add: {
    open: boolean;
    saving: boolean;
    error: string | null;
    values: AddValues;
  };
  update: {
    hostname: string | null;
    saving: boolean;
    error: string | null;
    values: UpdateValues;
  };
  detail: DetailValues;
  remove: RemoveValues;
  verify: VerifyValues;
  /** D-425 — what opens under a name. */
  program: {
    hostname: string | null;
    values: ProgramValues;
    /** This device may be reaching Recued by the name, and would be cut off:
     *  null while that is looked up. */
    cutsOff: boolean | null;
    saving: boolean;
    /** Saved, and the form stays open for what is left to say. */
    saved: boolean;
    error: string | null;
  };
  /** R27 delta-B — Pro DDNS pause/resume control. `available` gates rendering
   *  (the ddns callers are wired AND DDNS is published); `blockToggle` blocks
   *  the toggle (self-disconnect guard, fail-closed). */
  ddns: {
    available: boolean;
    enabled: boolean;
    blockToggle: boolean;
    hostname: string | null;
    busy: boolean;
    error: string | null;
  };
  /** "Addresses you hand out". `response` stays null until loaded — and on a
   *  server from before this block, which has no such call: the section then
   *  does not render. */
  addresses: {
    response: HostnameAddressUsesResponse | null;
    error: string | null;
    saving: HostnameAddressUse | null;
    /** A webhooks move waiting for the owner to accept what it costs. */
    confirm: { use: HostnameAddressUse; hostname: string | null } | null;
  };
}

interface HostnameDestination {
  href: string;
  label: string;
  reveal(): boolean;
}

export interface MountHostnamesPanelOptions {
  certificates?: HostnameDestination;
  customDomains?: HostnameDestination;
  host: HTMLElement;
  document?: Document;
  /** Defaults to this document's native discard confirmation. */
  confirmDiscard?: (prompt: string) => boolean;
  runList: HostnamesListCaller;
  runGet: HostnamesGetCaller;
  runAdd: HostnamesAddCaller;
  runUpdate: HostnamesUpdateCaller;
  runRemove: HostnamesRemoveCaller;
  runVerifyOwnership: HostnamesVerifyOwnershipCaller;
  runExternalProbe?: ReachabilityExternalProbeCaller;
  /** LAN-URL kickstart (slice 2) — when supplied, the panel fetches the
   *  server's loopback + LAN URLs and renders the read-only "Reachable on
   *  your network" section. Fetched separately from the hostname list so a
   *  slow/failing call never blocks the registry rows; absent → no section. */
  runLocalUrls?: NetworkLocalUrlsCaller;
  /** R27 delta-B — Pro DDNS pause/resume control. All three are wired together
   *  by the settings route (which composes `runDdnsControlContext` from the
   *  pro-convenience caller + the local store); absent → no Pro DDNS section. */
  runDdnsStatus?: DdnsStatusCaller;
  runDdnsSetEnabled?: DdnsSetEnabledCaller;
  runDdnsControlContext?: DdnsControlContextCaller;
  /** "Addresses you hand out" — read and pick. Absent read → no section;
   *  absent pick → the selects are read-only. */
  runAddressUses?: HostnamesAddressUsesCaller;
  runSetAddressUse?: HostnamesSetAddressUseCaller;
  /** D-426 § 6 — programs sharing Reception's address. */
  paths?: ReceptionProgramCallers;
  exposure?: HostnameDestination;
  /** D-425 — what opens under a name. Absent → it is not offered. */
  program?: {
    run: HostnamesSetProgramCaller;
    /** Whether this device may be reaching Recued by this name, and would be
     *  cut off if another program opened there. */
    mayCutOff(hostname: string): Promise<boolean>;
  };
  /** R26.4 Delta 4 — `Date.now`-compatible clock for the cert-expiry
   *  chip's relative copy + near-expiry severity. Defaults to `Date.now`;
   *  tests pin it so "expires in N days" is reproducible. */
  now?: () => number;
}

export interface HostnamesPanelMount {
  getState(): HostnamesPanelState;
  hasUnsavedChanges(): boolean;
  hasInFlightWork(): boolean;
  refreshPaths(): Promise<void>;
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  dispose(): void;
  openAdd(): void;
  cancelAdd(): void;
  setAddField(
    field: keyof AddValues,
    value: string | boolean | ReadonlyArray<HostnameListenerPort>,
  ): void;
  submitAdd(): Promise<void>;
  openDetail(hostname: string): Promise<void>;
  closeDetail(): void;
  openUpdate(hostname: string): void;
  cancelUpdate(): void;
  setUpdateField(
    field: keyof UpdateValues,
    value: string | boolean | ReadonlyArray<HostnameListenerPort>,
  ): void;
  submitUpdate(): Promise<void>;
  openRemove(hostname: string): void;
  cancelRemove(): void;
  confirmRemove(): Promise<void>;
  openVerify(hostname: string): void;
  cancelVerify(): void;
  setVerifyField(field: keyof Pick<
    VerifyValues,
    'method' | 'observed_token_hash' | 'cert_matches_hostname'
  >, value: string | boolean): void;
  submitVerify(): Promise<void>;
  /** D-425 — what opens under a name: Recued, or a program by its port. */
  openProgram(hostname: string): void;
  cancelProgram(): void;
  setProgramField<K extends keyof ProgramValues>(field: K, value: ProgramValues[K]): void;
  submitProgram(): Promise<void>;
  /** Pick the address kept for a use (`null` = automatic). Moving the
   *  webhooks address while webhooks are registered asks first. */
  setAddressUse(use: HostnameAddressUse, hostname: string | null): Promise<void>;
  confirmAddressUse(): Promise<void>;
  cancelAddressUse(): void;
}

const ADDRESS_USE_LABELS: Record<HostnameAddressUse, string> = {
  webhooks: 'Webhooks',
  reception: 'Reception links',
  customer_access: 'Customer access',
};

/** The same uses, inside a sentence. */
const ADDRESS_USE_NOUNS: Record<HostnameAddressUse, string> = {
  webhooks: 'webhooks',
  reception: 'Reception links',
  customer_access: 'customer access',
};

const joinWithAnd = (items: readonly string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** What a use's status line says. A value from a newer server that this
 *  client does not know still gets a line — never a blank. */
const addressStatus = (entry: HostnameAddressUseState): { text: string; problem: boolean } => {
  if (entry.hostname_unusable === true && entry.hostname !== undefined) {
    return {
      text: `${entry.hostname} can no longer be used. Pick another address.`,
      problem: true,
    };
  }
  switch (entry.source) {
    case 'configured':
      return {
        text: `Set on the server by RECUED_PUBLIC_BASE_URL: ${entry.base_url ?? ''}. It wins over a pick here.`,
        problem: false,
      };
    case 'owner':
      return { text: `In use: ${entry.base_url ?? ''}. You picked it.`, problem: false };
    case 'first_use':
      return {
        text: `In use: ${entry.base_url ?? ''}. Kept since it was first handed out.`,
        problem: false,
      };
    case 'automatic':
      return entry.base_url === null
        ? {
            text: 'No address yet. It needs one of your names, verified and with a certificate.',
            problem: true,
          }
        : {
            text: `Not handed out yet. It will use ${entry.base_url} and then keep it.`,
            problem: false,
          };
  }
  return { text: entry.base_url ?? 'No address yet.', problem: entry.base_url === null };
};

/** The address a use would hand out after a pick. */
const addressAfterPick = (
  response: HostnameAddressUsesResponse,
  use: HostnameAddressUse,
  hostname: string | null,
): string | null => {
  const current = response.uses.find((entry) => entry.use === use);
  if (current?.source === 'configured') return current.base_url;
  if (hostname === null) return response.choices[0]?.base_url ?? null;
  return response.choices.find((choice) => choice.hostname === hostname)?.base_url ?? null;
};

const DEFAULT_ADD_VALUES: AddValues = {
  hostname: '',
  cert_source: 'byo_external',
  verification_method: 'dns_txt',
  verification_token_hash: '',
  // Matches `DEFAULT_LISTENER_PORTS` in the server's hostname registry — the
  // form now STATES the default the storage layer would have applied silently.
  listener_ports: [443],
  enabled: true,
};

const DEFAULT_UPDATE_VALUES: UpdateValues = {
  cert_source: 'byo_external',
  verification_method: 'dns_txt',
  verification_token_hash: '',
  listener_ports: [443],
  enabled: true,
};

const DEFAULT_DETAIL_VALUES: DetailValues = {
  hostname: null,
  loading: false,
  error: null,
  projection: null,
};

const DEFAULT_REMOVE_VALUES: RemoveValues = {
  hostname: null,
  saving: false,
  error: null,
};

const DEFAULT_VERIFY_VALUES: VerifyValues = {
  hostname: null,
  method: 'dns_txt',
  observed_token_hash: '',
  cert_matches_hostname: false,
  saving: false,
  error: null,
  result: null,
};

const DEFAULT_PROGRAM: HostnamesPanelState['program'] = {
  hostname: null,
  values: { opens: 'recued', port: '' },
  cutsOff: null,
  saving: false,
  saved: false,
  error: null,
};

const programValuesFor = (row: HostnameProjection): ProgramValues =>
  row.program_port === undefined
    ? { opens: 'recued', port: '' }
    : { opens: 'program', port: String(row.program_port) };

const programSaveError = (err: unknown): string =>
  classifyRpcError(err).code === 'port_is_recueds'
    ? RECUED_PROGRAM_PORT
    : errMessage(err);

const errMessage = (err: unknown): string =>
  humanizeRpcError(err);

const compatibleMethodsFor = (
  certSource: HostnameCertSource,
): HostnameVerificationMethod[] => {
  if (certSource === 'recued_acme') return [];
  // D-235 § 3.2 — a hostname the FLEET will issue for takes only the two
  // challenge-response methods. `cert_proof` is refused server-side with
  // `cert_proof_insufficient`; offering it here would let the user pick an
  // option that always fails.
  if (certSource === 'recued_acme_custom') return ['dns_txt', 'http_token'];
  if (certSource === 'byo_external') return ['dns_txt', 'http_token'];
  return ['cert_proof', 'dns_txt', 'http_token'];
};

const defaultMethodFor = (certSource: HostnameCertSource): HostnameVerificationMethod =>
  compatibleMethodsFor(certSource)[0] ?? 'dns_txt';

/** Coerce a `setAddField('listener_ports', …)` value into the contract's own
 *  order, dropping anything not on the closed list. The test seam accepts
 *  `string | boolean | array` for every field uniformly, so this is the one
 *  place that has to be defensive about what it was handed. An empty result is
 *  ALLOWED here — `validateAdd` / `validateUpdate` is where "none selected"
 *  becomes an error the user can see, rather than a silent snap back to 443. */
const normalizePortSelection = (
  value: string | boolean | ReadonlyArray<HostnameListenerPort>,
): HostnameListenerPort[] => {
  if (!Array.isArray(value)) return [];
  const chosen = value as ReadonlyArray<HostnameListenerPort>;
  return HOSTNAME_LISTENER_PORTS.filter((port) => chosen.includes(port));
};

const upsertProjection = (
  rows: HostnameProjection[],
  next: HostnameProjection,
): HostnameProjection[] => {
  const idx = rows.findIndex((r) => r.hostname === next.hostname);
  if (idx < 0) return [...rows, next];
  const out = rows.slice();
  out[idx] = next;
  return out;
};

const removeProjection = (
  rows: HostnameProjection[],
  hostname: string,
): HostnameProjection[] => rows.filter((r) => r.hostname !== hostname);

const formatDate = (value: number | undefined): string => {
  if (value === undefined) return 'none';
  return formatClientDateTime(value, { invalidText: 'unknown' });
};

// R26.4 Delta 4 — cert-expiry "near expiry" threshold. Mirrors the
// backend's `HOSTNAME_CERT_RENEWAL_MONITORING_WINDOW_MS`
// (`backend/server/src/hostname/reconciliation-jobs.ts`, 14 days) so the
// UI turns amber on exactly the window the server starts requesting a
// renewal — the operator sees the warning before the auto-renewal fires.
const CERT_EXPIRY_WARNING_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CertExpirySeverity = 'none' | 'ok' | 'warning' | 'expired';

export interface CertExpiryDisplay {
  /** `none` when there is no cert (or a malformed timestamp) — the chip is
   *  not rendered. `expired` past the date; `warning` within the renewal
   *  window; `ok` otherwise. */
  severity: CertExpirySeverity;
  /** Short relative copy for the chip, e.g. "expires in 12 days" /
   *  "expired". */
  text: string;
}

/** Project a cert `expires_at` (unix-ms) into the at-a-glance chip
 *  display. `now` is injected so the relative copy is deterministic in
 *  tests. */
export const formatCertExpiry = (
  expires_at: number | undefined,
  now: number,
): CertExpiryDisplay => {
  if (expires_at === undefined || expires_at === 0) return { severity: 'none', text: '' };
  if (!Number.isFinite(expires_at)) return { severity: 'none', text: '' };
  const diff = expires_at - now;
  if (diff <= 0) return { severity: 'expired', text: 'the certificate has run out' };
  const days = Math.ceil(diff / DAY_MS);
  const rel =
    days <= 1
      ? 'runs out within a day'
      : days < 60
        ? `runs out in ${days} days`
        : `runs out in ${Math.round(days / 30)} months`;
  return {
    // Strict `<` so the amber threshold matches the backend renewal
    // trigger EXACTLY (Codex P1 fold): the reconciliation monitor renews
    // when `cert_expires_at - now < WINDOW` (it skips at `>=`), so the UI
    // must warn on the same open interval — at exactly the window, neither
    // fires yet.
    severity: diff < CERT_EXPIRY_WARNING_WINDOW_MS ? 'warning' : 'ok',
    text: rel,
  };
};

const proofFailureCopy = (result: Exclude<HostnameOwnershipProofResult, { ok: true }>): string => {
  if (result.code === 'method_mismatch' && result.expected_method !== undefined) {
    return `Expected ${VERIFICATION_METHOD_LABELS[result.expected_method]}.`;
  }
  if (result.code === 'recued_acme_preverified') return 'Recued has already checked the names it looks after.';
  // D-235 § 3.2 — say WHY, not just "incompatible". The user reaching this has
  // a valid certificate in hand and is being told it isn't the right kind of
  // evidence, which is unintuitive without the reason.
  if (result.code === 'cert_proof_insufficient') {
    return 'A certificate cannot prove Recued may get a new one for a domain you own. '
      + 'Use the DNS or the web method instead.';
  }
  if (result.code === 'missing_token_hash') return 'Recued has no code saved for this name.';
  if (result.code === 'incompatible_proof_method') return 'You cannot prove it that way for this kind of certificate.';
  if (result.code === 'not_found') return 'Recued does not know that name.';
  if (result.code === 'invalid_hostname') return 'That name is not valid.';
  return result.code;
};

const updateValuesFor = (row: HostnameProjection): UpdateValues => ({
  cert_source: row.cert_source,
  verification_method: row.verification_method ?? defaultMethodFor(row.cert_source),
  verification_token_hash: '',
  // Seed from the ROW, not from the default — an update form that opened on
  // `[443]` regardless would silently move an 8447 hostname back to 443 the
  // moment the user changed something unrelated and hit Save.
  listener_ports: [...row.listener_ports],
  enabled: row.enabled,
});

const sameFormValues = (left: UpdateValues, right: UpdateValues): boolean =>
  left.cert_source === right.cert_source
  && left.verification_method === right.verification_method
  && left.verification_token_hash === right.verification_token_hash
  && left.enabled === right.enabled
  && left.listener_ports.length === right.listener_ports.length
  && left.listener_ports.every((port) => right.listener_ports.includes(port));

const diagnosticResponseHasHostnameMatchedTls = (
  response: DiagnosticResponse,
): boolean =>
  response.results.some((result) =>
    result.kind === 'tls_handshake'
    && result.status === 'pass'
    && result.payload.kind === 'tls_handshake'
    && result.payload.cert_valid
    && result.payload.cert_matches_hostname,
  );

const buildAutoVerifyRequest = (
  row: HostnameProjection,
  method: HostnameVerificationMethod,
  response: DiagnosticResponse,
): HostnameOwnershipProofInput | null => {
  if (response.hostname !== row.hostname) return null;
  if (method === 'cert_proof') {
    return {
      hostname: row.hostname,
      method: 'cert_proof',
      cert_matches_hostname: diagnosticResponseHasHostnameMatchedTls(response),
    };
  }
  const observed = response.observed_token_hash?.trim();
  if (observed === undefined || observed.length === 0) return null;
  return {
    hostname: row.hostname,
    method,
    observed_token_hash: observed,
  };
};

// ---------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------

let nextHostnamesValidationId = 0;

export const mountHostnamesPanel = (
  opts: MountHostnamesPanelOptions,
): HostnamesPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountHostnamesPanel: no document available - pass `opts.document` for non-browser environments',
    );
  }
  // R26.4 Delta 4 — clock for the cert-expiry chip's relative copy.
  const now = opts.now ?? Date.now;

  let state: HostnamesPanelState = {
    loading: true,
    error: null,
    hostnames: [],
    localUrls: [],
    add: {
      open: false,
      saving: false,
      error: null,
      values: { ...DEFAULT_ADD_VALUES },
    },
    update: {
      hostname: null,
      saving: false,
      error: null,
      values: { ...DEFAULT_UPDATE_VALUES },
    },
    detail: { ...DEFAULT_DETAIL_VALUES },
    remove: { ...DEFAULT_REMOVE_VALUES },
    verify: { ...DEFAULT_VERIFY_VALUES },
    program: { ...DEFAULT_PROGRAM },
    ddns: {
      available: false,
      enabled: true,
      blockToggle: true,
      hostname: null,
      busy: false,
      error: null,
    },
    addresses: { response: null, error: null, saving: null, confirm: null },
  };
  let disposed = false;
  let loadGeneration = 0;
  let detailGeneration = 0;
  // Address snapshots also arrive after individual hostname mutations,
  // outside the roster refresh cycle. A pick returns the whole snapshot.
  let addressGeneration = 0;
  let addressCheck: 'pending' | 'ready' | 'failed' | 'unsupported' =
    opts.runAddressUses ? 'pending' : 'unsupported';
  let refreshAfterSave = false;
  let pendingLoad: Promise<void> = Promise.resolve();
  // Keep the starting form values even if a background list refresh replaces
  // the row. Field setters replace values instead of mutating this snapshot.
  let updateBaseline: UpdateValues | null = null;
  let verifyBaseline: VerifyDraftValues | null = null;
  let programBaseline: ProgramValues | null = null;
  let pendingWrites = 0;
  const trackWrite = <T>(request: Promise<T>): Promise<T> => {
    pendingWrites++;
    const settled = (): void => {
      pendingWrites--;
    };
    // Observe settlement while returning the original promise, so callers keep
    // their existing response and error handling order.
    void request.then(settled, settled);
    return request;
  };
  const editorBusy = (): boolean =>
    state.add.saving || state.update.saving || state.remove.saving || state.verify.saving
    || state.program.saving;
  const hasNameDraft = (): boolean => !disposed && (
    (state.add.open && (
      state.add.values.hostname !== DEFAULT_ADD_VALUES.hostname
      || !sameFormValues(state.add.values, DEFAULT_ADD_VALUES)
    ))
    || (state.update.hostname !== null && updateBaseline !== null
      && !sameFormValues(state.update.values, updateBaseline))
    || (state.verify.hostname !== null && verifyBaseline !== null && (
      state.verify.hostname !== verifyBaseline.hostname
      || state.verify.method !== verifyBaseline.method
      || state.verify.observed_token_hash !== verifyBaseline.observed_token_hash
      || state.verify.cert_matches_hostname !== verifyBaseline.cert_matches_hostname
    ))
    || (state.program.hostname !== null && programBaseline !== null && (
      state.program.values.opens !== programBaseline.opens
      // What was typed for a program is no change while Recued is chosen.
      || (state.program.values.opens === 'program' && state.program.values.port !== programBaseline.port)
    ))
  );
  const confirmDiscard = (prompt: string): boolean => {
    const view = doc.defaultView;
    return opts.confirmDiscard !== undefined ? opts.confirmDiscard(prompt)
      : typeof view?.confirm === 'function' ? view.confirm(prompt) : true;
  };
  const canSwitchEditor = (): boolean => {
    if (disposed || editorBusy()) return false;
    if (!hasNameDraft()) return true;
    return confirmDiscard('Discard the unsaved hostname changes?') && !disposed && !editorBusy();
  };
  const formSaving = (attr: string): boolean =>
    attr === HOSTNAMES_ADD_FIELD_ATTR ? state.add.saving
      : attr === HOSTNAMES_UPDATE_FIELD_ATTR ? state.update.saving
        : attr === HOSTNAMES_PROGRAM_FIELD_ATTR ? state.program.saving
          : attr === HOSTNAMES_VERIFY_FIELD_ATTR && state.verify.saving;

  const wrapper = doc.createElement('div');
  wrapper.setAttribute(HOSTNAMES_PANEL_ATTR, '');
  wrapper.className = 'hostnames-panel';
  opts.host.appendChild(wrapper);

  const validationMessageId = `hostnames-validation-${++nextHostnamesValidationId}`;
  const editorControls = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const bindChoiceChange = (
    control: HTMLInputElement | HTMLSelectElement,
    attr: string,
    field: string,
    onChange: () => void,
  ): void => {
    const tracksFocus = attr === HOSTNAMES_ADD_FIELD_ATTR || attr === HOSTNAMES_UPDATE_FIELD_ATTR
      || attr === HOSTNAMES_VERIFY_FIELD_ATTR || attr === HOSTNAMES_PROGRAM_FIELD_ATTR;
    const key = `${attr}:${field}`;
    control.disabled = formSaving(attr);
    if (tracksFocus) editorControls.set(key, control);
    control.addEventListener('change', () => {
      if (disposed || formSaving(attr) || (tracksFocus && editorControls.get(key) !== control)) return;
      const ownedFocus = tracksFocus && doc.activeElement === control;
      onChange();
      // A choice redraws the dependent fields. Return its own focus to the
      // current control, without taking focus for an unfocused scripted change.
      if (ownedFocus && !disposed) {
        const current = editorControls.get(key);
        if (current !== undefined && !current.disabled) current.focus({ preventScroll: true });
      }
    });
  };

  const clearChildren = (el: HTMLElement): void => {
    while (el.firstChild) el.removeChild(el.firstChild);
  };

  // Optional reads settle independently of the hostname roster. Keep their
  // render targets separate so status updates never detach an active editor
  // (which would discard native focus, selection, Undo and composition).
  const ddnsHost = doc.createElement('div');
  const addressesHost = doc.createElement('div');
  const localUrlsHost = doc.createElement('div');
  // A name refresh must not detach a path editor or disturb its selection.
  const headerHost = doc.createElement('div');
  const registryHost = doc.createElement('div');
  headerHost.className = registryHost.className = 'hostnames-group';
  const statusControls = new Map<string, { host: HTMLElement; controls: HTMLElement[]; target: HTMLElement }>();
  let statusFallback: HTMLElement | null = null;
  const statusOwner = (host?: HTMLElement): string | undefined => [...statusControls]
    .find(([, entry]) => (host === undefined || entry.host === host) && entry.controls.includes(doc.activeElement as HTMLElement))?.[0];
  const restoreStatusFocus = (owner: string | undefined): void => {
    if (owner === undefined || disposed) return;
    const target = statusControls.get(owner)?.target ?? statusFallback;
    if (!target || (target as HTMLInputElement).disabled) return;
    target.focus?.({ preventScroll: true });
    // A repaired address moves out of the warning area. Keep the control
    // in view only when the user was still working in this status region.
    if (statusControls.get(owner)?.host === addressesHost || owner === 'impact') {
      const confirmation = target.closest?.<HTMLElement>(`[${HOSTNAMES_ADDRESS_CONFIRM_ATTR}]`);
      scrollSettingsTarget(confirmation ?? target, 'nearest');
    }
  };
  const rememberStatus = (key: string, host: HTMLElement, controls: HTMLElement[], target: HTMLElement): void => {
    statusControls.set(key, { host, controls, target });
  };
  const statusProgress = (attr: string, text: string): HTMLElement => {
    const p = doc.createElement('p');
    p.className = 'hostnames-muted hostnames-status-progress';
    p.setAttribute(attr, '');
    p.setAttribute('role', 'status');
    p.setAttribute('aria-atomic', 'true');
    p.setAttribute('tabindex', '-1');
    p.textContent = text;
    return p;
  };
  const renderStatus = (host: HTMLElement, content: (target: HTMLElement) => void): void => {
    if (disposed) return;
    const owner = statusOwner(host);
    for (const [key, entry] of statusControls) if (entry.host === host) statusControls.delete(key);
    clearChildren(host);
    content(host);
    host.hidden = host.firstChild === null;
    restoreStatusFocus(owner);
  };
  const usageLabels = new Map<string, HTMLElement>();
  const keptWarnings: Array<() => void> = [];

  // Keep the form snapshot that produced a local error. Unrelated status or
  // roster redraws retain it; edits, reopened editors and server errors replace it.
  let localValidation: {
    attr: string;
    owner: ValidatedEditor;
    issue: ValidationIssue;
  } | null = null;
  type EditorFeedback = { node: HTMLElement | null; invalidControl: HTMLInputElement | HTMLSelectElement | null };
  const editorFeedback = new Map<string, EditorFeedback>();
  const clearValidationAssociation = (feedback: EditorFeedback): void => {
    const control = feedback.invalidControl;
    if (control === null) return;
    const descriptions = (control.getAttribute('aria-describedby') ?? '').split(/\s+/)
      .filter(id => id !== '' && id !== validationMessageId);
    if (descriptions.length === 0) control.removeAttribute('aria-describedby');
    else control.setAttribute('aria-describedby', descriptions.join(' '));
    if (control.getAttribute('aria-invalid') === 'true') control.removeAttribute('aria-invalid');
    feedback.invalidControl = null;
  };
  const mountEditorFeedback = (form: HTMLElement, attr: string, node: HTMLElement | null): EditorFeedback => {
    const feedback: EditorFeedback = { node, invalidControl: null };
    editorFeedback.set(attr, feedback);
    if (node !== null) form.appendChild(node);
    return feedback;
  };
  const clearEditorFeedback = (feedback: EditorFeedback): void => {
    // Remove only the current form's message. Replacing its inputs would lose
    // native focus, selection and Undo; kept-address warnings remain separate.
    if (feedback.invalidControl !== null) localValidation = null;
    clearValidationAssociation(feedback);
    feedback.node?.remove();
    feedback.node = null;
  };

  const makeButton = (
    label: string,
    icon: IconName,
    attr: string,
    variant: 'primary' | 'secondary' | 'danger',
    onClick: (event: MouseEvent) => void,
    disabled = false,
  ): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `rx-btn rx-btn-${variant} rx-btn-sm`;
    btn.innerHTML = renderActionLabel(icon, label);
    btn.setAttribute(attr, '');
    btn.disabled = disabled;
    btn.addEventListener('click', onClick);
    return btn;
  };

  const makeEditorSubmitButton = (
    label: string,
    buttonAttr: string,
    fieldAttr: string,
    onSubmit: (focusInvalid: boolean) => Promise<void>,
    disabled: boolean,
  ): HTMLButtonElement => {
    const feedback = editorFeedback.get(fieldAttr);
    return makeButton(label, 'save', buttonAttr, 'primary', (event) => {
      if (disposed || formSaving(fieldAttr) || feedback === undefined
        || editorFeedback.get(fieldAttr) !== feedback) return;
      // Only a native activation of this mounted form may move focus to its
      // invalid field. Public submissions and scripted clicks still validate.
      void onSubmit(event.isTrusted);
    }, disabled);
  };

  const makeField = (
    labelText: string,
    child: HTMLElement,
  ): HTMLLabelElement => {
    const label = doc.createElement('label');
    const span = doc.createElement('span');
    span.className = 'hostnames-field-label';
    span.textContent = labelText;
    label.appendChild(span);
    label.appendChild(child);
    return label;
  };

  const makeInput = (
    field: string,
    value: string,
    onInput: (value: string) => void,
    attr = HOSTNAMES_ADD_FIELD_ATTR,
    mono = false,
  ): HTMLInputElement => {
    const input = doc.createElement('input');
    input.className = mono ? 'hostnames-input hostnames-mono' : 'hostnames-input';
    input.type = 'text';
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('autocapitalize', 'none');
    input.setAttribute('autocorrect', 'off');
    input.value = value;
    input.disabled = formSaving(attr);
    input.setAttribute(attr, field);
    editorControls.set(`${attr}:${field}`, input);
    const feedback = editorFeedback.get(attr);
    input.addEventListener('input', () => {
      if (disposed || formSaving(attr) || feedback === undefined || editorFeedback.get(attr) !== feedback) return;
      onInput(input.value);
      clearEditorFeedback(feedback);
    });
    const submit = attr === HOSTNAMES_ADD_FIELD_ATTR ? submitAdd
      : attr === HOSTNAMES_UPDATE_FIELD_ATTR ? submitUpdate
        : attr === HOSTNAMES_PROGRAM_FIELD_ATTR ? submitProgram : null;
    if (submit !== null) {
      let composing = false;
      input.addEventListener('compositionstart', () => { composing = true; });
      input.addEventListener('compositionend', () => { composing = false; });
      input.addEventListener('keydown', (event) => {
        // Enter that accepts an IME candidate must not submit. Some browsers
        // expose that key only through the legacy composition code (229).
        if (event.key !== 'Enter' || !event.isTrusted || event.defaultPrevented
          || event.repeat || composing || event.isComposing || event.keyCode === 229
          || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (disposed || editorBusy() || feedback === undefined
          || editorFeedback.get(attr) !== feedback
          || editorControls.get(`${attr}:${field}`) !== input) return;
        event.preventDefault();
        // Use the same validation, focus and synchronous write lock as a
        // native activation of the current form's submit button.
        void submit(true);
      });
    }
    return input;
  };

  const makeVerifyInput = (
    field: string,
    value: string,
    onInput: (value: string) => void,
  ): HTMLInputElement => makeInput(field, value, onInput, HOSTNAMES_VERIFY_FIELD_ATTR, true);

  const makeCertSourceSelect = (
    attr: string,
    value: HostnameCertSource,
    onChange: (value: HostnameCertSource) => void,
  ): HTMLSelectElement => {
    const select = doc.createElement('select');
    select.className = 'hostnames-select';
    select.setAttribute(attr, 'cert_source');
    // ⚠ HAND-WRITTEN, NOT DERIVED FROM `HOSTNAME_CERT_SOURCES` — deliberately,
    //   and P5 KEPT IT THAT WAY rather than adding the member as P1 assumed.
    //
    //   `recued_acme_custom` (D-235) is a real source this panel RENDERS but
    //   does not OFFER, because the Domains panel below is the supported way to
    //   create one: it runs the DNS preflight, shows the two records
    //   copy-paste exact, and states the apex caveat. Adding the bare option
    //   here would let a user create a custom-domain row with none of that —
    //   a row that then sits `pending` forever while the reason lives in a
    //   check they were never shown. One guided path beats two paths where one
    //   silently omits the guidance.
    for (const source of ['byo_external', 'byo_uploaded', 'recued_acme'] as const) {
      const option = doc.createElement('option');
      option.value = source;
      option.textContent = CERT_SOURCE_LABELS[source];
      select.appendChild(option);
    }
    select.value = value;
    bindChoiceChange(select, attr, 'cert_source', () => onChange(select.value as HostnameCertSource));
    return select;
  };

  const makeAddCertSourceSelect = (): HTMLSelectElement =>
    makeCertSourceSelect(HOSTNAMES_ADD_FIELD_ATTR, state.add.values.cert_source, (cert_source) => {
      state = {
        ...state,
        add: {
          ...state.add,
          error: null,
          values: {
            ...state.add.values,
            cert_source,
            verification_method: defaultMethodFor(cert_source),
            verification_token_hash:
              cert_source === 'recued_acme' ? '' : state.add.values.verification_token_hash,
          },
        },
      };
      render();
    });

  const makeUpdateCertSourceSelect = (): HTMLSelectElement => {
    const current = state.update.values.cert_source;
    return makeCertSourceSelect(HOSTNAMES_UPDATE_FIELD_ATTR, current, (cert_source) => {
      state = {
        ...state,
        update: {
          ...state.update,
          error: null,
          values: {
            ...state.update.values,
            cert_source,
            verification_method: defaultMethodFor(cert_source),
            verification_token_hash:
              cert_source === 'recued_acme' ? '' : state.update.values.verification_token_hash,
          },
        },
      };
      render();
    });
  };

  const makeMethodSelect = (
    attr: string,
    methods: HostnameVerificationMethod[],
    value: HostnameVerificationMethod,
    onChange: (value: HostnameVerificationMethod) => void,
  ): HTMLSelectElement => {
    const select = doc.createElement('select');
    select.className = 'hostnames-select';
    select.setAttribute(attr, 'method');
    for (const method of methods) {
      const option = doc.createElement('option');
      option.value = method;
      option.textContent = VERIFICATION_METHOD_LABELS[method];
      select.appendChild(option);
    }
    select.value = methods.includes(value) ? value : methods[0] ?? 'dns_txt';
    bindChoiceChange(select, attr, 'method', () => onChange(select.value as HostnameVerificationMethod));
    return select;
  };

  /** Listener-port checkbox group. One box per member of the closed
   *  `HOSTNAME_LISTENER_PORTS` list — DERIVED from contracts, not hand-written,
   *  so a port added there appears here without a second edit (the cert-source
   *  select above is hand-written for the opposite reason: it deliberately
   *  withholds a source, which is a product decision; there is no port this
   *  form means to withhold). */
  const makePortsField = (
    attr: string,
    kind: 'add' | 'update',
    selected: ReadonlyArray<HostnameListenerPort>,
    onToggle: (ports: HostnameListenerPort[]) => void,
  ): HTMLElement => {
    const wrap = doc.createElement('div');
    wrap.className = 'hostnames-ports-field';
    const legend = doc.createElement('span');
    legend.className = 'hostnames-field-label';
    legend.textContent = 'Which ports to listen on';
    wrap.appendChild(legend);

    const group = doc.createElement('div');
    group.className = 'hostnames-ports';
    group.setAttribute(HOSTNAMES_PORTS_FIELDSET_ATTR, kind);
    for (const port of HOSTNAME_LISTENER_PORTS) {
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = selected.includes(port);
      box.setAttribute(attr, portFieldName(port));
      bindChoiceChange(box, attr, portFieldName(port), () => {
        // Rebuild from the closed list rather than splicing the previous
        // array, so the result is always in contract order and can never
        // hold a duplicate.
        const next = HOSTNAME_LISTENER_PORTS.filter((p) =>
          p === port ? box.checked : selected.includes(p),
        );
        onToggle([...next]);
      });
      const label = doc.createElement('label');
      label.className = 'hostnames-checkbox-label';
      label.appendChild(box);
      const text = doc.createElement('span');
      text.textContent = String(port);
      label.appendChild(text);
      group.appendChild(label);
    }
    wrap.appendChild(group);

    const hint = doc.createElement('span');
    hint.className = 'hostnames-ports-hint';
    hint.textContent =
      '443 is the standard HTTPS port. Pick an alternate only when something else already holds 443 on this machine.';
    wrap.appendChild(hint);
    return wrap;
  };

  const renderError = (message: string, attr = HOSTNAMES_PANEL_ERROR_ATTR): HTMLParagraphElement => {
    const p = doc.createElement('p');
    p.className = 'hostnames-error';
    p.setAttribute(attr, '');
    p.setAttribute('role', 'alert');
    p.textContent = message;
    return p;
  };

  const renderAddForm = (): void => {
    if (!state.add.open) return;
    const form = doc.createElement('div');
    form.className = 'hostnames-form';
    form.setAttribute(HOSTNAMES_ADD_FORM_ATTR, '');

    const formTitle = doc.createElement('h4');
    formTitle.className = 'hostnames-form-title';
    formTitle.textContent = 'Add a hostname';
    form.appendChild(formTitle);

    const feedback = mountEditorFeedback(form, HOSTNAMES_ADD_FIELD_ATTR,
      state.add.error === null ? null : renderError(state.add.error));

    const grid = doc.createElement('div');
    grid.className = 'hostnames-form-grid';
    grid.appendChild(
      makeField(
        'Hostname',
        makeInput('hostname', state.add.values.hostname, (hostname) => {
          state = {
            ...state,
            add: {
              ...state.add,
              error: null,
              values: { ...state.add.values, hostname },
            },
          };
        }),
      ),
    );
    grid.appendChild(makeField('Where the certificate comes from', makeAddCertSourceSelect()));

    const methods = compatibleMethodsFor(state.add.values.cert_source);
    if (methods.length > 0) {
      grid.appendChild(
        makeField(
          'How you prove you own it',
          makeMethodSelect(
            HOSTNAMES_ADD_FIELD_ATTR,
            methods,
            state.add.values.verification_method,
            (verification_method) => {
              state = {
                ...state,
                add: {
                  ...state.add,
                  error: null,
                  values: { ...state.add.values, verification_method },
                },
              };
              render();
            },
          ),
        ),
      );
      if (state.add.values.verification_method !== 'cert_proof') {
        grid.appendChild(
          makeField(
            'Proof code',
            makeInput(
              'verification_token_hash',
              state.add.values.verification_token_hash,
              (verification_token_hash) => {
                state = {
                  ...state,
                  add: {
                    ...state.add,
                    error: null,
                    values: { ...state.add.values, verification_token_hash },
                  },
                };
              },
            ),
          ),
        );
      }
    }

    grid.appendChild(
      makePortsField(
        HOSTNAMES_ADD_FIELD_ATTR,
        'add',
        state.add.values.listener_ports,
        (listener_ports) => {
          state = {
            ...state,
            add: {
              ...state.add,
              error: null,
              values: { ...state.add.values, listener_ports },
            },
          };
          render();
        },
      ),
    );

    const enabled = doc.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = state.add.values.enabled;
    enabled.disabled = state.add.saving;
    enabled.setAttribute(HOSTNAMES_ADD_FIELD_ATTR, 'enabled');
    enabled.addEventListener('change', () => {
      if (disposed || state.add.saving || editorFeedback.get(HOSTNAMES_ADD_FIELD_ATTR) !== feedback) return;
      state = {
        ...state,
        add: {
          ...state.add,
          error: null,
          values: { ...state.add.values, enabled: enabled.checked },
        },
      };
      clearEditorFeedback(feedback);
    });
    const enabledLabel = doc.createElement('label');
    enabledLabel.className = 'hostnames-checkbox-label';
    enabledLabel.appendChild(enabled);
    const enabledText = doc.createElement('span');
    enabledText.textContent = 'Enabled';
    enabledLabel.appendChild(enabledText);

    const actions = doc.createElement('div');
    actions.className = 'hostnames-actions';
    actions.appendChild(
      makeButton('Cancel', 'close', HOSTNAMES_ADD_CANCEL_BTN_ATTR, 'secondary', () => {
        handle.cancelAdd();
      }, state.add.saving),
    );
    actions.appendChild(
      makeEditorSubmitButton(
        state.add.saving ? 'Adding...' : 'Add hostname',
        HOSTNAMES_ADD_SUBMIT_BTN_ATTR,
        HOSTNAMES_ADD_FIELD_ATTR,
        submitAdd,
        state.add.saving,
      ),
    );

    form.appendChild(grid);
    form.appendChild(enabledLabel);
    form.appendChild(actions);
    headerHost.appendChild(form);
  };

  const renderUpdateForm = (row: HostnameProjection): HTMLElement | null => {
    if (state.update.hostname !== row.hostname) return null;
    const form = doc.createElement('div');
    form.className = 'hostnames-form';
    form.setAttribute(HOSTNAMES_UPDATE_FORM_ATTR, row.hostname);

    const formTitle = doc.createElement('h4');
    formTitle.className = 'hostnames-form-title';
    formTitle.textContent = 'Edit hostname';
    form.appendChild(formTitle);

    const feedback = mountEditorFeedback(form, HOSTNAMES_UPDATE_FIELD_ATTR,
      state.update.error === null ? null : renderError(state.update.error));

    const grid = doc.createElement('div');
    grid.className = 'hostnames-form-grid';
    grid.appendChild(makeField('Where the certificate comes from', makeUpdateCertSourceSelect()));

    const methods = compatibleMethodsFor(state.update.values.cert_source);
    if (methods.length > 0) {
      grid.appendChild(
        makeField(
          'How you prove you own it',
          makeMethodSelect(
            HOSTNAMES_UPDATE_FIELD_ATTR,
            methods,
            state.update.values.verification_method,
            (verification_method) => {
              state = {
                ...state,
                update: {
                  ...state.update,
                  error: null,
                  values: { ...state.update.values, verification_method },
                },
              };
              render();
            },
          ),
        ),
      );
      if (state.update.values.verification_method !== 'cert_proof') {
        grid.appendChild(
          makeField(
            'New proof code',
            makeInput(
              'verification_token_hash',
              state.update.values.verification_token_hash,
              (verification_token_hash) => {
                state = {
                  ...state,
                  update: {
                    ...state.update,
                    error: null,
                    values: { ...state.update.values, verification_token_hash },
                  },
                };
              },
              HOSTNAMES_UPDATE_FIELD_ATTR,
              true,
            ),
          ),
        );
      }
    }

    grid.appendChild(
      makePortsField(
        HOSTNAMES_UPDATE_FIELD_ATTR,
        'update',
        state.update.values.listener_ports,
        (listener_ports) => {
          state = {
            ...state,
            update: {
              ...state.update,
              error: null,
              values: { ...state.update.values, listener_ports },
            },
          };
          render();
        },
      ),
    );

    const enabled = doc.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = state.update.values.enabled;
    enabled.disabled = state.update.saving;
    enabled.setAttribute(HOSTNAMES_UPDATE_FIELD_ATTR, 'enabled');
    enabled.addEventListener('change', () => {
      if (disposed || state.update.saving || editorFeedback.get(HOSTNAMES_UPDATE_FIELD_ATTR) !== feedback) return;
      state = {
        ...state,
        update: {
          ...state.update,
          error: null,
          values: { ...state.update.values, enabled: enabled.checked },
        },
      };
      clearEditorFeedback(feedback);
    });
    const enabledLabel = doc.createElement('label');
    enabledLabel.className = 'hostnames-checkbox-label';
    enabledLabel.appendChild(enabled);
    const enabledText = doc.createElement('span');
    enabledText.textContent = 'Enabled';
    enabledLabel.appendChild(enabledText);

    const actions = doc.createElement('div');
    actions.className = 'hostnames-actions';
    actions.appendChild(
      makeButton('Cancel', 'close', HOSTNAMES_UPDATE_CANCEL_BTN_ATTR, 'secondary', () => {
        handle.cancelUpdate();
      }, state.update.saving),
    );
    actions.appendChild(
      makeEditorSubmitButton(
        state.update.saving ? 'Saving...' : 'Save changes',
        HOSTNAMES_UPDATE_SUBMIT_BTN_ATTR,
        HOSTNAMES_UPDATE_FIELD_ATTR,
        submitUpdate,
        state.update.saving,
      ),
    );

    form.appendChild(grid);
    form.appendChild(enabledLabel);
    form.appendChild(makeKeptWarningHost(row.hostname, 'Switching it off', enabled));
    form.appendChild(actions);
    return form;
  };

  // The precise date and fingerprint are available in Details.
  const renderCertExpiryChip = (parent: HTMLElement, expires_at: number | undefined): void => {
    const display = formatCertExpiry(expires_at, now());
    if (display.severity === 'none') return;
    const chip = doc.createElement('span');
    chip.className = `hostnames-cert-chip hostnames-cert-chip-${display.severity}`;
    chip.setAttribute(HOSTNAMES_ROW_CERT_EXPIRY_ATTR, display.severity);
    const prefix = display.severity === 'ok' ? '' : '⚠ ';
    chip.textContent = `${prefix}${display.text}`;
    parent.appendChild(chip);
  };

  /** D-235 § 5.1 — the delegation notice.
   *
   *  ⛔ THIS IS THE WHOLE POINT OF THE SLICE, AND IT HAS TO SIT NEXT TO A PILL
   *  THAT SAYS "VERIFIED". A custom domain whose `_acme-challenge` CNAME was
   *  deleted keeps a valid certificate, keeps serving handshakes, and keeps
   *  reporting `cert_provisioning: 'ready'` — for about sixty days. Nothing in
   *  the row would say otherwise, which is exactly how the failure stays
   *  invisible until it is an outage. The chip is the one thing that does. */
  const renderDelegationChip = (
    parent: HTMLElement,
    row: HostnameProjection,
  ): void => {
    const urgency = row.delegation_urgency;
    if (urgency === undefined || urgency === 'none') return;
    const chip = doc.createElement('span');
    chip.className = `hostnames-delegation-chip hostnames-delegation-chip-${urgency}`;
    chip.setAttribute(HOSTNAMES_ROW_DELEGATION_ATTR, urgency);
    chip.textContent =
      row.delegation_state === 'unknown'
        // ⚠ Never phrased as "your record is gone". A failed lookup is a fact
        //   about OUR resolver; accusing the user's zone on that evidence is
        //   how a warning gets ignored the next time it is right.
        ? '⚠ Delegation unchecked'
        : urgency === 'incident'
          ? 'Delegation broken — renewal will fail'
          : '⚠ Delegation broken';
    parent.appendChild(chip);
  };

  const renderMeta = (
    parent: HTMLElement,
    label: string,
    value: string,
    mono = false,
  ): void => {
    const box = doc.createElement('div');
    const l = doc.createElement('span');
    l.className = 'hostnames-meta-label';
    l.textContent = label;
    const v = doc.createElement('span');
    v.className = mono
      ? 'hostnames-meta-value hostnames-mono'
      : 'hostnames-meta-value';
    v.textContent = value;
    box.appendChild(l);
    box.appendChild(v);
    parent.appendChild(box);
  };

  const renderDetailPanel = (row: HostnameProjection): HTMLElement | null => {
    if (state.detail.hostname !== row.hostname) return null;
    const panel = doc.createElement('div');
    panel.className = 'hostnames-detail-panel';
    panel.setAttribute(HOSTNAMES_DETAIL_PANEL_ATTR, row.hostname);

    const title = doc.createElement('h4');
    title.className = 'hostnames-detail-title';
    title.textContent = 'About this name';
    panel.appendChild(title);

    if (state.detail.loading) {
      const p = doc.createElement('p');
      p.className = 'hostnames-muted';
      p.setAttribute(HOSTNAMES_PANEL_STATUS_ATTR, '');
      p.textContent = 'Loading…';
      panel.appendChild(p);
    } else if (state.detail.error !== null) {
      panel.appendChild(renderError(state.detail.error));
    } else if (state.detail.projection === null) {
      const p = doc.createElement('p');
      p.className = 'hostnames-muted';
      p.setAttribute(HOSTNAMES_PANEL_STATUS_ATTR, '');
      p.textContent = 'Recued does not know that name.';
      panel.appendChild(p);
    } else {
      const detail = state.detail.projection;
      renderCertExpiryChip(panel, detail.cert_expires_at);
      const meta = doc.createElement('div');
      meta.className = 'hostnames-row-meta';
      renderMeta(meta, 'Name id', detail.hostname_id, true);
      renderMeta(meta, 'Hostname', detail.hostname);
      renderMeta(meta, 'What opens there', detail.program_port === undefined
        ? 'Recued'
        : `The program on port ${String(detail.program_port)}`);
      renderMeta(meta, 'Where the certificate comes from', CERT_SOURCE_LABELS[detail.cert_source]);
      renderMeta(meta, 'Ownership', OWNERSHIP_LABELS[detail.ownership_status]);
      renderMeta(meta, 'How the certificate is served', formatTlsTopology(detail.tls_topology));
      renderMeta(meta, 'Ports', detail.listener_ports.join(', ') || 'none');
      renderMeta(meta, 'Enabled', detail.enabled ? 'yes' : 'no');
      renderMeta(meta, 'Recued keeps the address up to date', detail.ddns_managed ? 'yes' : 'no');
      renderMeta(meta, 'How you prove you own it', detail.verification_method
        ? VERIFICATION_METHOD_LABELS[detail.verification_method]
        : 'none');
      // A bare "none" told the user nothing about WHY. The enrollment service
      // records the closed-list reason from its last failed attempt, so show it
      // rather than leaving them to guess whether anything is happening.
      renderMeta(
        meta,
        'Certificate',
        detail.cert_provisioning === 'failed' && detail.cert_last_error
          ? `Failed (${detail.cert_last_error}) — retrying automatically`
          : detail.cert_provisioning === 'pending'
            ? 'Provisioning…'
            : detail.cert_provisioning === 'ready'
              ? 'Ready'
              : 'Unknown',
      );
      renderMeta(meta, 'Certificate fingerprint', detail.cert_fingerprint ?? 'none', true);
      renderMeta(meta, 'Certificate runs out', formatDate(detail.cert_expires_at));
      renderMeta(meta, 'Who issued it', detail.cert_chain_metadata?.issuer ?? 'none');
      renderMeta(meta, 'Who it is for', detail.cert_chain_metadata?.subject ?? 'none');
      panel.appendChild(meta);
    }

    const actions = doc.createElement('div');
    actions.className = 'hostnames-actions';
    actions.appendChild(
      makeButton('Close', 'close', HOSTNAMES_DETAIL_CLOSE_BTN_ATTR, 'secondary', () => {
        handle.closeDetail();
      }, state.detail.loading),
    );
    panel.appendChild(actions);
    return panel;
  };

  /** The uses this name is kept for — a remove or a switch-off stops them. */
  const keptUsesFor = (hostname: string): HostnameAddressUse[] =>
    (state.addresses.response?.uses ?? [])
      .filter((entry) =>
        (entry.source === 'owner' || entry.source === 'first_use') && entry.hostname === hostname)
      .map((entry) => entry.use);

  type EndsItsUse = 'Removing it' | 'Switching it off' | 'Opening another program there';
  const renderKeptWarning = (
    hostname: string,
    action: EndsItsUse,
  ): HTMLParagraphElement | null => {
    const uses = keptUsesFor(hostname);
    if (uses.length === 0) return null;
    const p = renderError(
      `${hostname} is the address kept for ${joinWithAnd(uses.map((use) => ADDRESS_USE_NOUNS[use]))}. `
      + `${action} stops ${uses.length === 1 ? 'it' : 'them'} until you pick another address `
      + 'under "Addresses you hand out".',
    );
    p.setAttribute(HOSTNAMES_KEPT_WARNING_ATTR, hostname);
    return p;
  };

  const renderAddressCheck = (host: HTMLElement, fallback: HTMLElement, local: boolean): void => {
    const key = local ? 'impact' : 'addresses';
    const owner = local ? host : addressesHost;
    if (addressCheck === 'failed') {
      const message = local
        ? 'Could not check which services use this name. Switching it off, removing it or opening another program there could stop links or webhooks.'
        : (state.addresses.error ?? 'Could not check addresses.')
          + (state.addresses.response ? ' The addresses shown may be out of date.' : '');
      const warning = renderError(message, local ? 'data-recued-hostnames-impact-error' : HOSTNAMES_ADDRESS_ERROR_ATTR);
      const retry = makeButton('Retry', 'refresh', 'data-recued-hostnames-address-retry', 'secondary', () => {
        if (statusControls.get(key)?.target === retry) void loadAddresses();
      });
      host.appendChild(warning);
      host.appendChild(retry);
      rememberStatus(key, owner, [retry], retry);
    } else if (addressCheck === 'pending' && (local || !state.addresses.saving)) {
      const progress = statusProgress('data-recued-hostnames-address-check',
        local ? 'Checking which services use this name…' : 'Checking addresses…');
      host.appendChild(progress);
      rememberStatus(key, owner, [progress], progress);
    } else {
      rememberStatus(key, owner, fallback.hasAttribute(HOSTNAMES_KEPT_WARNING_ATTR) ? [fallback] : [], fallback);
    }
  };

  const makeKeptWarningHost = (
    hostname: string, action: EndsItsUse, fallback: HTMLElement,
  ): HTMLElement => {
    const host = doc.createElement('div');
    const refresh = () => renderStatus(host, target => {
      const warning = renderKeptWarning(hostname, action);
      if (warning !== null) {
        warning.setAttribute('tabindex', '-1');
        target.appendChild(warning);
      }
      renderAddressCheck(target, warning ?? fallback, true);
    });
    keptWarnings.push(refresh);
    refresh();
    return host;
  };

  const updateUsageLabel = (label: HTMLElement, hostname: string): void => {
    const uses = keptUsesFor(hostname);
    label.hidden = uses.length === 0;
    label.textContent = uses.length === 0 ? '' : `Kept for ${joinWithAnd(uses.map(use => ADDRESS_USE_LABELS[use]))}`;
  };

  const updateAddressViews = (): void => {
    renderStatus(addressesHost, renderAddresses);
    const reception = state.addresses.response?.uses.find(entry => entry.use === 'reception');
    paths?.setAddress(addressCheck === 'ready' ? reception?.base_url ?? null : null);
    for (const refresh of keptWarnings) refresh();
    for (const [hostname, label] of usageLabels) updateUsageLabel(label, hostname);
  };

  const renderRemoveConfirm = (row: HostnameProjection): HTMLElement | null => {
    if (state.remove.hostname !== row.hostname) return null;
    const panel = doc.createElement('div');
    panel.className = 'hostnames-detail-panel';
    panel.setAttribute(HOSTNAMES_REMOVE_CONFIRM_PANEL_ATTR, row.hostname);

    if (state.remove.error !== null) panel.appendChild(renderError(state.remove.error));
    const cancel = makeButton('Cancel', 'close', HOSTNAMES_REMOVE_CANCEL_BTN_ATTR, 'secondary', () => {
      handle.cancelRemove();
    }, state.remove.saving);
    panel.appendChild(makeKeptWarningHost(row.hostname, 'Removing it', cancel));
    const p = doc.createElement('p');
    p.className = 'hostnames-muted';
    p.textContent = `Remove ${row.hostname} from your list of names?`;
    panel.appendChild(p);

    const actions = doc.createElement('div');
    actions.className = 'hostnames-actions';
    actions.appendChild(cancel);
    actions.appendChild(
      makeButton(
        state.remove.saving ? 'Removing...' : 'Confirm remove',
        'delete',
        HOSTNAMES_REMOVE_CONFIRM_BTN_ATTR,
        'danger',
        () => {
          void handle.confirmRemove();
        },
        state.remove.saving,
      ),
    );
    panel.appendChild(actions);
    return panel;
  };

  const renderVerifyForm = (row: HostnameProjection): HTMLElement | null => {
    if (state.verify.hostname !== row.hostname) return null;
    const methods = compatibleMethodsFor(row.cert_source);
    if (methods.length === 0) return null;

    const form = doc.createElement('div');
    form.className = 'hostnames-verify-form';
    form.setAttribute(HOSTNAMES_VERIFY_FORM_ATTR, row.hostname);

    let message: HTMLElement | null = null;
    if (state.verify.error !== null) {
      message = renderError(state.verify.error, HOSTNAMES_PANEL_ERROR_ATTR);
    } else if (state.verify.result?.ok) {
      const p = doc.createElement('p');
      p.className = 'hostnames-muted';
      p.setAttribute(HOSTNAMES_PANEL_STATUS_ATTR, '');
      p.textContent = state.verify.result.status === 'verified'
        ? 'You own it. Checked.'
        : 'Recued could not show that you own it.';
      message = p;
    } else if (state.verify.saving && opts.runExternalProbe !== undefined) {
      const p = doc.createElement('p');
      p.className = 'hostnames-muted';
      p.setAttribute(HOSTNAMES_VERIFY_AUTO_PROBE_STATUS_ATTR, '');
      p.textContent = 'Checking from the outside…';
      message = p;
    }
    const feedback = mountEditorFeedback(form, HOSTNAMES_VERIFY_FIELD_ATTR, message);

    const grid = doc.createElement('div');
    grid.className = 'hostnames-form-grid';
    grid.appendChild(
      makeField(
        'How you prove you own it',
        makeMethodSelect(
          HOSTNAMES_VERIFY_FIELD_ATTR,
          methods,
          state.verify.method,
          (method) => {
            state = {
              ...state,
              verify: {
                ...state.verify,
                method,
                error: null,
                result: null,
              },
            };
            render();
          },
        ),
      ),
    );

    if (state.verify.method === 'cert_proof') {
      const input = doc.createElement('input');
      input.type = 'checkbox';
      input.checked = state.verify.cert_matches_hostname;
      input.disabled = state.verify.saving;
      input.setAttribute(HOSTNAMES_VERIFY_FIELD_ATTR, 'cert_matches_hostname');
      input.addEventListener('change', () => {
        if (disposed || state.verify.saving || editorFeedback.get(HOSTNAMES_VERIFY_FIELD_ATTR) !== feedback) return;
        state = {
          ...state,
          verify: {
            ...state.verify,
            cert_matches_hostname: input.checked,
            error: null,
            result: null,
          },
        };
        clearEditorFeedback(feedback);
      });
      const label = doc.createElement('label');
      label.className = 'hostnames-checkbox-label';
      label.appendChild(input);
      const text = doc.createElement('span');
      text.textContent = 'The certificate matches the name';
      label.appendChild(text);
      grid.appendChild(label);
    } else {
      grid.appendChild(
        makeField(
          'The proof code Recued saw',
          makeVerifyInput(
            'observed_token_hash',
            state.verify.observed_token_hash,
            (observed_token_hash) => {
              state = {
                ...state,
                verify: {
                  ...state.verify,
                  observed_token_hash,
                  error: null,
                  result: null,
                },
              };
            },
          ),
        ),
      );
    }

    const actions = doc.createElement('div');
    actions.className = 'hostnames-actions';
    actions.appendChild(
      makeButton('Cancel', 'close', HOSTNAMES_VERIFY_CANCEL_BTN_ATTR, 'secondary', () => {
        handle.cancelVerify();
      }, state.verify.saving),
    );
    actions.appendChild(
      makeButton(
        state.verify.saving ? 'Verifying...' : 'Show that you own it',
        'check',
        HOSTNAMES_VERIFY_SUBMIT_BTN_ATTR,
        'primary',
        () => {
          void handle.submitVerify();
        },
        state.verify.saving,
      ),
    );

    form.appendChild(grid);
    form.appendChild(actions);
    return form;
  };

  /** D-425 § 5 — Recued, or another program on the computer it runs on. */
  const renderProgramForm = (row: HostnameProjection): HTMLElement | null => {
    if (state.program.hostname !== row.hostname) return null;
    const { values, cutsOff, saving, saved, error } = state.program;
    const paragraph = (text: string, className = 'hostnames-muted'): HTMLParagraphElement => {
      const p = doc.createElement('p');
      p.className = className;
      p.textContent = text;
      return p;
    };
    const form = doc.createElement('div');
    form.className = 'hostnames-form';
    form.setAttribute(HOSTNAMES_PROGRAM_FORM_ATTR, row.hostname);
    const title = doc.createElement('h4');
    title.className = 'hostnames-form-title';
    title.textContent = `What opens at ${row.hostname}`;
    form.appendChild(title);
    mountEditorFeedback(form, HOSTNAMES_PROGRAM_FIELD_ATTR, error === null ? null : renderError(error));

    const choices = doc.createElement('div');
    choices.setAttribute('role', 'radiogroup');
    choices.setAttribute('aria-label', title.textContent);
    const choose = (opens: ProgramValues['opens'], label: string): HTMLInputElement => {
      const radio = doc.createElement('input');
      radio.type = 'radio';
      radio.name = `${validationMessageId}-program`;
      radio.checked = values.opens === opens;
      radio.setAttribute(HOSTNAMES_PROGRAM_FIELD_ATTR, opens);
      bindChoiceChange(radio, HOSTNAMES_PROGRAM_FIELD_ATTR, opens, () => { handle.setProgramField('opens', opens); });
      const wrap = doc.createElement('label');
      wrap.className = 'hostnames-checkbox-label';
      wrap.appendChild(radio);
      const text = doc.createElement('span');
      text.textContent = label;
      wrap.appendChild(text);
      choices.appendChild(wrap);
      return radio;
    };
    choose('recued', 'Recued');
    const other = choose('program', 'Another program on the computer Recued runs on');
    form.appendChild(choices);

    if (cutsOff !== false) {
      other.disabled = true;
      if (cutsOff) {
        const blocked = paragraph(
          'Another program there could cut this browser off. It may be reaching your server through '
          + `${row.hostname}. Switch to another address with Change address, under Settings, then Servers. `
          + 'After that you can change this.',
        );
        blocked.setAttribute(HOSTNAMES_PROGRAM_BLOCKED_ATTR, '');
        form.appendChild(blocked);
      }
    }

    if (values.opens === 'program') {
      const input = makeInput('port', values.port, (port) => {
        state = { ...state, program: { ...state.program, error: null, values: { ...state.program.values, port } } };
      }, HOSTNAMES_PROGRAM_FIELD_ATTR, true);
      input.setAttribute('inputmode', 'numeric');
      form.appendChild(makeField(PROGRAM_PORT_LABEL, input));
      form.appendChild(paragraph(PROGRAM_PORT_HINT));
      form.appendChild(paragraph(
        `Everyone who visits ${row.hostname} gets that program, and Recued asks nobody to sign in there. `
        + 'If the program lets people on its own computer in without a password, it lets everyone in.',
        '',
      ));
      if (row.program_port === undefined) {
        form.appendChild(paragraph('Phones and browsers that reach Recued at this name no longer will.'));
        form.appendChild(makeKeptWarningHost(row.hostname, 'Opening another program there', input));
      }
    }

    const actions = doc.createElement('div');
    actions.className = 'hostnames-actions';
    actions.appendChild(
      makeButton(saved ? 'Close' : 'Cancel', 'close', HOSTNAMES_PROGRAM_CANCEL_BTN_ATTR, 'secondary', () => {
        handle.cancelProgram();
      }, saving),
    );
    actions.appendChild(
      makeEditorSubmitButton(
        saving ? 'Saving...' : 'Save changes',
        HOSTNAMES_PROGRAM_SUBMIT_BTN_ATTR,
        HOSTNAMES_PROGRAM_FIELD_ATTR,
        submitProgram,
        saving,
      ),
    );
    form.appendChild(actions);
    return form;
  };

  const renderRows = (): void => {
    if (state.loading) {
      const p = doc.createElement('p');
      p.className = 'hostnames-muted';
      p.setAttribute(HOSTNAMES_PANEL_STATUS_ATTR, '');
      p.textContent = 'Loading your names…';
      registryHost.appendChild(p);
      return;
    }
    if (state.hostnames.length === 0) {
      if (state.error !== null) return;
      const p = doc.createElement('p');
      p.className = 'hostnames-muted';
      p.setAttribute(HOSTNAMES_PANEL_EMPTY_ATTR, '');
      p.textContent = 'You have not added any names yet.';
      registryHost.appendChild(p);
      return;
    }

    const list = doc.createElement('div');
    list.className = 'hostnames-panel-list';
    for (const row of state.hostnames) {
      const item = doc.createElement('div');
      item.className = 'hostnames-row';
      item.setAttribute(HOSTNAMES_ROW_ATTR, row.hostname);

      const main = doc.createElement('div');
      main.className = 'hostnames-row-main';
      const name = doc.createElement('div');
      name.className = 'hostnames-row-name';
      name.textContent = row.hostname;
      const pill = doc.createElement('span');
      // Provisioning wins when known — see the note on CERT_PROVISIONING_LABELS.
      const provisioning = row.cert_provisioning;
      const pillClass = provisioning
        ? CERT_PROVISIONING_CLASS[provisioning]
        : OWNERSHIP_CLASS[row.ownership_status];
      const pillLabel = provisioning
        ? CERT_PROVISIONING_LABELS[provisioning]
        : OWNERSHIP_LABELS[row.ownership_status];
      pill.className = `hostnames-pill ${pillClass}`;
      // The status ATTRIBUTE keeps carrying the provisioning value when there
      // is one, so a test or a stylesheet can target the real state rather than
      // inferring it from the label text.
      pill.setAttribute(HOSTNAMES_ROW_STATUS_ATTR, provisioning ?? row.ownership_status);
      pill.textContent = pillLabel;
      main.appendChild(name);
      main.appendChild(pill);
      renderCertExpiryChip(main, row.cert_expires_at);
      renderDelegationChip(main, row);

      item.appendChild(main);
      const summary = doc.createElement('div');
      summary.className = 'hostnames-row-summary';
      const info = doc.createElement('span');
      info.textContent = [
        row.enabled ? '' : 'Disabled',
        row.program_port === undefined ? '' : `Opens the program on port ${String(row.program_port)}`,
        row.cert_source === 'byo_uploaded'
          ? row.cert_fingerprint ? 'Uploaded certificate' : 'Certificate required'
          : CERT_SOURCE_LABELS[row.cert_source],
        row.listener_ports.length === 0 ? 'No ports' : `Port${row.listener_ports.length > 1 ? 's' : ''} ${row.listener_ports.join(', ')}`,
      ].filter(Boolean).join(' · ');
      summary.appendChild(info);
      const usage = doc.createElement('strong');
      usageLabels.set(row.hostname, usage);
      updateUsageLabel(usage, row.hostname);
      summary.appendChild(usage);
      item.appendChild(summary);

      // A `byo_uploaded` row with no certificate installed is a DEAD ROW: the
      // SNI dispatcher fails its handshake `tls_domain_unknown`, and the one
      // proof method this source unlocks (`cert_proof`) asserts a live
      // handshake served a matching cert — so it can never be verified either.
      // Nothing else on this row says where the certificate goes.
      if (row.cert_source === 'byo_uploaded' && row.cert_fingerprint === undefined) {
        const hint = doc.createElement('p');
        hint.className = 'hostnames-muted';
        hint.setAttribute(HOSTNAMES_ROW_NEEDS_CERT_ATTR, row.hostname);
        hint.textContent =
          'No certificate yet. Upload the certificate and its private key under Certificates. '
          + 'Until then this name cannot be used safely, and cannot prove itself.';
        item.appendChild(hint);
      }

      const actions = doc.createElement('div');
      actions.className = 'hostnames-actions';
      actions.setAttribute('role', 'group');
      actions.setAttribute('aria-label', row.hostname);
      actions.appendChild(
        makeButton(
          'Details',
          'info',
          HOSTNAMES_DETAIL_OPEN_BTN_ATTR,
          'secondary',
          () => {
            void handle.openDetail(row.hostname);
          },
          editorBusy() || (state.detail.loading && state.detail.hostname === row.hostname),
        ),
      );
      actions.appendChild(
        makeButton(
          'Edit',
          'rename',
          HOSTNAMES_UPDATE_OPEN_BTN_ATTR,
          'secondary',
          () => {
            handle.openUpdate(row.hostname);
          },
          editorBusy(),
        ),
      );
      if (opts.program !== undefined) {
        actions.appendChild(
          makeButton(
            'What opens here',
            'link',
            HOSTNAMES_PROGRAM_OPEN_BTN_ATTR,
            'secondary',
            () => {
              handle.openProgram(row.hostname);
            },
            editorBusy(),
          ),
        );
      }
      if (row.cert_source !== 'recued_acme') {
        actions.appendChild(
          makeButton(
            row.ownership_status === 'verified' ? 'Re-verify' : 'Verify',
            'check',
            HOSTNAMES_VERIFY_OPEN_BTN_ATTR,
            'secondary',
            () => {
              handle.openVerify(row.hostname);
            },
            editorBusy(),
          ),
        );
      }
      actions.appendChild(
        makeButton(
          'Remove',
          'delete',
          HOSTNAMES_REMOVE_OPEN_BTN_ATTR,
          'danger',
          () => {
            handle.openRemove(row.hostname);
          },
          editorBusy(),
        ),
      );
      item.appendChild(actions);

      const detailPanel = renderDetailPanel(row);
      if (detailPanel !== null) item.appendChild(detailPanel);
      const updateForm = renderUpdateForm(row);
      if (updateForm !== null) item.appendChild(updateForm);
      const removeConfirm = renderRemoveConfirm(row);
      if (removeConfirm !== null) item.appendChild(removeConfirm);
      const verifyForm = renderVerifyForm(row);
      if (verifyForm !== null) item.appendChild(verifyForm);
      const programForm = renderProgramForm(row);
      if (programForm !== null) item.appendChild(programForm);
      list.appendChild(item);
    }
    registryHost.appendChild(list);
  };

  // R27 delta-B — flip the Pro DDNS publish state (pause/resume). Cloud-first
  // happens server-side; here we busy-gate, call the rpc, adopt the returned
  // effective `enabled`, and surface failures inline (mirrors the server-pill
  // pause control). Refreshes nothing else — pause only affects this slice.
  const doSetDdnsEnabled = async (enabled: boolean): Promise<void> => {
    if (disposed || opts.runDdnsSetEnabled === undefined || state.ddns.busy
      || !state.ddns.available || state.ddns.blockToggle) return;
    state = { ...state, ddns: { ...state.ddns, busy: true, error: null } };
    renderStatus(ddnsHost, renderProDdns);
    try {
      const res = await trackWrite(opts.runDdnsSetEnabled({ enabled }));
      if (disposed) return;
      state = { ...state, ddns: { ...state.ddns, busy: false, enabled: res.enabled } };
    } catch (err) {
      if (disposed) return;
      state = { ...state, ddns: { ...state.ddns, busy: false, error: errMessage(err) } };
    }
    renderStatus(ddnsHost, renderProDdns);
  };

  // R27 delta-B — the Pro DDNS pause/resume control. Renders ONLY when DDNS is
  // published (`state.ddns.available`), so a pause can never be issued before a
  // cloud record exists. If this webclient is connected VIA the handle, the
  // toggle is BLOCKED (pausing would sever this connection) until the user
  // re-points Server URL.
  const renderProDdns = (target: HTMLElement): void => {
    if (!state.ddns.available) return;
    const section = doc.createElement('div');
    section.className = 'hostnames-ddns';
    section.setAttribute(HOSTNAMES_DDNS_SECTION_ATTR, '');

    const title = doc.createElement('h3');
    title.className = 'hostnames-local-urls-title';
    title.textContent = 'Your Pro web address';
    title.setAttribute('tabindex', '-1');
    section.appendChild(title);

    const host = state.ddns.hostname ?? 'Your Pro web address';
    const status = doc.createElement('p');
    status.className = 'hostnames-muted';
    status.setAttribute(HOSTNAMES_DDNS_STATE_ATTR, state.ddns.enabled ? 'published' : 'paused');
    status.textContent = state.ddns.enabled
      ? `${host} is live and points at this server.`
      : `${host} is paused. It does not point at this server right now.`;
    section.appendChild(status);

    if (state.ddns.blockToggle) {
      const blocked = doc.createElement('p');
      blocked.className = 'hostnames-muted';
      blocked.setAttribute(HOSTNAMES_DDNS_BLOCKED_ATTR, '');
      blocked.textContent =
        `Pausing could cut this browser off. It may be reaching your server ` +
        `through ${host}. Switch to another address (a LAN URL or a custom domain) ` +
        'with Change address, under Settings, then Servers. After that you can pause.';
      section.appendChild(blocked);
      rememberStatus('ddns', target, [], title);
      target.appendChild(section);
      return;
    }

    let toggle: HTMLElement;
    if (state.ddns.enabled) {
      const warn = doc.createElement('p');
      warn.className = 'hostnames-muted';
      warn.textContent =
        `Pausing stops ${host} pointing at your server. Anything reaching it through ` +
        'that address, including you from somewhere else, goes dark until you start it again. It does ' +
        'NOT cancel Pro. You keep paying, and paying again will not start it up. ' +
        'Manage billing in the dashboard.';
      section.appendChild(warn);
      toggle = makeButton('Pause the address', 'pause', HOSTNAMES_DDNS_TOGGLE_ATTR, 'danger', () => {
        void doSetDdnsEnabled(false);
      }, state.ddns.busy);
      section.appendChild(toggle);
    } else {
      toggle = makeButton('Start the address again', 'play', HOSTNAMES_DDNS_TOGGLE_ATTR, 'primary', () => {
        void doSetDdnsEnabled(true);
      }, state.ddns.busy);
      section.appendChild(toggle);
    }

    if (state.ddns.error !== null) {
      const err = renderError(state.ddns.error);
      err.setAttribute(HOSTNAMES_DDNS_ERROR_ATTR, '');
      section.appendChild(err);
    }
    if (state.ddns.busy) {
      toggle.setAttribute('aria-busy', 'true');
      const progress = statusProgress(HOSTNAMES_DDNS_PROGRESS_ATTR, 'Updating your Pro web address…');
      section.appendChild(progress);
      rememberStatus('ddns', target, [toggle, progress], progress);
    } else rememberStatus('ddns', target, [toggle], toggle);
    target.appendChild(section);
  };

  const renderLocalUrls = (target: HTMLElement): void => {
    // Render only when at least one address is known — this covers both the
    // "no caller" case (the slice stays empty) and the brief in-flight window,
    // so the section never flickers an empty header.
    if (state.localUrls.length === 0) return;
    const section = doc.createElement('div');
    section.className = 'hostnames-local-urls';
    section.setAttribute(HOSTNAMES_LOCAL_URLS_ATTR, '');

    const title = doc.createElement('h3');
    title.className = 'hostnames-local-urls-title';
    title.textContent = 'Reachable on your network';
    section.appendChild(title);

    const desc = doc.createElement('p');
    desc.className = 'hostnames-muted hostnames-local-urls-desc';
    desc.textContent =
      'Use these to reach this server from other devices on your own network.';
    section.appendChild(desc);

    for (const entry of state.localUrls) {
      const row = doc.createElement('div');
      row.className = 'hostnames-local-url-row';
      row.setAttribute(HOSTNAMES_LOCAL_URL_ROW_ATTR, entry.url);

      const value = doc.createElement('span');
      value.className = 'hostnames-mono hostnames-local-url-value';
      value.textContent = entry.url;
      row.appendChild(value);

      const kind = doc.createElement('span');
      kind.className = `hostnames-pill hostnames-local-url-kind-${entry.kind}`;
      kind.setAttribute(HOSTNAMES_LOCAL_URL_KIND_ATTR, entry.kind);
      kind.textContent = LOCAL_URL_KIND_LABELS[entry.kind];
      row.appendChild(kind);

      section.appendChild(row);
    }
    target.appendChild(section);
  };

  const makeLink = (destination: HostnameDestination): HTMLAnchorElement => {
    const link = doc.createElement('a');
    link.className = 'hostnames-link';
    link.setAttribute('href', destination.href);
    link.textContent = destination.label;
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (disposed || !wrapper.contains(link) || destination.reveal()) event.preventDefault();
    });
    return link;
  };

  const makeCertificateNotice = (): HTMLElement | null => {
    const time = now();
    const urgent = state.hostnames
      .map(row => ({ row, expiry: formatCertExpiry(row.cert_expires_at, time) }))
      .filter(({ expiry }) => expiry.severity === 'expired' || expiry.severity === 'warning')
      .sort((a, b) => a.row.cert_expires_at! - b.row.cert_expires_at!);
    const first = urgent[0];
    if (!first) return null;
    const notice = doc.createElement('div');
    notice.className = 'hostnames-expiry-notice';
    notice.setAttribute('data-recued-hostnames-expiry', first.expiry.severity);
    const title = doc.createElement('strong');
    title.textContent = first.expiry.severity === 'expired' ? 'Certificate expired' : `Certificate ${first.expiry.text}`;
    notice.appendChild(title);
    const name = doc.createElement('span');
    name.textContent = first.row.hostname;
    notice.appendChild(name);
    if (urgent.length > 1) {
      const more = doc.createElement('details');
      const summary = doc.createElement('summary');
      summary.textContent = `${urgent.length - 1} more to review`;
      more.appendChild(summary);
      for (const { row, expiry } of urgent.slice(1)) {
        const line = doc.createElement('p');
        line.textContent = `${row.hostname} · ${expiry.text}`;
        more.appendChild(line);
      }
      notice.appendChild(more);
    }
    if (opts.certificates) notice.appendChild(makeLink(opts.certificates));
    return notice;
  };

  // Keep the disclosure open across independent address refreshes.
  let certificateNotice: HTMLElement | null = null;
  const appendCertificateNotice = (target: HTMLElement): void => {
    if (!certificateNotice) return;
    target.appendChild(certificateNotice);
    for (const tag of ['summary', 'a']) {
      const control = certificateNotice.querySelector?.<HTMLElement>(tag);
      if (control) rememberStatus(`expiry:${tag}`, addressesHost, [control], control);
    }
  };

  const renderAddresses = (target: HTMLElement): void => {
    if (addressCheck === 'unsupported') {
      appendCertificateNotice(target);
      return;
    }
    const response = state.addresses.response;
    const section = doc.createElement('div');
    section.className = 'hostnames-addresses';
    section.setAttribute(HOSTNAMES_ADDRESSES_ATTR, '');
    const title = doc.createElement('h4');
    title.className = 'hostnames-local-urls-title';
    title.setAttribute('tabindex', '-1');
    title.textContent = 'Addresses you hand out';
    section.appendChild(title);
    renderAddressCheck(section, title, false);
    if (addressCheck !== 'failed' && state.addresses.error !== null) {
      section.appendChild(renderError(state.addresses.error, HOSTNAMES_ADDRESS_ERROR_ATTR));
    }
    const attention = doc.createElement('div');
    attention.className = 'hostnames-attention';
    section.appendChild(attention);
    const regular = doc.createElement('div');
    regular.className = 'hostnames-address-grid';
    section.appendChild(regular);

    if (response !== null) {
      for (const use of HOSTNAME_ADDRESS_USES) {
        const entry = response.uses.find((candidate) => candidate.use === use);
        if (entry === undefined) continue;
        const row = doc.createElement('div');
        row.className = 'hostnames-address-row';
        row.setAttribute('data-recued-hostnames-address-use', use);

        const select = doc.createElement('select');
        select.className = 'hostnames-select';
        select.setAttribute(HOSTNAMES_ADDRESS_SELECT_ATTR, use);
        const addOption = (value: string, text: string, disabled = false): void => {
          const option = doc.createElement('option');
          option.value = value;
          option.textContent = text;
          option.disabled = disabled;
          select.appendChild(option);
        };
        addOption('', entry.source === 'configured' ? 'Set by server' : 'Automatic');
        for (const choice of response.choices) addOption(choice.hostname, choice.base_url);
        const kept = entry.source === 'owner' || entry.source === 'first_use'
          ? entry.hostname ?? ''
          : '';
        // A kept name that stopped working still shows, so the select tells
        // the truth about what is kept — it just cannot be picked again.
        if (kept !== '' && !response.choices.some((choice) => choice.hostname === kept)) {
          addOption(kept, `${kept} (no longer works)`, true);
        }
        select.value = kept;
        select.disabled = entry.source === 'configured'
          || opts.runSetAddressUse === undefined
          || state.addresses.saving !== null
          || state.addresses.confirm !== null;
        select.addEventListener('change', () => {
          if (select.disabled || statusControls.get(`address:${use}`)?.target !== select) return;
          void handle.setAddressUse(use, select.value === '' ? null : select.value);
        });
        // A grid row, not `makeField`: the label and the select sit in their
        // own columns, so the select is named for assistive tech directly.
        select.setAttribute('aria-label', ADDRESS_USE_LABELS[use]);
        const label = doc.createElement('span');
        label.className = 'hostnames-field-label';
        label.textContent = entry.hostname_unusable ? `${ADDRESS_USE_LABELS[use]} stopped` : ADDRESS_USE_LABELS[use];
        row.appendChild(label);
        row.appendChild(select);
        label.setAttribute('tabindex', '-1');
        let focusTarget: HTMLElement = select.disabled ? label : select;
        const progress = state.addresses.saving === use
          ? statusProgress(HOSTNAMES_ADDRESS_PROGRESS_ATTR, 'Updating this address…') : null;
        if (progress !== null) { row.appendChild(progress); focusTarget = progress; }
        rememberStatus(`address:${use}`, target, progress === null ? [select] : [select, progress], focusTarget);
        rememberStatus(`cancel:${use}`, target, [], focusTarget);
        rememberStatus(`confirm:${use}`, target, [], focusTarget);

        const status = addressStatus(entry);
        const line = doc.createElement('p');
        line.className = status.problem ? 'hostnames-address-problem' : 'hostnames-muted';
        line.setAttribute(HOSTNAMES_ADDRESS_STATUS_ATTR, use);
        line.id = `${validationMessageId}-${use}`;
        select.setAttribute('aria-describedby', line.id);
        line.textContent = status.text;
        row.appendChild(line);
        (entry.hostname_unusable ? attention : regular).appendChild(row);

        const pending = state.addresses.confirm;
        if (pending !== null && pending.use === use) {
          const count = response.registered_webhooks;
          const next = addressAfterPick(response, use, pending.hostname);
          const panel = doc.createElement('div');
          panel.className = 'hostnames-detail-panel';
          panel.setAttribute(HOSTNAMES_ADDRESS_CONFIRM_ATTR, use);
          const warn = doc.createElement('p');
          warn.className = 'hostnames-muted';
          warn.textContent =
            `Move the webhooks address to ${next ?? 'no address'}? `
            + `${String(count)} webhook${count === 1 ? ' was' : 's were'} set up with `
            + `${entry.base_url ?? 'the address kept before'}. After the move, each one stops `
            + 'taking events until you update its address at the other service.';
          panel.appendChild(warn);
          const actions = doc.createElement('div');
          actions.className = 'hostnames-actions';
          const cancel = makeButton('Cancel', 'close', HOSTNAMES_ADDRESS_CANCEL_BTN_ATTR, 'secondary', () => {
            if (state.addresses.confirm === pending) handle.cancelAddressUse();
          });
          actions.appendChild(cancel);
          const confirm = makeButton('Change the address', 'save', HOSTNAMES_ADDRESS_CONFIRM_BTN_ATTR, 'danger', () => {
            if (state.addresses.confirm === pending) void handle.confirmAddressUse();
          });
          actions.appendChild(confirm);
          panel.appendChild(actions);
          rememberStatus(`address:${use}`, target, [select], cancel);
          rememberStatus(`cancel:${use}`, target, [cancel], cancel);
          rememberStatus(`confirm:${use}`, target, [confirm], confirm);
          row.appendChild(panel);
        }
      }

      const { app, answers } = response.links_now;
      const links = doc.createElement('p');
      links.className = 'hostnames-muted';
      links.setAttribute(HOSTNAMES_ADDRESS_LINKS_ATTR, '');
      links.textContent =
        'Links in notices and emails use the best available address when sent. '
        + (app === null && answers === null
          ? 'No address works for them right now.'
          : app === answers
            ? `Right now that is ${app ?? ''}.`
            : `Right now that is ${app ?? 'none'} for links into the app, and ${answers ?? 'none'} for answer links.`);
      section.appendChild(links);
    }
    appendCertificateNotice(attention);
    target.appendChild(section);
  };

  const render = (): void => {
    if (disposed) return;
    const owner = statusOwner();
    for (const feedback of editorFeedback.values()) clearValidationAssociation(feedback);
    editorControls.clear();
    editorFeedback.clear();
    keptWarnings.length = 0;
    usageLabels.clear();
    statusControls.clear();
    clearChildren(headerHost);
    clearChildren(registryHost);

    const header = doc.createElement('div');
    header.className = 'hostnames-panel-header';
    const title = doc.createElement('h3');
    title.className = 'hostnames-panel-title';
    title.textContent = 'Hostnames';
    title.setAttribute('tabindex', '-1');
    statusFallback = title;
    header.appendChild(title);
    header.appendChild(
      makeButton('Add hostname', 'link', HOSTNAMES_ADD_OPEN_BTN_ATTR, 'primary', () => {
        handle.openAdd();
        wrapper.querySelector?.<HTMLElement>(`[${HOSTNAMES_ADD_FIELD_ATTR}="hostname"]`)?.focus?.();
      }, state.add.open || editorBusy()),
    );
    headerHost.appendChild(header);

    if (state.error !== null) headerHost.appendChild(renderError(state.error));
    renderAddForm();
    certificateNotice = makeCertificateNotice();
    renderStatus(addressesHost, renderAddresses);

    const registry = doc.createElement('div');
    registry.className = 'hostnames-registry-header';
    const heading = doc.createElement('h4');
    heading.className = 'hostnames-local-urls-title';
    heading.textContent = 'Your hostnames';
    registry.appendChild(heading);
    if (!certificateNotice && opts.certificates) registry.appendChild(makeLink(opts.certificates));
    if (opts.customDomains) registry.appendChild(makeLink(opts.customDomains));
    registryHost.appendChild(registry);
    renderRows();
    renderStatus(ddnsHost, renderProDdns);
    renderStatus(localUrlsHost, renderLocalUrls);
    applyValidationAssociation();
    restoreStatusFocus(owner);
  };

  const loadAddresses = async (saveError: string | null = null): Promise<void> => {
    if (disposed || !opts.runAddressUses) return;
    if (state.addresses.saving !== null) {
      // A hostname mutation also finished. Read again after the pick so an
      // intermediate server view can never displace the saved address.
      refreshAfterSave = true;
      return;
    }
    const ticket = ++addressGeneration;
    addressCheck = 'pending';
    state = { ...state, addresses: { ...state.addresses, error: saveError } };
    updateAddressViews();
    try {
      const response = await opts.runAddressUses();
      if (disposed || ticket !== addressGeneration) return;
      addressCheck = 'ready';
      state = { ...state, addresses: { ...state.addresses, response } };
    } catch (err) {
      if (disposed || ticket !== addressGeneration) return;
      // Servers predating the optional method have no address section.
      const unsupported = classifyRpcError(err).code === 'unknown_method' && !state.addresses.response;
      addressCheck = unsupported ? 'unsupported' : 'failed';
      const error = unsupported ? null : [saveError, errMessage(err)].filter(Boolean).join(' ');
      state = { ...state, addresses: { ...state.addresses, error } };
    }
    updateAddressViews();
  };

  const saveAddressUse = async (
    use: HostnameAddressUse,
    hostname: string | null,
  ): Promise<void> => {
    if (disposed || !opts.runSetAddressUse || state.addresses.saving !== null) return;
    ++addressGeneration;
    const needsCheck = addressCheck !== 'ready';
    addressCheck = 'pending';
    state = {
      ...state,
      addresses: { ...state.addresses, saving: use, confirm: null, error: null },
    };
    updateAddressViews();
    try {
      const response = await trackWrite(opts.runSetAddressUse({ use, hostname }));
      if (disposed) return;
      addressCheck = 'ready';
      state = { ...state, addresses: { ...state.addresses, response, saving: null } };
    } catch (err) {
      if (disposed) return;
      addressCheck = needsCheck ? 'failed' : 'ready';
      state = {
        ...state,
        addresses: { ...state.addresses, saving: null, error: errMessage(err) },
      };
    }
    if (refreshAfterSave) {
      // Refresh the available choices without erasing a refused pick.
      refreshAfterSave = false;
      void loadAddresses(state.addresses.error);
    } else {
      updateAddressViews();
    }
  };

  const setAddressUse = async (
    use: HostnameAddressUse,
    hostname: string | null,
  ): Promise<void> => {
    const response = state.addresses.response;
    if (disposed || !opts.runSetAddressUse || !response || state.addresses.saving || state.addresses.confirm) return;
    const entry = response.uses.find(candidate => candidate.use === use);
    if (!entry || entry.source === 'configured') return;
    const current = entry.base_url;
    if (
      use === 'webhooks'
      && response.registered_webhooks > 0
      && addressAfterPick(response, use, hostname) !== current
    ) {
      // Registered webhooks were set up with the current address; moving it
      // stops every one of them until it is updated at its vendor. Ask first.
      state = {
        ...state,
        addresses: { ...state.addresses, confirm: { use, hostname }, error: null },
      };
      renderStatus(addressesHost, renderAddresses);
      return;
    }
    await saveAddressUse(use, hostname);
  };

  const doRefresh = (): Promise<void> => {
    const gen = ++loadGeneration;
    state = { ...state, loading: true, error: null };
    render();
    const listLoad = (async () => {
      try {
        const result = await opts.runList();
        if (disposed || gen !== loadGeneration) return;
        state = {
          ...state,
          loading: false,
          error: null,
          hostnames: [...result.hostnames],
        };
      } catch (err) {
        if (disposed || gen !== loadGeneration) return;
        state = {
          ...state,
          loading: false,
          error: errMessage(err),
        };
      }
      render();
    })();
    // LAN-URL kickstart (slice 2) — a SEPARATE fetch so a slow/failing
    // `network.local_urls` never delays the registry rows. On failure the
    // slice stays empty (the section simply doesn't render), mirroring the
    // null-safe list path. Both loads mutate disjoint state slices, so the
    // last writer's `{ ...state }` preserves the other's result.
    const localUrlsLoad = (async () => {
      if (opts.runLocalUrls === undefined) return;
      try {
        const result = await opts.runLocalUrls();
        if (disposed || gen !== loadGeneration) return;
        state = { ...state, localUrls: [...result.urls] };
      } catch {
        if (disposed || gen !== loadGeneration) return;
        state = { ...state, localUrls: [] };
      }
      renderStatus(localUrlsHost, renderLocalUrls);
    })();
    // R27 delta-B — Pro DDNS control state, fetched separately (same non-
    // blocking discipline as the LAN URLs). Both the status (enabled) + the
    // composed gate context (published / hostname / self-connected) are read;
    // on any failure the section silently does not render.
    const ddnsLoad = (async () => {
      if (opts.runDdnsStatus === undefined || opts.runDdnsControlContext === undefined) {
        return;
      }
      try {
        const [status, context] = await Promise.all([
          opts.runDdnsStatus(),
          opts.runDdnsControlContext(),
        ]);
        if (disposed || gen !== loadGeneration) return;
        state = {
          ...state,
          ddns: {
            ...state.ddns,
            available: context.published,
            enabled: status.enabled,
            blockToggle: context.blockToggle,
            hostname: context.ddnsHostname,
            error: null,
          },
        };
      } catch {
        if (disposed || gen !== loadGeneration) return;
        state = { ...state, ddns: { ...state.ddns, available: false } };
      }
      renderStatus(ddnsHost, renderProDdns);
    })();
    const addressesLoad = loadAddresses();
    pendingLoad = Promise.all([listLoad, localUrlsLoad, ddnsLoad, addressesLoad, paths?.refresh()])
      .then(() => undefined);
    return pendingLoad;
  };

  type ValidationIssue = {
    message: string;
    field: 'hostname' | 'verification_token_hash' | 'method' | 'listener_ports' | 'port' | null;
  };
  type ValidatedEditor = HostnamesPanelState['add' | 'update' | 'program'];
  const validationOwner = (attr: string): ValidatedEditor | null =>
    attr === HOSTNAMES_ADD_FIELD_ATTR ? state.add
      : attr === HOSTNAMES_UPDATE_FIELD_ATTR ? state.update
        : attr === HOSTNAMES_PROGRAM_FIELD_ATTR ? state.program : null;
  const validationControl = (attr: string, issue: ValidationIssue): HTMLInputElement | HTMLSelectElement | undefined => {
    if (issue.field === null) return undefined;
    const field = issue.field === 'listener_ports' ? portFieldName(HOSTNAME_LISTENER_PORTS[0]!) : issue.field;
    return editorControls.get(`${attr}:${field}`);
  };
  const applyValidationAssociation = (): void => {
    if (localValidation === null) return;
    const { attr, owner, issue } = localValidation;
    if (validationOwner(attr) !== owner || owner.error !== issue.message) {
      localValidation = null;
      return;
    }
    const feedback = editorFeedback.get(attr);
    const control = validationControl(attr, issue);
    if (feedback?.node == null || control === undefined) return;
    feedback.node.setAttribute('id', validationMessageId);
    control.setAttribute('aria-invalid', 'true');
    const descriptions = (control.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    control.setAttribute('aria-describedby', [...new Set([...descriptions, validationMessageId])].join(' '));
    feedback.invalidControl = control;
  };
  const renderValidation = (attr: string, issue: ValidationIssue, focusInvalid: boolean): void => {
    const owner = validationOwner(attr);
    localValidation = owner === null || issue.field === null ? null : { attr, owner, issue };
    render();
    if (!focusInvalid || disposed || formSaving(attr)) return;
    validationControl(attr, issue)?.focus();
  };

  const validateAdd = (): ValidationIssue | null => {
    const values = state.add.values;
    if (values.hostname.trim() === '') return { message: 'You need to give a name.', field: 'hostname' };
    if (
      values.cert_source !== 'recued_acme'
      && values.verification_method !== 'cert_proof'
      && values.verification_token_hash.trim() === ''
    ) {
      return { message: 'Proof code is required for HTTP token and DNS TXT proofs.', field: 'verification_token_hash' };
    }
    // ⛔ The server does NOT reject an empty array — `normalizePorts` swaps in
    // `[443]`. So "no ports checked" would save as 443 and the form would have
    // lied about what it did. Block it here, where we can still say so.
    if (values.listener_ports.length === 0) {
      return { message: 'Pick at least one port.', field: 'listener_ports' };
    }
    return null;
  };

  const buildAddRequest = (): HostnameAddRequest => {
    const values = state.add.values;
    const req: HostnameAddRequest = {
      hostname: values.hostname.trim(),
      cert_source: values.cert_source,
      listener_ports: [...values.listener_ports],
      enabled: values.enabled,
    };
    if (values.cert_source !== 'recued_acme') {
      req.verification_method = values.verification_method;
      if (values.verification_method !== 'cert_proof') {
        req.verification_token_hash = values.verification_token_hash.trim();
      }
    }
    return req;
  };

  const submitAdd = async (focusInvalid = false): Promise<void> => {
    if (disposed || editorBusy()) return;
    const validation = validateAdd();
    if (validation !== null) {
      state = { ...state, add: { ...state.add, error: validation.message } };
      renderValidation(HOSTNAMES_ADD_FIELD_ATTR, validation, focusInvalid);
      return;
    }

    const values = state.add.values;
    state = {
      ...state,
      add: { ...state.add, saving: true, error: null },
    };
    render();
    try {
      const result = await trackWrite(opts.runAdd(buildAddRequest()));
      if (disposed) return;
      const nextVerify =
        result.hostname.cert_source === 'recued_acme'
          ? { ...DEFAULT_VERIFY_VALUES }
          : {
              ...DEFAULT_VERIFY_VALUES,
              hostname: result.hostname.hostname,
              method: result.hostname.verification_method
                ?? defaultMethodFor(result.hostname.cert_source),
              observed_token_hash: values.verification_token_hash,
            };
      verifyBaseline = verificationDraftFor(nextVerify);
      state = {
        ...state,
        hostnames: upsertProjection(state.hostnames, result.hostname),
        add: {
          open: false,
          saving: false,
          error: null,
          values: { ...DEFAULT_ADD_VALUES },
        },
        verify: nextVerify,
      };
    } catch (err) {
      if (disposed) return;
      state = {
        ...state,
        add: { ...state.add, saving: false, error: errMessage(err) },
      };
    }
    render();
    // A new name can change what "automatic" hands out.
    void loadAddresses();
  };

  const selectedUpdateRow = (): HostnameProjection | null => {
    const hostname = state.update.hostname;
    if (hostname === null) return null;
    return state.hostnames.find((h) => h.hostname === hostname) ?? null;
  };

  const proofConfigWillChange = (row: HostnameProjection): boolean => {
    const values = state.update.values;
    if (values.cert_source === 'recued_acme') return false;
    if (values.cert_source !== row.cert_source) return true;
    const currentMethod = row.verification_method ?? defaultMethodFor(row.cert_source);
    if (values.verification_method !== currentMethod) return true;
    return values.verification_token_hash.trim() !== '';
  };

  /** Ports are order-normalized on both sides (the form rebuilds from the
   *  contract list; the registry stores what it was handed), so an
   *  element-wise compare is enough — no sort needed. */
  const portsChanged = (row: HostnameProjection): boolean => {
    const next = state.update.values.listener_ports;
    if (next.length !== row.listener_ports.length) return true;
    return next.some((port, i) => port !== row.listener_ports[i]);
  };

  const validateUpdate = (): ValidationIssue | null => {
    const row = selectedUpdateRow();
    if (row === null) return { message: 'Pick a name to change.', field: null };
    const values = state.update.values;
    const methods = compatibleMethodsFor(values.cert_source);
    if (methods.length > 0 && !methods.includes(values.verification_method)) {
      return { message: 'You cannot prove it that way for this kind of certificate.', field: 'method' };
    }
    if (
      proofConfigWillChange(row)
      && values.cert_source !== 'recued_acme'
      && values.verification_method !== 'cert_proof'
      && values.verification_token_hash.trim() === ''
    ) {
      return { message: 'Proof code is required when changing to HTTP token or DNS TXT proof.', field: 'verification_token_hash' };
    }
    if (values.listener_ports.length === 0) {
      return { message: 'Pick at least one port.', field: 'listener_ports' };
    }
    return null;
  };

  const buildUpdateRequest = (row: HostnameProjection): HostnameUpdateRequest | null => {
    const values = state.update.values;
    const req: HostnameUpdateRequest = { hostname: row.hostname };
    if (values.enabled !== row.enabled) req.enabled = values.enabled;
    if (values.cert_source !== row.cert_source) req.cert_source = values.cert_source;
    // Sent only when CHANGED — this request is a diff, and an unconditional
    // `listener_ports` would make every no-op Save look like a real edit to
    // `Object.keys(req).length > 1` below.
    if (portsChanged(row)) req.listener_ports = [...values.listener_ports];

    if (proofConfigWillChange(row) && values.cert_source !== 'recued_acme') {
      req.verification_method = values.verification_method;
      if (values.verification_method !== 'cert_proof') {
        req.verification_token_hash = values.verification_token_hash.trim();
      }
    }

    return Object.keys(req).length > 1 ? req : null;
  };

  const submitUpdate = async (focusInvalid = false): Promise<void> => {
    if (disposed || editorBusy()) return;
    const row = selectedUpdateRow();
    const validation = validateUpdate();
    if (row === null || validation !== null) {
      state = {
        ...state,
        update: { ...state.update, error: validation?.message ?? 'Pick a name to change.' },
      };
      renderValidation(HOSTNAMES_UPDATE_FIELD_ATTR, validation ?? { message: 'Pick a name to change.', field: null }, focusInvalid);
      return;
    }
    const request = buildUpdateRequest(row);
    if (request === null) {
      state = {
        ...state,
        update: { ...state.update, error: 'No changes to save.' },
      };
      render();
      return;
    }

    state = {
      ...state,
      update: { ...state.update, saving: true, error: null },
    };
    render();
    try {
      const result = await trackWrite(opts.runUpdate(request));
      if (disposed) return;
      updateBaseline = null;
      state = {
        ...state,
        hostnames: upsertProjection(state.hostnames, result.hostname),
        update: {
          hostname: null,
          saving: false,
          error: null,
          values: { ...DEFAULT_UPDATE_VALUES },
        },
        detail: state.detail.hostname === result.hostname.hostname
          ? {
              hostname: result.hostname.hostname,
              loading: false,
              error: null,
              projection: result.hostname,
            }
          : state.detail,
      };
    } catch (err) {
      if (disposed) return;
      state = {
        ...state,
        update: { ...state.update, saving: false, error: errMessage(err) },
      };
    }
    render();
    // A switched-off or re-ported name changes what can be handed out.
    void loadAddresses();
  };

  const loadDetail = async (hostname: string): Promise<void> => {
    if (!state.hostnames.some(row => row.hostname === hostname) || !canSwitchEditor()) return;
    const gen = ++detailGeneration;
    verifyBaseline = null;
    state = {
      ...state,
      add: { ...state.add, open: false },
      update: {
        hostname: null,
        saving: false,
        error: null,
        values: { ...DEFAULT_UPDATE_VALUES },
      },
      remove: { ...DEFAULT_REMOVE_VALUES },
      verify: { ...DEFAULT_VERIFY_VALUES },
      program: { ...DEFAULT_PROGRAM },
      detail: {
        hostname,
        loading: true,
        error: null,
        projection: null,
      },
    };
    render();
    try {
      const result = await opts.runGet({ hostname });
      if (disposed || gen !== detailGeneration) return;
      state = {
        ...state,
        hostnames: result.hostname === null
          ? removeProjection(state.hostnames, hostname)
          : upsertProjection(state.hostnames, result.hostname),
        detail: {
          hostname,
          loading: false,
          error: null,
          projection: result.hostname,
        },
      };
    } catch (err) {
      if (disposed || gen !== detailGeneration) return;
      state = {
        ...state,
        detail: {
          hostname,
          loading: false,
          error: errMessage(err),
          projection: null,
        },
      };
    }
    render();
  };

  const confirmRemove = async (): Promise<void> => {
    if (disposed || state.remove.saving || state.remove.hostname === null) return;
    const hostname = state.remove.hostname;
    state = {
      ...state,
      remove: { ...state.remove, saving: true, error: null },
    };
    render();
    try {
      await trackWrite(opts.runRemove({ hostname }));
      if (disposed) return;
      if (state.verify.hostname === hostname) verifyBaseline = null;
      state = {
        ...state,
        hostnames: removeProjection(state.hostnames, hostname),
        detail: state.detail.hostname === hostname ? { ...DEFAULT_DETAIL_VALUES } : state.detail,
        update: state.update.hostname === hostname
          ? {
              hostname: null,
              saving: false,
              error: null,
              values: { ...DEFAULT_UPDATE_VALUES },
            }
          : state.update,
        remove: { ...DEFAULT_REMOVE_VALUES },
        verify: state.verify.hostname === hostname ? { ...DEFAULT_VERIFY_VALUES } : state.verify,
      };
    } catch (err) {
      if (disposed) return;
      state = {
        ...state,
        remove: { ...state.remove, saving: false, error: errMessage(err) },
      };
    }
    render();
    // A removed name may have been kept for a use, which now says so.
    void loadAddresses();
  };

  const submitProgram = async (focusInvalid = false): Promise<void> => {
    const { hostname, values } = state.program;
    if (disposed || editorBusy() || hostname === null || opts.program === undefined) return;
    const port = values.opens === 'recued' ? null : programPort(values.port);
    if (values.opens === 'program' && port === null) {
      const message = INVALID_PROGRAM_PORT;
      state = { ...state, program: { ...state.program, error: message } };
      renderValidation(HOSTNAMES_PROGRAM_FIELD_ATTR, { message, field: 'port' }, focusInvalid);
      return;
    }
    state = { ...state, program: { ...state.program, saving: true, saved: false, error: null } };
    render();
    try {
      const { hostname: row, public_port } = await trackWrite(opts.program.run({ hostname, port }));
      if (disposed) return;
      programBaseline = programValuesFor(row);
      state = {
        ...state,
        hostnames: upsertProjection(state.hostnames, row),
        // The name is changed either way. What is left to say keeps the form.
        program: port === null || public_port.failure === undefined
          ? { ...DEFAULT_PROGRAM }
          : {
              ...state.program,
              values: programBaseline,
              saving: false,
              saved: true,
              error: `Saved, but nobody can visit it yet: ${publicPortProblem(public_port)}`,
            },
      };
    } catch (err) {
      if (disposed) return;
      state = { ...state, program: { ...state.program, saving: false, error: programSaveError(err) } };
    }
    render();
    // The name can no longer be handed out, or can be again.
    void loadAddresses();
  };

  const selectedVerifyRow = (): HostnameProjection | null => {
    const hostname = state.verify.hostname;
    if (hostname === null) return null;
    return state.hostnames.find((h) => h.hostname === hostname) ?? null;
  };

  const validateVerify = (): string | null => {
    if (state.verify.hostname === null) return 'Pick a name to check.';
    if (
      state.verify.method !== 'cert_proof'
      && state.verify.observed_token_hash.trim() === ''
      && opts.runExternalProbe === undefined
    ) {
      return 'The proof code Recued saw is required.';
    }
    return null;
  };

  const buildVerifyRequest = (): HostnameOwnershipProofInput => {
    const hostname = state.verify.hostname ?? '';
    if (state.verify.method === 'cert_proof') {
      return {
        hostname,
        method: 'cert_proof',
        cert_matches_hostname: state.verify.cert_matches_hostname,
      };
    }
    return {
      hostname,
      method: state.verify.method,
      observed_token_hash: state.verify.observed_token_hash.trim(),
    };
  };

  const submitVerify = async (): Promise<void> => {
    if (disposed || editorBusy()) return;
    const row = selectedVerifyRow();
    const validation = validateVerify();
    if (row === null || validation !== null) {
      state = {
        ...state,
        verify: {
          ...state.verify,
          error: validation ?? 'Pick a name to check.',
          result: null,
        },
      };
      render();
      return;
    }

    state = {
      ...state,
      verify: { ...state.verify, saving: true, error: null, result: null },
    };
    render();
    try {
      let request = buildVerifyRequest();
      if (
        opts.runExternalProbe !== undefined
        && (
          state.verify.method === 'cert_proof'
          || state.verify.observed_token_hash.trim() === ''
        )
      ) {
        const response = await opts.runExternalProbe({
          hostname: row.hostname,
          ...(state.verify.method === 'http_token' || state.verify.method === 'dns_txt'
            ? { ownership_probe_method: state.verify.method }
            : {}),
        });
        if (disposed) return;
        const autoRequest = buildAutoVerifyRequest(row, state.verify.method, response);
        if (autoRequest === null) {
          throw new Error(
            state.verify.method === 'cert_proof'
              ? 'The outside check found no certificate for this name.'
              : 'The outside check found no proof code for this name.',
          );
        }
        request = autoRequest;
        state = {
          ...state,
          verify: {
            ...state.verify,
            observed_token_hash:
              autoRequest.method === 'cert_proof'
                ? state.verify.observed_token_hash
                : autoRequest.observed_token_hash,
            cert_matches_hostname:
              autoRequest.method === 'cert_proof'
                ? autoRequest.cert_matches_hostname
                : state.verify.cert_matches_hostname,
            error: null,
            result: null,
          },
        };
        render();
      }
      const result = await trackWrite(opts.runVerifyOwnership(request));
      if (disposed) return;
      if (result.ok && result.status === 'verified') verifyBaseline = verificationDraftFor(state.verify);
      const nextRows = result.ok
        ? upsertProjection(state.hostnames, result.projection)
        : state.hostnames;
      state = {
        ...state,
        hostnames: nextRows,
        verify: {
          ...state.verify,
          saving: false,
          error: result.ok ? null : proofFailureCopy(result),
          result,
        },
      };
    } catch (err) {
      if (disposed) return;
      state = {
        ...state,
        verify: {
          ...state.verify,
          saving: false,
          error: errMessage(err),
          result: null,
        },
      };
    }
    render();
    // A newly verified name can be picked.
    void loadAddresses();
  };

  const exposure = opts.exposure;
  const paths = opts.paths && mountHostnamePaths({
    doc, callers: opts.paths, confirmDiscard, id: validationMessageId,
    ...(exposure ? { exposureLink: () => makeLink(exposure) } : {}),
  });
  wrapper.appendChild(headerHost);
  wrapper.appendChild(addressesHost);
  if (paths) wrapper.appendChild(paths.host);
  wrapper.appendChild(registryHost);
  wrapper.appendChild(ddnsHost);
  wrapper.appendChild(localUrlsHost);

  const handle: HostnamesPanelMount = {
    getState: () => state,
    hasUnsavedChanges: () => hasNameDraft() || paths?.hasDraft() === true,
    // Verification includes the probe that precedes its write. Inventory and
    // detail reads are independent and do not block leaving.
    hasInFlightWork: () => !disposed && (pendingWrites > 0 || state.verify.saving || paths?.busy() === true),
    refreshPaths: () => paths?.refresh() ?? Promise.resolve(),
    refresh: doRefresh,
    whenLoaded: () => pendingLoad,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      paths?.dispose();
      statusControls.clear();
      statusFallback = null;
      updateBaseline = null;
      verifyBaseline = null;
      programBaseline = null;
      localValidation = null;
      for (const feedback of editorFeedback.values()) clearValidationAssociation(feedback);
      editorControls.clear();
      editorFeedback.clear();
      keptWarnings.length = 0;
      usageLabels.clear();
      wrapper.remove();
    },
    openAdd: () => {
      if (state.add.open || !canSwitchEditor()) return;
      detailGeneration += 1;
      updateBaseline = null;
      verifyBaseline = null;
      state = {
        ...state,
        add: {
          open: true,
          saving: false,
          error: null,
          values: { ...DEFAULT_ADD_VALUES },
        },
        update: {
          hostname: null,
          saving: false,
          error: null,
          values: { ...DEFAULT_UPDATE_VALUES },
        },
        detail: { ...DEFAULT_DETAIL_VALUES },
        remove: { ...DEFAULT_REMOVE_VALUES },
        verify: { ...DEFAULT_VERIFY_VALUES },
        program: { ...DEFAULT_PROGRAM },
      };
      render();
    },
    cancelAdd: () => {
      if (disposed || state.add.saving) return;
      state = {
        ...state,
        add: {
          open: false,
          saving: false,
          error: null,
          values: { ...DEFAULT_ADD_VALUES },
        },
      };
      render();
    },
    setAddField: (field, value) => {
      if (disposed || state.add.saving) return;
      const nextValues = { ...state.add.values };
      if (field === 'enabled') {
        nextValues.enabled = Boolean(value);
      } else if (field === 'cert_source') {
        const cert_source = value as HostnameCertSource;
        nextValues.cert_source = cert_source;
        nextValues.verification_method = defaultMethodFor(cert_source);
        if (cert_source === 'recued_acme') nextValues.verification_token_hash = '';
      } else if (field === 'verification_method') {
        nextValues.verification_method = value as HostnameVerificationMethod;
      } else if (field === 'listener_ports') {
        nextValues.listener_ports = normalizePortSelection(value);
      } else {
        nextValues[field] = String(value);
      }
      state = {
        ...state,
        add: { ...state.add, error: null, values: nextValues },
      };
      render();
    },
    submitAdd: () => submitAdd(),
    openDetail: loadDetail,
    closeDetail: () => {
      if (disposed) return;
      detailGeneration += 1;
      state = { ...state, detail: { ...DEFAULT_DETAIL_VALUES } };
      render();
    },
    openUpdate: (hostname) => {
      if (disposed || editorBusy() || state.update.hostname === hostname) return;
      const row = state.hostnames.find((h) => h.hostname === hostname);
      if (!row || !canSwitchEditor()) return;
      detailGeneration += 1;
      const values = updateValuesFor(row);
      updateBaseline = values;
      verifyBaseline = null;
      state = {
        ...state,
        add: { ...state.add, open: false },
        update: {
          hostname: row.hostname,
          saving: false,
          error: null,
          values,
        },
        detail: { ...DEFAULT_DETAIL_VALUES },
        remove: { ...DEFAULT_REMOVE_VALUES },
        verify: { ...DEFAULT_VERIFY_VALUES },
        program: { ...DEFAULT_PROGRAM },
      };
      render();
    },
    cancelUpdate: () => {
      if (disposed || state.update.saving) return;
      updateBaseline = null;
      state = {
        ...state,
        update: {
          hostname: null,
          saving: false,
          error: null,
          values: { ...DEFAULT_UPDATE_VALUES },
        },
      };
      render();
    },
    setUpdateField: (field, value) => {
      if (disposed || state.update.saving || state.update.hostname === null) return;
      const nextValues = { ...state.update.values };
      if (field === 'enabled') {
        nextValues.enabled = Boolean(value);
      } else if (field === 'cert_source') {
        const cert_source = value as HostnameCertSource;
        nextValues.cert_source = cert_source;
        nextValues.verification_method = defaultMethodFor(cert_source);
        if (cert_source === 'recued_acme') nextValues.verification_token_hash = '';
      } else if (field === 'verification_method') {
        const method = value as HostnameVerificationMethod;
        const methods = compatibleMethodsFor(nextValues.cert_source);
        nextValues.verification_method = methods.includes(method)
          ? method
          : methods[0] ?? 'dns_txt';
      } else if (field === 'listener_ports') {
        nextValues.listener_ports = normalizePortSelection(value);
      } else {
        nextValues.verification_token_hash = String(value);
      }
      state = {
        ...state,
        update: { ...state.update, error: null, values: nextValues },
      };
      render();
    },
    submitUpdate: () => submitUpdate(),
    openRemove: (hostname) => {
      if (disposed || editorBusy()) return;
      const row = state.hostnames.find((h) => h.hostname === hostname);
      if (!row || !canSwitchEditor()) return;
      detailGeneration += 1;
      verifyBaseline = null;
      state = {
        ...state,
        add: { ...state.add, open: false },
        update: {
          hostname: null,
          saving: false,
          error: null,
          values: { ...DEFAULT_UPDATE_VALUES },
        },
        detail: { ...DEFAULT_DETAIL_VALUES },
        remove: { hostname: row.hostname, saving: false, error: null },
        verify: { ...DEFAULT_VERIFY_VALUES },
        program: { ...DEFAULT_PROGRAM },
      };
      render();
    },
    cancelRemove: () => {
      if (disposed || state.remove.saving) return;
      state = { ...state, remove: { ...DEFAULT_REMOVE_VALUES } };
      render();
    },
    confirmRemove,
    openVerify: (hostname) => {
      if (disposed || editorBusy() || state.verify.hostname === hostname) return;
      const row = state.hostnames.find((h) => h.hostname === hostname);
      if (!row || !canSwitchEditor()) return;
      detailGeneration += 1;
      const method =
        row.verification_method
        ?? defaultMethodFor(row.cert_source);
      const values = { ...DEFAULT_VERIFY_VALUES, hostname: row.hostname, method };
      verifyBaseline = verificationDraftFor(values);
      state = {
        ...state,
        add: { ...state.add, open: false },
        update: {
          hostname: null,
          saving: false,
          error: null,
          values: { ...DEFAULT_UPDATE_VALUES },
        },
        detail: { ...DEFAULT_DETAIL_VALUES },
        remove: { ...DEFAULT_REMOVE_VALUES },
        verify: values,
        program: { ...DEFAULT_PROGRAM },
      };
      render();
    },
    cancelVerify: () => {
      if (disposed || state.verify.saving) return;
      verifyBaseline = null;
      state = { ...state, verify: { ...DEFAULT_VERIFY_VALUES } };
      render();
    },
    setVerifyField: (field, value) => {
      if (disposed || state.verify.saving) return;
      const row = selectedVerifyRow();
      if (row === null) return;
      const nextVerify: VerifyValues = {
        ...state.verify,
        error: null,
        result: null,
      };
      if (field === 'cert_matches_hostname') {
        nextVerify.cert_matches_hostname = Boolean(value);
      } else if (field === 'method') {
        const method = value as HostnameVerificationMethod;
        const methods = compatibleMethodsFor(row.cert_source);
        nextVerify.method = methods.includes(method) ? method : methods[0] ?? 'dns_txt';
      } else {
        nextVerify.observed_token_hash = String(value);
      }
      state = { ...state, verify: nextVerify };
      render();
    },
    submitVerify,
    openProgram: (hostname) => {
      const { program } = opts;
      if (disposed || editorBusy() || program === undefined || state.program.hostname === hostname) return;
      const row = state.hostnames.find((h) => h.hostname === hostname);
      if (!row || !canSwitchEditor()) return;
      detailGeneration += 1;
      updateBaseline = null;
      verifyBaseline = null;
      const values = programValuesFor(row);
      programBaseline = values;
      const opened: HostnamesPanelState['program'] = {
        ...DEFAULT_PROGRAM,
        hostname,
        values,
        // By a name that opens another program nobody reaches Recued.
        cutsOff: row.program_port === undefined ? null : false,
      };
      state = {
        ...state,
        add: { ...state.add, open: false },
        update: {
          hostname: null,
          saving: false,
          error: null,
          values: { ...DEFAULT_UPDATE_VALUES },
        },
        detail: { ...DEFAULT_DETAIL_VALUES },
        remove: { ...DEFAULT_REMOVE_VALUES },
        verify: { ...DEFAULT_VERIFY_VALUES },
        program: opened,
      };
      render();
      if (opened.cutsOff === false) return;
      // What cannot be found out counts as yes.
      void program.mayCutOff(hostname).catch(() => true).then((cutsOff) => {
        if (disposed || state.program !== opened) return;
        state = { ...state, program: { ...opened, cutsOff } };
        render();
      });
    },
    cancelProgram: () => {
      if (disposed || state.program.saving) return;
      programBaseline = null;
      state = { ...state, program: { ...DEFAULT_PROGRAM } };
      render();
    },
    setProgramField: (field, value) => {
      if (disposed || state.program.saving || state.program.hostname === null) return;
      if (value === 'program' && field === 'opens' && state.program.cutsOff !== false) return;
      state = {
        ...state,
        program: {
          ...state.program,
          saved: false,
          error: null,
          values: { ...state.program.values, [field]: value },
        },
      };
      render();
    },
    submitProgram: () => submitProgram(),
    setAddressUse,
    confirmAddressUse: async () => {
      const pending = state.addresses.confirm;
      if (disposed || pending === null) return;
      await saveAddressUse(pending.use, pending.hostname);
    },
    cancelAddressUse: () => {
      if (disposed || state.addresses.confirm === null) return;
      state = { ...state, addresses: { ...state.addresses, confirm: null } };
      renderStatus(addressesHost, renderAddresses);
    },
  };

  render();
  void doRefresh();
  return handle;
};
