/** D-194 — Pack-Driven Connection Enrollment: the `connection_requirements`
 *  manifest descriptor + its legacy compile-time fallback.
 *
 *  A first-party pack that "claims" a capability (a file kind / app-pack ops)
 *  declares, per connection it needs, a small NON-SECRET descriptor: the API
 *  endpoint it talks to (`api_base` — the row-match key, §3), the file-wire
 *  `vendor` tag, the OAuth issuer for the consent dance (`authority`), an
 *  optional identity endpoint for the post-OAuth read-back (§7), and the
 *  credential METHOD (`auth` — §5). The install screen reads it to offer an
 *  inline "Connect account" that fast-tracks the existing BYO enrollment.
 *
 *  The install planner now reads the pack-carried descriptor directly. This
 *  file also retains `CONNECTION_REQUIREMENT_SEED` as a compatibility fallback
 *  for consumers loading an older manifest with the field absent; every shipped
 *  first-party pack, including OneDrive, carries the field today. Descriptor
 *  TRUST comes from the compiled-in vendor leaf it binds to by slug (Tier-3,
 *  §2), not from a review of the descriptor.
 *
 *  Spec: D-194 §4 (the manifest block) / §5 (the auth union) /
 *  §11 (the original seed). The manifest field + its first-party validator gate
 *  live on `BulkPackManifest` (`bulk-pack.ts`).
 */

import {
  AUTHORIZE_PARAM_RESERVED_KEYS,
  GENERIC_OAUTH_VENDOR,
  MICROSOFT_GRAPH_API_BASE,
  getVendorProvider,
} from './connection-vendor-providers.js';
import {
  CONNECTION_SIGNING_SCHEMES,
  isConnectionSigningScheme,
  type ConnectionSigningScheme,
} from './connection-signing.js';
import {
  CONNECTION_AUTH_TYPES,
  isValidOAuthEndpointUrl,
  MAX_HEADER_AUTH_ENTRIES,
  validateHeaderAuthEntries,
  validateBodyFieldAuthEntries,
  type ConnectionAuthType,
  type ConnectionView,
  type HeaderAuthIssue,
} from './connection.js';
import { MICROSOFT_AUTHORIZE_URL, MICROSOFT_TOKEN_URL } from './foundational-oauth.js';
import { addressMoves, currentConnectionAddress } from './connection-addresses.js';
import { accountHandsOutKeys } from './connection-account-keys.js';

// ────────────────────────────────────────────────────────────────
// Auth descriptor — the credential METHOD, no secrets
// ────────────────────────────────────────────────────────────────

/** The credential-method descriptor a `ConnectionRequirement` carries. Mirrors
 *  the DISCRIMINANT of `ConnectionAuth` (`connection.ts:53`) but holds only the
 *  NON-SECRET enrollment metadata — the secret (bearer token, API key, OAuth
 *  client secret / refresh token) is obtained per-connection at enroll time and
 *  is never declared in a pack manifest.
 *
 *  Authorization-code scopes are deliberately absent: they live on the ops
 *  (`OperationRow.required_scopes`, `op-model.ts`) and are unioned per
 *  connection slot by `connection-scope-coverage.ts`, not re-declared here (§4).
 *
 *  D-194 §5. `access_key` (S3) is NOT a variant — S3 rides `basic`
 *  (username = access-key-id, password = secret; region/bucket are `config.*`). */
export type ConnectionAuthDescriptor =
  /** No credential (a public endpoint). */
  | { type: 'none' }
  /** Paste a long-lived bearer token. */
  | { type: 'bearer' }
  /** Username + password (S3: access-key-id + secret). */
  | { type: 'basic' }
  /** Paste N API-key headers. Names are declared; the values are pasted at
   *  enroll. One entry covers the common single-header case; two+ covers
   *  split-credential vendors (Plaid). Always non-empty. */
  | { type: 'header'; header_names: ReadonlyArray<string> }
  /** Paste a single query-param key. */
  | { type: 'query'; param_name: string }
  /** BYO OAuth (D-062). Carries the consent-dance URLs + the two per-vendor
   *  quirks the generic engine needs; `client_id` / `client_secret` are still
   *  typed at enroll (or reused from an existing connection). */
  | {
      type: 'oauth2_refresh';
      authorize_url: string;
      token_endpoint: string;
      /** Extra static query params merged into the authorize URL (Google's
       *  `access_type=offline` + `prompt=consent`, Dropbox's
       *  `token_access_type=offline`). Reserved standard keys can't be
       *  overridden. */
      authorize_params?: Readonly<Record<string, string>>;
      /** PKCE (RFC 7636, S256) support on the authorization-code flow. */
      supports_pkce?: boolean;
    }
  /** Machine-to-machine OAuth. The client id + secret are entered at enroll;
   *  only the trusted token endpoint and grant metadata live in the pack. */
  | {
      type: 'oauth2_client_credentials';
      token_endpoint: string;
      token_auth_style?: 'body' | 'basic';
      scope?: string;
    }
  /** D-218 — AT Protocol session exchange. The owner enters a handle and an app
   *  password at enroll.
   *
   *  ⛔ **Carries NO endpoint, and that is the security property (§ 7.5b).**
   *  Every other exchanging descriptor names a `token_endpoint`; this one
   *  deliberately does not, because the session endpoints are DERIVED from the
   *  connection's own `api_base`. A pack-declared, credential-only destination
   *  would let a manifest name where an account password gets POSTed — the
   *  highest-value exfiltration primitive in the system, and one no reviewer
   *  would think to look for on an auth descriptor. Deriving it means the
   *  password can only ever reach the host the connection already talks to. */
  | { type: 'atproto_session' }
  /** Per-request signing. The pack declares WHICH scheme it needs; the owner
   *  pastes the key pair at enroll.
   *
   *  ⛔ The scheme name is the whole of what a pack may say about signing. It
   *  selects from a closed registry implemented in `connection-signing.ts` — a
   *  pack cannot describe a canonical string, because that would let its author
   *  choose which bytes Recued signs with the owner's secret. Same refusal, and
   *  the same reason, as the missing endpoint field on `atproto_session` above. */
  | { type: 'request_signature'; scheme: ConnectionSigningScheme }
  /** Credentials the vendor reads from the JSON request BODY. The pack declares
   *  WHICH field names it needs so the enroll form can render one labelled
   *  blank per credential; the owner supplies the values.
   *
   *  ⚠ Naming a body field grants a pack NOTHING it did not already have. It
   *  chooses the key the credential occupies in a request whose method, path
   *  and body it already authors, sent to the connection's own host. Contrast
   *  the endpoint field refused on `atproto_session` above, which would have
   *  let a manifest choose the DESTINATION — that is the line, and a field name
   *  is on the safe side of it.
   *
   *  ⛔ Declaring a name here does not put it on the wire. Each OPERATION opts
   *  in via `bind.auth_body_fields`, because a vendor that rejects unknown body
   *  keys (Plaid answers `UNKNOWN_FIELDS`) would fail every call that does not
   *  take the credential. */
  | { type: 'body_field'; field_names: ReadonlyArray<string> };

/** Closed list of `ConnectionAuthDescriptor` discriminants.
 *
 *  ⚠ **A pack-side vocabulary, distinct from `ConnectionAuth`** — this is what a
 *  pack DECLARES it needs, not what the owner stores. The two happen to carry
 *  the same direct credential names, and D-218 found that "happen to" was doing real work: the
 *  list was a hand-kept copy, so widening `ConnectionAuth` left it silently
 *  short and a subset typechecks. It is now DERIVED, with the descriptor union
 *  checked against it below — the same both-directions guard `CONNECTION_AUTH_TYPES`
 *  carries. D-322 excludes managed_oauth: packs declare vendor OAuth while the
 *  owner chooses its broker transport during enrollment. D-418 excludes env: a
 *  pack's requirement is an address, and `env` is what a local program starts with. */
export const CONNECTION_AUTH_DESCRIPTOR_TYPES =
  // D-322 — a pack declares vendor OAuth, never a particular broker transport.
  CONNECTION_AUTH_TYPES.filter((type): type is Exclude<ConnectionAuthType, 'managed_oauth' | 'env'> =>
    type !== 'managed_oauth' && type !== 'env') satisfies readonly ConnectionAuthDescriptor['type'][];

/** Compile-time proof that no descriptor member is missing from the derived
 *  list — the reverse direction `satisfies` cannot express. */
type DescriptorTypesAreExhaustive =
  Exclude<ConnectionAuthDescriptor['type'], ConnectionAuthType> extends never ? true : never;
const _descriptorTypesAreExhaustive: DescriptorTypesAreExhaustive = true;
void _descriptorTypesAreExhaustive;
export type ConnectionAuthDescriptorType = (typeof CONNECTION_AUTH_DESCRIPTOR_TYPES)[number];

// ────────────────────────────────────────────────────────────────
// Connection requirement — one connection a pack needs
// ────────────────────────────────────────────────────────────────

/** One connection a first-party pack needs, declared in the manifest's
 *  `connection_requirements[]` (`bulk-pack.ts`). D-194 §4. */
export interface ConnectionRequirement {
  /** OAuth issuer host — used by the consent dance only. **Required for an
   *  `oauth2_refresh` descriptor** (`login.microsoftonline.com`); omitted for
   *  key/basic/query/none (no issuer). NOT the row-match key: matching is on
   *  `api_base` (§3). Optional at the type level because the requirement is keyed
   *  off the `auth` discriminant, enforced in `validateConnectionRequirementShape`. */
  authority?: string;
  /** The runtime API base (today: the ingredient's `http.base`). THE row-match
   *  key (§3): a connection stores the same value as `config.base_url`
   *  (plaintext in `config_json`), so "which existing connections could this
   *  pack adopt?" is `list api rows → filter by this endpoint's host`.
   *  Deliberately NOT the encrypted OAuth issuer and NOT `config.vendor`.
   *
   *  For a `per_org` vendor the host varies per account (Dataverse's
   *  `<tenant>.crm.dynamics.com`), so `api_base` can't be a match key — carry a
   *  placeholder-host base whose PATH is the real one (`https://
   *  org.crm.dynamics.com/api/data/v9.2`); matching then keys on `vendor`, not
   *  this host (see `per_org`). */
  api_base: string;
  /** D-192 — the vendor's API host is PER-ACCOUNT (Dataverse
   *  `<tenant>.crm.dynamics.com`, a Salesforce `my.salesforce.com` instance),
   *  so a fixed `api_base` host can't be the row-match key. When true,
   *  `findEndpointCandidates` matches an existing connection by its
   *  `config.vendor` tag (=== this `vendor`) instead of the endpoint host — the
   *  one case where §3's endpoint-over-vendor rule inverts, because the endpoint
   *  is not a stable identity and a per-org host is never shared cross-slug (so
   *  the cross-slug surfacing §3 protected doesn't apply). Absent/false ⇒
   *  endpoint-host match (the default, unchanged). */
  per_org?: boolean;
  /** File-wire tag stamped into `config.vendor` at enroll so
   *  `desiredFileSourcesFor` (`file-source-sync.ts`) lights up the file-source
   *  leaf by slug. NOT the reuse/match key (§3). Vendor-slug shape
   *  (`[a-z][a-z0-9_]*`). */
  vendor: string;
  /** "Who am I" endpoint (Graph `/me`, Google userinfo). The post-OAuth
   *  identity read-back (server-side, inside OAuth completion) reads it for the
   *  immutable-id auto-dedup key + email tag pre-fill (§7). Absent ⇒ identity
   *  unverifiable ⇒ NO auto-dedup, fail-safe to a separate connection. */
  identity_endpoint?: string;
  /** Credential method — §5. */
  auth: ConnectionAuthDescriptor;
  /** D-320 ruling 9 / 11 — this pack signs in through ANOTHER pack's connections:
   *  the holder's slug, which the manifest also lists in `dependencies`. The
   *  holder keeps the list of connections and the default; this pack's operations
   *  follow its list. The rest of the requirement stays whole, so the install
   *  dialog and the readiness checks read it as before. Validated against the
   *  manifest's `dependencies` by `validateBulkPackManifest`. */
  from_pack?: string;
}

/** Cap on `connection_requirements[]` length. A pack needing many DISTINCT
 *  connections is pathological — multiplicity (5 buckets = 5 dishes) is a
 *  D-179 dish config axis (§13), not a descriptor axis. Bounds the install
 *  dialog + guards against a hostile manifest. */
export const BULK_PACK_MAX_CONNECTION_REQUIREMENTS = 8;

// ────────────────────────────────────────────────────────────────
// Shape validation — ONE source of truth
// ────────────────────────────────────────────────────────────────

/** Vendor-slug shape — mirrors `VENDOR_REGEX` (`connection-vendor-providers.ts`)
 *  + the `config.vendor` field on a connection row. Kept local so this file is
 *  self-contained (easy to delete/relocate when the seed migrates at D-166). */
const VENDOR_SLUG_RE = /^[a-z][a-z0-9_]*$/;

/** True when `v` is a plain object whose every value is a string. */
const isStringRecord = (v: unknown): boolean =>
  v != null
  && typeof v === 'object'
  && !Array.isArray(v)
  && Object.values(v as Record<string, unknown>).every((x) => typeof x === 'string');

/** Frame a `validateHeaderAuthEntries` issue as a `header_names` message.
 *  `value_missing` is unreachable — we synthesize a placeholder value per name. */
const headerNamesIssueMessage = (issue: HeaderAuthIssue): string => {
  switch (issue.code) {
    case 'not_array':
      return 'auth.header_names must be a non-empty array of non-empty strings';
    case 'empty':
      return 'auth.header_names must be a non-empty array of non-empty strings';
    case 'too_many':
      return `auth.header_names may contain at most ${MAX_HEADER_AUTH_ENTRIES} entries`;
    case 'name_missing':
      return `auth.header_names[${issue.index}] must be a non-empty string`;
    case 'name_reserved':
      return `auth.header_names[${issue.index}] must not be a reserved object key (__proto__ / constructor / prototype)`;
    case 'value_missing':
      return `auth.header_names[${issue.index}] is invalid`;
  }
};

/** Frame a `validateBodyFieldAuthEntries` issue as a `field_names` message.
 *  `value_missing` is unreachable — we synthesize a placeholder value per name. */
const fieldNamesIssueMessage = (issue: HeaderAuthIssue): string => {
  switch (issue.code) {
    case 'not_array':
    case 'empty':
      return 'auth.field_names must be a non-empty array of non-empty strings';
    case 'too_many':
      return `auth.field_names may contain at most ${MAX_HEADER_AUTH_ENTRIES} entries`;
    case 'name_missing':
      return `auth.field_names[${issue.index}] must be a non-empty string`;
    case 'name_reserved':
      return `auth.field_names[${issue.index}] must not be a reserved object key (__proto__ / constructor / prototype)`;
    case 'value_missing':
      return `auth.field_names[${issue.index}] is invalid`;
  }
};

type ConnectionIssueReporter = (issue: { path: (string | number)[]; message: string }) => void;
/** Shape-validate the `auth` descriptor. Legacy messages and located issues share one check. */
const validateAuthDescriptor = (auth: unknown, report?: ConnectionIssueReporter): string[] => {
  const issues: string[] = [];
  const add = (path: (string | number)[], message: string) => { issues.push(message); report?.({ path: ['auth', ...path], message }); };
  if (auth == null || typeof auth !== 'object' || Array.isArray(auth)) {
    add([], 'auth must be an object'); return issues;
  }
  const a = auth as Record<string, unknown>;
  const type = a.type;
  if (typeof type !== 'string'
    || !(CONNECTION_AUTH_DESCRIPTOR_TYPES as readonly string[]).includes(type)) {
    add(['type'], `auth.type must be one of ${CONNECTION_AUTH_DESCRIPTOR_TYPES.join('|')}; got ${JSON.stringify(type)}`); return issues;
  }
  switch (type) {
    case 'oauth2_refresh':
      if (!isValidOAuthEndpointUrl(a.authorize_url)) {
        add(['authorize_url'], 'auth.authorize_url must be a complete HTTPS URL with no embedded username or password and no URL fragment');
      }
      if (!isValidOAuthEndpointUrl(a.token_endpoint)) {
        add(['token_endpoint'], 'auth.token_endpoint must be a complete HTTPS URL with no embedded username or password and no URL fragment');
      }
      if (a.authorize_params !== undefined) {
        if (!isStringRecord(a.authorize_params)) {
          add(['authorize_params'], 'auth.authorize_params must be a string→string object when present');
        } else {
          // Mirror assertConnectionVendorProviderShape: a descriptor may not
          // smuggle a reserved OAuth-start key (state / scope / redirect_uri /
          // client_id / …) through this hatch, and every value must be non-empty.
          for (const [k, v] of Object.entries(a.authorize_params as Record<string, string>)) {
            if (AUTHORIZE_PARAM_RESERVED_KEYS.has(k)) {
              add(['authorize_params', k], `auth.authorize_params may not override the reserved OAuth-start key '${k}'`);
            }
            if (v.length === 0) {
              add(['authorize_params', k], `auth.authorize_params['${k}'] must be a non-empty string`);
            }
          }
        }
      }
      if (a.supports_pkce !== undefined && typeof a.supports_pkce !== 'boolean') {
        add(['supports_pkce'], 'auth.supports_pkce must be a boolean when present');
      }
      break;
    case 'oauth2_client_credentials':
      if (!isValidOAuthEndpointUrl(a.token_endpoint)) {
        add(['token_endpoint'], 'auth.token_endpoint must be a complete HTTPS URL with no embedded username or password and no URL fragment');
      }
      if (a.token_auth_style !== undefined
        && a.token_auth_style !== 'body'
        && a.token_auth_style !== 'basic') {
        add(['token_auth_style'], "auth.token_auth_style must be 'body' or 'basic' when present");
      }
      if (a.scope !== undefined && (typeof a.scope !== 'string' || a.scope.trim().length === 0)) {
        add(['scope'], 'auth.scope must be a non-empty string when present');
      }
      break;
    case 'header':
      if (!Array.isArray(a.header_names)) {
        add(['header_names'], 'auth.header_names must be a non-empty array of non-empty strings');
      } else {
        // Delegate to the canonical ConnectionAuth header-name guard: it rejects
        // reserved object keys (__proto__ / constructor / prototype), enforces the
        // MAX_HEADER_AUTH_ENTRIES cap, and requires non-empty names — so a
        // first-party descriptor can never declare a header a real ConnectionAuth
        // would reject at enroll. The descriptor carries NAMES only (values are
        // pasted at enroll), so synthesize a placeholder value per name.
        const res = validateHeaderAuthEntries(
          a.header_names.map((n) => ({ header_name: n, value: 'x' })),
        );
        if (!res.ok) add('index' in res.issue ? ['header_names', res.issue.index] : ['header_names'], headerNamesIssueMessage(res.issue));
      }
      break;
    case 'query':
      if (typeof a.param_name !== 'string' || a.param_name.length === 0) {
        add(['param_name'], 'auth.param_name must be a non-empty string');
      }
      break;
    /** ⚠ Same delegation as `header`, and for the same reason: a descriptor
     *  must never be able to declare a field a real `ConnectionAuth` would
     *  reject at enroll (reserved object keys, empty names, over the cap).
     *  Names only — values are pasted at enroll — so a placeholder value is
     *  synthesized per name to reuse the canonical guard. */
    case 'body_field':
      if (!Array.isArray(a.field_names)) {
        add(['field_names'], 'auth.field_names must be a non-empty array of non-empty strings');
      } else {
        const res = validateBodyFieldAuthEntries(
          a.field_names.map((n) => ({ field_name: n, value: 'x' })),
        );
        if (!res.ok) add('index' in res.issue ? ['field_names', res.issue.index] : ['field_names'], fieldNamesIssueMessage(res.issue));
      }
      break;
    /** ⛔ ADDED LATE, and it was missing rather than deliberately absent. The
     *  scheme selects from a closed registry, so an unrecognized name is a pack
     *  that enrolls cleanly and fails every call — the exact failure the enroll
     *  handler refuses at the `ConnectionAuth` layer. It fell into `default`
     *  below, which is where a member lands when nobody decides about it; the
     *  discriminant-only members are there ON PURPOSE, and this was not one. */
    case 'request_signature':
      if (!isConnectionSigningScheme(a.scheme)) {
        add(['scheme'],
          `auth.scheme must be one of ${CONNECTION_SIGNING_SCHEMES.join('|')}; `
            + `got ${JSON.stringify(a.scheme)}`,
        );
      }
      break;
    // 'bearer' | 'basic' | 'none' | 'atproto_session' — the discriminant is the
    // whole descriptor, so there is nothing beyond it to validate.
    //
    // ⚠ D-218: `atproto_session` belongs here for a REASON, not by omission. It
    // carries no endpoint by design (§ 7.5b) — the session URLs derive from the
    // connection's `api_base` — so a case that checked "is the endpoint https"
    // would have nothing to check. The absence IS the security property; if a
    // future edit gives this descriptor a field, it stops belonging here.
    default:
      break;
  }
  return issues;
};

/** Shape-validate one `ConnectionRequirement`. Returns issue strings (empty ⇒
 *  valid), mirroring `assertConnectionVendorProviderShape`. PURE — the single
 *  source of truth for descriptor shape, consumed by BOTH the boot-time seed
 *  self-check (below) and the manifest validator (`parseBulkPackManifest` maps
 *  each returned string to a `pack_connection_requirement_invalid` issue). */
export const validateConnectionRequirementShape = (entry: unknown, report?: ConnectionIssueReporter): string[] => {
  const issues: string[] = [];
  const add = (path: (string | number)[], message: string) => { issues.push(message); report?.({ path, message }); };
  if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) {
    add([], 'connection requirement must be an object'); return issues;
  }
  const r = entry as Record<string, unknown>;
  // api_base — required https URL (the match key, or a placeholder-host base
  // for a per_org vendor whose real host varies per account).
  if (typeof r.api_base !== 'string' || !r.api_base.startsWith('https://')) {
    add(['api_base'], `api_base must be an https:// URL; got ${JSON.stringify(r.api_base)}`);
  }
  // per_org — optional boolean; flips matching from endpoint-host to vendor tag.
  if (r.per_org !== undefined && typeof r.per_org !== 'boolean') {
    add(['per_org'], 'per_org must be a boolean when present');
  }
  // vendor — required, vendor-slug shape.
  if (typeof r.vendor !== 'string' || !VENDOR_SLUG_RE.test(r.vendor)) {
    add(['vendor'], `vendor must match ${VENDOR_SLUG_RE.source}; got ${JSON.stringify(r.vendor)}`);
  }
  // authority — REQUIRED (non-empty) for an oauth2_refresh descriptor (the OAuth
  // issuer the consent dance narrows to, §3); optional for key/basic/query/none
  // (no issuer). Keyed off the auth discriminant.
  const authType = r.auth != null && typeof r.auth === 'object' && !Array.isArray(r.auth)
    ? (r.auth as Record<string, unknown>).type
    : undefined;
  if (authType === 'oauth2_refresh') {
    if (typeof r.authority !== 'string' || r.authority.length === 0) {
      add(['authority'], 'authority (OAuth issuer host) is required for an oauth2_refresh descriptor');
    }
  } else if (r.authority !== undefined && (typeof r.authority !== 'string' || r.authority.length === 0)) {
    add(['authority'], 'authority must be a non-empty string when present');
  }
  // identity_endpoint — optional; https:// URL when present.
  if (r.identity_endpoint !== undefined
    && (typeof r.identity_endpoint !== 'string' || !r.identity_endpoint.startsWith('https://'))) {
    add(['identity_endpoint'], 'identity_endpoint must be an https:// URL when present');
  }
  // auth — required discriminated union.
  issues.push(...validateAuthDescriptor(r.auth, report));
  // from_pack — optional; the holder pack's slug (D-320 ruling 11). That it names
  // one of the manifest's dependencies is the manifest validator's check.
  if (r.from_pack !== undefined
    && (typeof r.from_pack !== 'string' || !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(r.from_pack))) {
    add(['from_pack'], `from_pack must be a pack slug when present; got ${JSON.stringify(r.from_pack)}`);
  }
  return issues;
};

// ────────────────────────────────────────────────────────────────
// Endpoint match — candidate lookup (§3)
// ────────────────────────────────────────────────────────────────

/** Normalize a URL / API base to its endpoint HOST (lowercase `host[:port]`,
 *  with scheme + path + query stripped) — the row-match key (§3: "matching
 *  normalizes to the host; a version/path suffix on `base_url` is trimmed").
 *  Returns `null` for a non-string / empty / unparseable value, so a row with a
 *  malformed `base_url` simply never matches (fail-safe to the per-pack default).
 *  A non-default PORT is kept (endpoint identity includes it, so two
 *  S3-compatible endpoints on distinct ports stay distinct — unlike `chat.ts`'s
 *  tab-URL matching which drops it); the FQDN root dot is folded
 *  (`graph.microsoft.com.` === `graph.microsoft.com`) so the two forms group. */
export const endpointHost = (url: unknown): string | null => {
  if (typeof url !== 'string' || url.length === 0) return null;
  try {
    const u = new URL(currentConnectionAddress('service', url));
    const hostname = u.hostname.replace(/\.+$/, '').toLowerCase();
    if (hostname.length === 0) return null;
    return u.port ? `${hostname}:${u.port}` : hostname;
  } catch {
    return null;
  }
};

/** A connection surfaced as a reuse/merge candidate for a pack's requirement —
 *  same endpoint host (§3). Identity (the verified email, §7) is added by the
 *  step-4 read-back; today a candidate carries what a listed row already has. */
export interface EndpointCandidate {
  /** The connection's `(kind, name)` name — the grant/slot bind target (§3). */
  name: string;
  display_name: string;
  /** OAuth scopes the vendor granted (a soft coverage hint; empty when unknown). */
  granted_scopes: readonly string[];
}

/** Does a connection holding `authType` serve this requirement? Its own auth
 *  type always does; another only when the vendor registry vouches for it
 *  (`also_accepts_auth`). Missing metadata never does. ⛔ Before this, the
 *  HubSpot pack (an `oauth2_refresh` requirement) never offered a Service Key
 *  connection: its install dialog said "No hubspot account is connected yet"
 *  with a working key saved (driven live 2026-10-08). */
const requirementAcceptsAuthType = (
  requirement: ConnectionRequirement,
  authType: ConnectionAuthType | undefined,
): boolean =>
  authType !== undefined && (
    authType === requirement.auth.type
    // D-322 — authentication transport changes; the pack's native API does not.
    || (authType === 'managed_oauth' && ['oauth2_refresh', 'bearer'].includes(requirement.auth.type))
    || (getVendorProvider(requirement.vendor)?.also_accepts_auth ?? []).includes(authType)
    // D-443 — a key the account hands out itself is the key the pack asks for, renewed.
    || (authType === 'oauth2_client_credentials' && accountHandsOutKeys(requirement.vendor))
  );

/** The hosts a requirement may be served from: that of its `api_base`, and for a vendor that keeps its test companies at a host of their own
 *  (QuickBooks), both. Which of the two a connection is for, its owner chose on the form. ⛔ Before, the form offered “sandbox” and the pack
 *  never offered what came of it. */
const endpointHostsOf = (requirement: ConnectionRequirement): ReadonlySet<string> => {
  const own = endpointHost(requirement.api_base), base = getVendorProvider(requirement.vendor)?.realm_base;
  const both = base === undefined ? [] : [endpointHost(base.production), endpointHost(base.sandbox)];
  return new Set((both.includes(own) ? both : [own]).filter((host): host is string => host !== null));
};

const graphVendors = new Set(['excel', 'microsoft', 'onedrive', 'sharepoint']);

// Recognise untagged connections before and after a move to account-specific hosts.
// Only these hosts qualify. A pack's example address may serve several kinds of keys.
// Both of dbt's domains: `getdbt.com` also has the instances of single customers (`acme.getdbt.com`).
const perOrgAccountHosts = new Map([['dbt_cloud', /^(?:[a-z0-9-]+\.)+(?:get)?dbt\.com$/]]);
const matchesPerOrg = (vendor: string, tag: unknown, base: unknown): boolean => {
  if (tag !== undefined) return tag === vendor;
  const hosts = perOrgAccountHosts.get(vendor);
  if (!hosts || typeof base !== 'string') return false;
  try {
    const url = new URL(base);
    return url.protocol === 'https:' && !url.username && !url.password && hosts.test(endpointHost(base) ?? '');
  } catch { return false; }
};

/** D-320. A saved name may have been enrolled again for another service.
 *  A fixed address identifies older rows without a vendor. Two different
 *  keys at one host (OpenAI project and admin) are not interchangeable. */
export const matchesPackService = (
  requirement: ConnectionRequirement, account: Pick<ConnectionView, 'kind' | 'auth_type'> & { vendor?: unknown; base_url?: unknown },
): boolean => {
  if (account.kind !== 'api' || typeof account.base_url !== 'string') return false;
  try {
    const url = new URL(currentConnectionAddress('service', account.base_url));
    if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return false;
    const expected = new URL(currentConnectionAddress('service', requirement.api_base));
    // D-192: an organization's address replaces the example in its pack.
    // RunPod's packs also say per_org, but its move names one fixed service.
    if (requirement.per_org && expected.origin !== addressMoves.runpod.to) {
      return matchesPerOrg(requirement.vendor, account.vendor, account.base_url);
    }
    const host = endpointHost(url.href);
    if (!host || url.protocol !== expected.protocol || !endpointHostsOf(requirement).has(host)) return false;
    if (account.vendor === undefined || account.vendor === requirement.vendor) return true;
    // D-194: these four vendor tags share the same Graph sign-in.
    return host === 'graph.microsoft.com' && requirement.auth.type === 'oauth2_refresh'
      && (account.auth_type === undefined || requirementAcceptsAuthType(requirement, account.auth_type))
      && graphVendors.has(requirement.vendor) && typeof account.vendor === 'string' && graphVendors.has(account.vendor);
  } catch { return false; }
};

/** The domain an address belongs to: `acme.zendesk.com` and `your-name.zendesk.com` are one. ⚠ Two words, so everything under
 *  `co.uk` counts as one too, and nothing is refused there. */
const domainOf = (url: unknown): string | undefined => endpointHost(url)?.split(':')[0]!.split('.').slice(-2).join('.');

/** Whether a connection is certainly another service's: a name the pack still holds, given to a new account since.
 *  ⛔ Not the opposite of `matchesPackService`. That one offers an account, so it must be sure that it fits; this one stops
 *  runs, so it must be sure that it does not, and the service it was set up for and its address both have to say so. An
 *  address alone is no proof (the owner's own proxy, a test server), nor is the service alone (Jira's account reads
 *  Confluence at the same address). Where the pack knows no address but an example, nothing is certain: the request goes
 *  out, and the other service refuses it. */
export const isAnotherServices = (
  requirement: Pick<ConnectionRequirement, 'vendor' | 'api_base'>,
  account: Pick<ConnectionView, 'kind'> & { vendor?: unknown; base_url?: unknown },
): boolean => {
  if (account.kind !== 'api' || typeof account.vendor !== 'string') return false;
  if (['', GENERIC_OAUTH_VENDOR, requirement.vendor].includes(account.vendor)) return false;
  const packs = domainOf(requirement.api_base), own = domainOf(account.base_url);
  return packs !== undefined && own !== undefined && packs !== 'example.com' && packs !== own;
};

/** Find the existing `api` connections a pack's requirement could adopt: those
 *  whose endpoint HOST matches the descriptor's `api_base` (§3). Endpoint-keyed,
 *  NOT `config.vendor` — so a cross-slug candidate surfaces (a Microsoft app pack
 *  can show a OneDrive connection; both resolve `graph.microsoft.com`). Pure: the
 *  caller passes `collection.connection.list`'s `ConnectionView[]` (ideally
 *  already `{kind:'api'}`-filtered — non-api rows carry no `base_url` and are
 *  skipped regardless). Sorted by name. A MERGE across a returned candidate is
 *  still gated on verified identity (§7); this only GROUPS the candidates. */
export const findEndpointCandidates = (
  requirement: ConnectionRequirement,
  connections: readonly ConnectionView[],
): EndpointCandidate[] => {
  // §3 default: match on the endpoint HOST. A per_org vendor (Dataverse
  // `<tenant>.crm.dynamics.com`) has no fixed host, so its `api_base` can't be
  // the key — match on the plaintext `config.vendor` tag (`c.vendor`, flattened
  // onto the view) or a known account host. A non-per_org requirement
  // whose api_base is unparseable matches nothing (fail-safe to per-pack).
  const targets = endpointHostsOf(requirement);
  if (!requirement.per_org && targets.size === 0) return [];
  const out: EndpointCandidate[] = [];
  for (const c of connections) {
    if (c.kind !== 'api') continue;
    // Endpoint identity alone cannot make two credential protocols
    // interchangeable. Missing legacy metadata fails closed and asks for
    // enrollment instead of auto-binding a row the operation cannot use.
    // The vendor registry names the exceptions it vouches for — HubSpot's
    // Service Key, a `bearer` sent exactly like an OAuth access token.
    if (!requirementAcceptsAuthType(requirement, c.auth_type)) continue;
    const isMatch = requirement.per_org
      ? matchesPerOrg(requirement.vendor, c.vendor, c.base_url)
      : targets.has(endpointHost(c.base_url) ?? '');
    if (!isMatch) continue;
    out.push({
      name: c.name,
      display_name: c.display_name,
      granted_scopes: Array.isArray(c.granted_scopes) ? c.granted_scopes : [],
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
};

// ────────────────────────────────────────────────────────────────
// Legacy compile-time fallback (§11) — pack-carried descriptors are authoritative
// ────────────────────────────────────────────────────────────────

/** OneDrive connection requirement — the SAME data the compiled-in file leaf's
 *  `ONEDRIVE_PROVIDER` carries, relocated here (not throwaway; pre-launch ⇒ no
 *  migration, `feedback_pre_launch_no_migration`). Microsoft mints the refresh
 *  token from the `offline_access` SCOPE, so there are no `authorize_params`;
 *  Graph supports PKCE. `identity_endpoint` is the Graph `/me` read-back (§7). */
const ONEDRIVE_CONNECTION_REQUIREMENT: ConnectionRequirement = {
  authority: 'login.microsoftonline.com',
  api_base: MICROSOFT_GRAPH_API_BASE,
  vendor: 'onedrive',
  identity_endpoint: `${MICROSOFT_GRAPH_API_BASE}/me`,
  auth: {
    type: 'oauth2_refresh',
    authorize_url: MICROSOFT_AUTHORIZE_URL,
    token_endpoint: MICROSOFT_TOKEN_URL,
    supports_pkce: true,
  },
};

/** Legacy compile-time fallback: first-party pack SLUG → the connection
 *  requirements it needs when an older manifest omits
 *  `connection_requirements[]`. Shipped manifests now carry their descriptor
 *  directly; keep this fallback synchronized until its remaining consumers can
 *  drop pre-migration compatibility. */
export const CONNECTION_REQUIREMENT_SEED: Readonly<
  Record<string, ReadonlyArray<ConnectionRequirement>>
> = {
  onedrive: [ONEDRIVE_CONNECTION_REQUIREMENT],
};

/** Look up the seeded connection requirements for a first-party pack slug.
 *  Returns `[]` for a pack with no seeded descriptor (its connections enroll
 *  via the generic BYO form). The optional `seed` arg keeps callers + tests
 *  from binding to the module-level registry. */
export const getSeededConnectionRequirements = (
  slug: string,
  seed: Readonly<Record<string, ReadonlyArray<ConnectionRequirement>>> = CONNECTION_REQUIREMENT_SEED,
): ReadonlyArray<ConnectionRequirement> =>
  Object.prototype.hasOwnProperty.call(seed, slug) ? seed[slug] : [];

// Boot-time self-check — the fallback must satisfy the SAME shape rules the
// manifest validator enforces, so a first-party descriptor can never drift into
// an invalid shape (mirrors `CONNECTION_VENDOR_PROVIDERS`' boot validation at
// module load). Throws loudly at import if a seed entry is malformed.
const _seedIssues = Object.entries(CONNECTION_REQUIREMENT_SEED).flatMap(([slug, reqs]) =>
  reqs.flatMap((r, i) =>
    validateConnectionRequirementShape(r).map((msg) => `${slug}[${i}]: ${msg}`)),
);
if (_seedIssues.length > 0) {
  throw new Error(
    `CONNECTION_REQUIREMENT_SEED shape validation failed: ${_seedIssues.join('; ')}`,
  );
}
