/** D-125 Phase 4.1 — `connection.api` per-kind handler.
 *
 *  First per-kind handler under the `connection` adapter (P3.1 shell,
 *  P3.2 audit emission, P3.3 gate verification). Implements the
 *  HTTP transport for `kind: 'connection' + connection_kind: 'api'`
 *  ingredients, replacing the P3.1 placeholder that surfaces
 *  `INGREDIENT_ADAPTER_ALL_FAILED` with `kind: 'connection.api'`.
 *
 *  Wire shape (spec § 4.1):
 *
 *    Input — `params` after the shell strips `connection_kind` +
 *    `connection`. Dot-prefix keys decompose into structured wire
 *    pieces; flat keys are reserved for the discriminants and never
 *    reach this handler:
 *      - method: HTTP method ('GET' | 'POST' | 'PUT' | 'PATCH' |
 *        'DELETE' | 'HEAD' | 'OPTIONS'). Required.
 *      - path: appended to `record.config.base_url` via
 *        `new URL(path, base_url)`. Required.
 *      - query.<k>: query string parameters (auth-free).
 *      - header.<k>: request headers (auth-free; Authorization /
 *        custom auth header injected after input validation, so a
 *        recipe author can't accidentally exfiltrate the token via
 *        `{{step.<id>.headers.authorization}}`).
 *      - body.<k>: structured body fields. They default to JSON, where a
 *        dotted name nests (`body.amount.currency` → `{"amount":
 *        {"currency": …}}`, `nestJsonBodyFields`); when the binding pins
 *        `Content-Type: application/x-www-form-urlencoded`, scalar fields
 *        (and arrays of scalars) are encoded as form entries, names as they
 *        are.
 *      - body_raw: literal string body. Mutually exclusive with
 *        `body.*` — when both appear, `body_raw` wins.
 *      - timeout_ms: per-call timeout override. Clamped via
 *        `resolveTimeoutMs` to [MIN_TIMEOUT_MS, MAX_TIMEOUT_MS].
 *
 *    Output — the response shape per spec § 4.1:
 *      `{ status: number, headers: Record<string, string>,
 *         result: <parsed body> }`.
 *      Body is JSON-parsed when the content-type is a JSON media type —
 *      `application/json`, `text/json`, or any `application/<name>+json`
 *      structured-syntax suffix (RFC 6839: `application/vnd.api+json`,
 *      `application/problem+json`, `application/hal+json`) — otherwise text.
 *      ⛔ It used to match `application/json` alone, so every JSON:API vendor
 *      (Lemon Squeezy, Klaviyo, Outreach, Rootly, Snyk, Autodesk APS, …)
 *      handed its recipes the body as a STRING; found by the semi-live
 *      Lemon Squeezy drive, 2026-09-04.
 *
 *  Auth injection — the only code path that touches the connection's
 *  decrypted token. `decodeAuth(row)` is called once per dispatch
 *  via the dep injection point; the boot site closes over
 *  `decodeAuthFromStorage` from `backend/server/src/connection-handler.ts`
 *  + the `connection` HKDF sub-DEK. Auth never appears in `headers` /
 *  `query` keys at the input layer.
 *
 *  OAuth2 refresh (per spec § 4.1):
 *    - Triggered when `auth.expires_at` is past or within
 *      `OAUTH2_REFRESH_LEAD_MS` (60s default).
 *    - Single-flight per (kind, name) via in-memory `Map<pk, Promise>`
 *      so a second concurrent call awaits the first's result rather
 *      than racing the token endpoint.
 *    - Persists the new `current_access_token` + `expires_at` (and
 *      rotated `refresh_token` if the issuer returned one) via
 *      `persistAuth(row, newAuth)` — boot site re-encodes the auth
 *      ciphertext and upserts via the connection store.
 *    - Two-device sync races collapse via LWW on `updated_at` per
 *      D-100/101 — one of the two refreshes "wins" and the other's
 *      access token is silently superseded; OAuth2 spec permits the
 *      issuer to revoke the older token, so eventual convergence is
 *      the worst-case.
 *
 *  Bytes telemetry (P4.2 — ctx hook). Reports request body size as
 *  `bytes_out` and response Content-Length / measured body length as
 *  `bytes_in` via `ctx.setBytes`. Both populate the audit emission's
 *  `bytes_in`/`bytes_out` fields; an `undefined` ctx (older test
 *  harnesses) silently no-ops. */

import {
  CONNECTION_API_TIMEOUT_MS,
  OAUTH2_REFRESH_LEAD_MS,
  accountHandsOutKeys,
  accountKeySource,
  currentConnectionAddress,
  previousHubSpotTokenAddress,
  getVendorProvider,
  isValidOAuthEndpointUrl,
  resolveVendorOAuthRuntimeBase,
  walkPath,
  validateHeaderAuthEntries,
  describeHeaderAuthIssue,
  validateBodyFieldAuthEntries,
  describeBodyFieldAuthIssue,
  HTTP_AUTH_BODY_FIELDS_WIRE_KEY,
  HTTP_UPLOAD_MAX_BYTES_CEILING,
  HTTP_UPLOAD_WIRE_FIELD_KEY,
  HTTP_UPLOAD_WIRE_KIND_KEY,
  HTTP_UPLOAD_WIRE_TUS_KEY,
  TUS_METADATA_MAX,
  TUS_METADATA_NAME,
  HTTP_UPLOAD_WIRE_MAX_BYTES_KEY,
  CHUNKED_UPLOAD_WIRE_TOKEN_KEY,
  CHUNKED_UPLOAD_WIRE_OFFSET_KEY,
  CHUNKED_UPLOAD_WIRE_LENGTH_KEY,
  CHUNKED_UPLOAD_WIRE_FIELD_KEY,
  CHUNKED_UPLOAD_WIRE_WALK_KEY,
  HTTP_CHUNKED_UPLOAD_MAX_BYTES_CEILING,
} from '@recued/contracts';
import { sha256Hex } from '@recued/crypto/hash';
import { applyRequestSignature } from '@recued/contracts';
import type {
  ConnectionAuth,
  ConnectionRow,
  ConnectionVendorProvider,
  VendorOAuthRuntimeBaseResolution,
} from '@recued/contracts';
import {
  encodeMultipart,
  makeBoundary,
  type MultipartField,
  type MultipartFile,
} from './multipart.js';
import type { ConnectionHandlerCtx, ConnectionKindHandler } from './connection.js';
import { IngredientError, type ResolvedCall } from './types.js';
import {
  resolveTimeoutMs,
  isWriteRiskTier,
} from './timeout.js';
import { assertUrlSafe, composeApiUrl, interpolateUrl, UrlRefInvalidError } from './url-template.js';
import { CrossOriginRedirectError, fetchOriginPinned } from './origin-pinned-fetch.js';
import { parseChunkedWalkInput, runChunkedUpload } from './chunked-upload-runner.js';
import { connectionAuthSecrets } from './connection-auth-secrets.js';
import { hideValues } from './hide-values.js';
import { graphqlRefusal } from './graphql-refusal.js';
import { callsLeft, limitReached, vendorLimit, waitAsked, waitWords, type CallsLeft } from './vendor-limit.js';
import {
  discardResponseBody,
  readBoundedResponseBytes,
  readBoundedResponseText,
  ResponseBodyTooLargeError,
} from './bounded-response-body.js';

const ALLOWED_METHODS = new Set([
  'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS',
]);
const PROTOTYPE_SENSITIVE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const hasOwn = (obj: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

const own = (obj: Record<string, unknown>, key: string): unknown =>
  hasOwn(obj, key) ? obj[key] : undefined;

/** Private resource identity shared with owner probes. Call before injecting
 * query auth or request signatures, so rotating secrets never change it. */
export const connectionApiAccessKey = (method: string, unsignedUrl: string): string =>
  sha256Hex(JSON.stringify([method.toUpperCase(), new URL(unsignedUrl).toString()]));

export interface ConnectionApiHandlerDeps {
  /** Passive host reporting. This must never change the operation's result or
   * retry it. The host fences this observation against the current credential. */
  observeAccess?: (row: ConnectionRow, auth: ConnectionAuth, observation: {
    status: 'ok' | 'auth_failed' | 'unreachable'; at: number; base_url: string; check_key?: string;
  }) => Promise<void>;
  /** What an answer said of the calls that are left of the vendor's day (D-437 §4.7). */
  onCallsLeft?: (connection_name: string, calls: CallsLeft) => void;
  withAuthRenewal?<T>(row: ConnectionRow, run: () => Promise<T>): Promise<T>;
  /** D-322 — raw vendor HTTP through the owner-selected OAuth broker. */
  managedOAuthFetch?: (auth: Extract<ConnectionAuth, { type: 'managed_oauth' }>, url: string, init: RequestInit) => Promise<Response>;
  /** Host revalidation after asynchronous auth and before each bounded request
   * attempt. The unsigned destination also exposes a refresh-time route change. */
  beforeRequest?: (call: ResolvedCall, target: { expected: string; actual: string }) => Promise<void>;
  /** Decrypt at-rest `auth_ciphertext` to a typed `ConnectionAuth`.
   *  Boot site closes over `decodeAuthFromStorage` from
   *  `backend/server/src/connection-handler.ts` + the connection
   *  sub-DEK; tests inject a stub returning a synthetic auth. The
   *  handler calls this once per dispatch — auth is never cached
   *  at the handler level so a re-enrollment between calls is
   *  picked up immediately. */
  decodeAuth: (row: ConnectionRow) => Promise<ConnectionAuth>;

  /** D-216 — resolve a `file_ref` to bytes for an upload op. The SAME dep
   *  shape the cli `input_materialize` path uses, and wired from the same
   *  boot site: resolution was already solved, only encoding is new.
   *
   *  ⚠ Takes a REF, never a path. A path parameter here would turn this
   *  handler into an arbitrary-file-read primitive pointed at the network
   *  (D-216 § 5.2). Absent ⇒ an upload op fails closed. */
  readFileBytes?: (
    record_id: string,
  ) => Promise<{ bytes: Uint8Array; mime_type: string; filename: string }>;

  /** D-217 slice 2b-ii — read ONE chunk out of a staged plaintext for a
   *  chunked upload's APPEND.
   *
   *  ⚠ **A separate dep from `readFileBytes` on purpose, and the difference is
   *  the whole point of D-217 slice 0.** `readFileBytes` returns the WHOLE
   *  file; calling it per chunk would decrypt a 512 MB blob 103 times. The
   *  engine stages the plaintext ONCE and the wire carries the resulting
   *  token, so this reads a range out of an already-open, already-verified
   *  handle.
   *
   *  ⚠ Takes a TOKEN, never a path and never a record id — the same
   *  refusal-to-be-a-file-read-primitive `readFileBytes` makes. The token
   *  addresses a handle the engine minted for a walk it is already running;
   *  the adapter cannot open a file of its own. Absent ⇒ a chunked upload
   *  fails closed. */
  readUploadChunk?: (
    token: string,
    offset: number,
    length: number,
  ) => Promise<{ bytes: Uint8Array; mime_type: string }>;

  /** D-217 slice 2b-ii-β2 — stage a warehouse file's plaintext for a chunked
   *  walk, and dispose it after.
   *
   *  ⛔ **Staging happens HERE, below the commit boundary, and that is a
   *  correctness requirement rather than a tidiness one.** The § 8a amendment
   *  first had the ENGINE stage and put the resulting token on the dispatch
   *  input. But the action-identity hash basis covers the full wire input and
   *  drops nothing engine-owned, so a fresh token per attempt yields a fresh
   *  `canonical_payload_hash` and a D-177 session grant can never match an
   *  honest repeat — failing CLOSED, re-asking every upload, which is why
   *  nothing would have surfaced it. The wire names the FILE; this stages it.
   *
   *  🔑 A second reason it belongs here: the owner's DECRYPTED plaintext then
   *  exists only for the walk itself, rather than from input-build time through
   *  hashing, admission and a possible approval hold.
   *
   *  ⚠ **Both halves or neither** — the same rule `ExecutionContext.uploadStaging`
   *  states. A `stage` without a `dispose` leaves that plaintext on disk for the
   *  life of the process, so they are ONE dep. `readUploadChunk` above is the
   *  third leg of the same registry. Absent ⇒ a chunked upload fails closed. */
  uploadStaging?: {
    stage: (input: {
      file_ref: string;
      expect_sha256?: string;
      max_bytes: number;
    }) => Promise<{ token: string; size_bytes: number }>;
    dispose: (token: string) => Promise<void>;
  };

  /** D-218 § 7.5d — a refreshed credential could not be written back. Forwarded
   *  to the shared freshness gate; see `EnsureFreshAuthDeps.onPersistFailure`
   *  for why the write stays non-fatal and why it must not stay silent. */
  onPersistFailure?: (row: ConnectionRow, error: unknown) => void;

  /** A registered provider's refresh response omitted or malformed its
   * tenant-specific API origin. The refresh gate ignores that destination but
   * still uses and persists the rotated credential; this advisory hook lets a
   * production host surface the degraded state without receiving the raw URL. */
  onRuntimeBaseIssue?: (
    row: ConnectionRow,
    issue: Extract<VendorOAuthRuntimeBaseResolution, { status: 'missing' | 'invalid' }>,
  ) => void;

  /** Persist a refreshed OAuth2 auth back to the connection store.
   *  Boot site re-encodes via `encodeAuthForStorage` (the same
   *  `connection` sub-DEK used by enrollment) and upserts the row
   *  with bumped `updated_at`. The cloud sync wire (D-125 P2.2)
   *  carries the new ciphertext to other devices on the next
   *  delta scan; LWW on `updated_at` resolves the two-device race.
   *  Best-effort — refresh persistence failures are logged but
   *  don't block the in-flight call (the new access token is used
   *  for THIS request even if persistence fails). */
  persistAuth: (
    row: ConnectionRow,
    newAuth: ConnectionAuth,
    configPatch?: { base_url: string },
  ) => Promise<void>;

  /** fetch implementation. Defaults to `globalThis.fetch` (Node 18+
   *  has it built-in). Tests inject a stub that returns
   *  pre-canned `Response` objects to assert wire-shape construction
   *  + status classification + body parsing. */
  fetchImpl?: typeof fetch;

  /** Wall-clock source. Defaults to `Date.now`. Tests inject a
   *  deterministic stub to assert OAuth2 expiry-window math. */
  now?: () => number;
}

type ClientCredentialsAuth = Extract<ConnectionAuth, { type: 'oauth2_client_credentials' }>;

type RenewableOAuth2Auth = Extract<
  ConnectionAuth,
  { type: 'oauth2_refresh' | 'oauth2_client_credentials' }
>;

const isRenewableOAuth2 = (
  auth: ConnectionAuth,
): auth is RenewableOAuth2Auth =>
  auth.type === 'oauth2_refresh' || auth.type === 'oauth2_client_credentials';

const extractDotPrefix = (
  params: Record<string, unknown>,
  prefix: string,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  const skip = prefix.length + 1;
  const dotPrefix = `${prefix}.`;
  for (const [key, val] of Object.entries(params)) {
    if (!key.startsWith(dotPrefix) || val == null) continue;
    const name = key.slice(skip);
    if (PROTOTYPE_SENSITIVE_KEYS.has(name)) continue;
    out[name] = val;
  }
  return out;
};

/** Where a JSON body field sits in the body: `amount.currency` (from `body.amount.currency`)
 *  is `currency` inside `amount`. ⚠ An OData annotation is one key though it has a dot in it
 *  (`@odata.id`, `members@odata.bind`), so a segment with `@` in it keeps the rest of the name
 *  as that one key. A name with an empty segment (`a..b`, `a.`) is kept whole, as it always
 *  was. `null` when a segment is prototype-sensitive: the field is dropped, as a top-level one
 *  is. */
const jsonBodyFieldPath = (name: string): readonly string[] | null => {
  const segments = name.split('.');
  if (segments.some((segment) => segment.length === 0)) return [name];
  const annotation = segments.findIndex((segment) => segment.includes('@'));
  const path = annotation === -1
    ? segments
    : [...segments.slice(0, annotation), segments.slice(annotation).join('.')];
  return path.some((segment) => PROTOTYPE_SENSITIVE_KEYS.has(segment)) ? null : path;
};

const isPlainBodyObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A JSON body built from its `body.<path>` fields, each dotted path nested where it names:
 *  `body.properties.dealstage` sends `{"properties": {"dealstage": …}}`.
 *
 *  ⛔⛔ THIS ONCE SPLIT ONLY THE FIRST `body.` SEGMENT. 415 operations in 71 shipped packs declare
 *  a nested field this way (`body.amount.currency`, `body.data.attributes.email`,
 *  `body.fields.summary`), and every one went out as a flat dotted key HubSpot answers with 400
 *  "No properties found to update" (`{"properties.hs_next_step": …}`). Only the work-entity
 *  writes worked, because they nest their own body (`work-entity-wire-body.ts`). Found by a live
 *  HubSpot deal update, 2026-11-02 (D-337 §7.23).
 *
 *  A field may name a place inside an object sent for its parent (Asana declares `body.data`
 *  and `body.data.name`): it goes into a copy of that object. Two fields for the same place, or a
 *  field under a parent that is not an object, are refused: a silent winner is how a caller ships
 *  the wrong body and never learns. A key that must keep its dots goes inside its parent's object
 *  value, whose keys are never split. With no dotted name the fields are the body as they were. */
const nestJsonBodyFields = (fields: Record<string, unknown>): Record<string, unknown> => {
  const names = Object.keys(fields);
  if (!names.some((name) => name.includes('.'))) return fields;
  const placed = names.flatMap((name) => {
    const path = jsonBodyFieldPath(name);
    return path === null ? [] : [{ name, path, value: fields[name] }];
  });
  // A parent before the fields inside it, so a field always finds its parent's object placed.
  placed.sort((a, b) => a.path.length - b.path.length);
  const root: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const ours = new WeakSet<object>([root]);
  for (const { name, path, value } of placed) {
    let node = root;
    for (const [depth, segment] of path.slice(0, -1).entries()) {
      const next = node[segment];
      if (next === undefined) {
        const created = Object.create(null) as Record<string, unknown>;
        ours.add(created);
        node[segment] = created;
        node = created;
      } else if (!isPlainBodyObject(next)) {
        throw new IngredientError(
          'BAD_INPUT',
          `connection.api: body field '${path.slice(0, depth + 1).join('.')}' is not an object, so '${name}' has nowhere to go`,
          { field: name },
        );
      } else if (ours.has(next)) {
        node = next;
      } else {
        // The caller's own object, sent for the parent: added to as a copy, never changed.
        const copy = Object.assign(Object.create(null) as Record<string, unknown>, next);
        ours.add(copy);
        node[segment] = copy;
        node = copy;
      }
    }
    const leaf = path[path.length - 1]!;
    if (Object.prototype.hasOwnProperty.call(node, leaf)) {
      throw new IngredientError(
        'BAD_INPUT',
        `connection.api: two arguments set the body field '${path.join('.')}' — send it once`,
        { field: name },
      );
    }
    node[leaf] = value;
  }
  return root;
};

const appendQueryScalar = (
  searchParams: URLSearchParams,
  key: string,
  value: unknown,
): void => {
  if (
    typeof value !== 'string'
    && typeof value !== 'number'
    && typeof value !== 'boolean'
  ) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: query parameter '${key}' must be a string, number, boolean, or array of those scalars`,
      { field: key },
    );
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: query parameter '${key}' must be finite`,
      { field: key },
    );
  }
  searchParams.append(key, String(value));
};

const JSON_DECIMAL_INTEGER_RE = /^-?(?:0|[1-9][0-9]*)$/;

/** Serialize selected top-level body values from exact decimal strings to raw
 * JSON integer literals. All unselected values retain native JSON.stringify
 * semantics. The mode is intentionally narrow: no nested paths, coercion, or
 * exponent/fraction syntax, and arrays require every item to be exact text. */
const stringifyJsonBodyWithDecimalIntegers = (
  fields: Record<string, unknown>,
  rawSpec: unknown,
): string => {
  let selectors: unknown;
  try {
    selectors = typeof rawSpec === 'string' ? JSON.parse(rawSpec) : undefined;
  } catch {
    selectors = undefined;
  }
  if (!Array.isArray(selectors) || selectors.some((field) => typeof field !== 'string')) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      'connection.api: invalid engine-owned decimal-integer JSON field declaration',
    );
  }
  const scalar = new Set<string>();
  const arrays = new Set<string>();
  for (const selector of selectors as string[]) {
    if (selector.endsWith('[]')) arrays.add(selector.slice(0, -2));
    else scalar.add(selector);
  }
  const exactInteger = (field: string, value: unknown): string => {
    if (typeof value !== 'string' || !JSON_DECIMAL_INTEGER_RE.test(value)) {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.api: JSON integer field '${field}' must be an exact decimal string`,
        { field },
      );
    }
    return value;
  };
  return '{' + Object.entries(fields).map(([field, value]) => {
    let encoded: string;
    if (scalar.has(field)) {
      encoded = exactInteger(field, value);
    } else if (arrays.has(field)) {
      if (!Array.isArray(value)) {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.api: JSON integer-array field '${field}' must be an array of exact decimal strings`,
          { field },
        );
      }
      encoded = '[' + value.map((item) => exactInteger(`${field}[]`, item)).join(',') + ']';
    } else {
      encoded = JSON.stringify(value);
    }
    return JSON.stringify(field) + ':' + encoded;
  }).join(',') + '}';
};

/** D-216 slice 2 / D-217 slice 2b-ii — resolve + encode an UPLOAD body.
 *
 *  Three wire pieces. Not one of them carries BYTES: each names something the
 *  handler resolves through an injected dep, so the dispatch input stays small
 *  and the owner's file never rides through the layers above this one.
 *
 *    `body_file.<field>` → one multipart part per entry, with `body.<k>`
 *                          scalars riding along as TEXT parts so a caption
 *                          and its image go in ONE request. (`file_ref` →
 *                          `readFileBytes`.)
 *    `body_binary`       → the file IS the whole body, raw, with the
 *                          record's own Content-Type. (`file_ref` →
 *                          `readFileBytes`.)
 *    `__cu_staged`       → ONE chunk of a staged plaintext, raw, with the
 *                          staged record's Content-Type. (staging token +
 *                          range → `readUploadChunk`.) Engine-owned: the
 *                          gateway strips the `__cu_` prefix from recipe args,
 *                          so a recipe can never address staged plaintext.
 *
 *  ⛔ Every refusal below is `bad_request` and every one is deliberate:
 *  a silent precedence rule is how a caller ships the wrong body and never
 *  learns. `body_raw` already wins over `body.*`; a THIRD silent winner
 *  would make the wire unreadable.
 *
 *  ⚠ filename + mime come from the RESOLVED RECORD, never from the caller.
 *  Letting a recipe name the file would let it misrepresent what it sends.
 *
 *  Returns `undefined` when no upload piece is present — the ordinary
 *  JSON/form path then runs unchanged. */
/** The actual upload declaration and wire fields, without reading bytes.
 * Shared by review and encoding; caller-authored body slots never create an
 * upload declaration. */
export const describeConnectionApiUpload = (params: Record<string, unknown>, headers: Headers) => {
  const fileFields = extractDotPrefix(params, 'body_file');
  const hasBinary = hasOwn(params, 'body_binary');
  const hasFiles = Object.keys(fileFields).length > 0;
  const hasChunk = hasOwn(params, CHUNKED_UPLOAD_WIRE_TOKEN_KEY);
  const declaredKind = own(params, HTTP_UPLOAD_WIRE_KIND_KEY);
  const hasDeclaration = declaredKind !== undefined;
  if (!hasFiles && !hasBinary && !hasChunk && !hasDeclaration) return undefined;

  if (hasChunk && (hasBinary || hasFiles)) {
    throw new IngredientError('BAD_INPUT', `connection.api: ${CHUNKED_UPLOAD_WIRE_TOKEN_KEY} is exclusive — it cannot combine with body_file.* or body_binary`, {});
  }
  if (!hasChunk) {
    if (declaredKind !== 'multipart' && declaredKind !== 'binary') {
      throw new IngredientError(
        'BAD_INPUT',
        'connection.api: body_file.* / body_binary requires an engine-owned bind.upload declaration',
        {},
      );
    }
    if (declaredKind === 'binary' && (!hasBinary || hasFiles)) {
      throw new IngredientError(
        'BAD_INPUT',
        'connection.api: declared binary upload must carry exactly body_binary',
        {},
      );
    }
    if (declaredKind === 'multipart') {
      const expectedField = own(params, HTTP_UPLOAD_WIRE_FIELD_KEY);
      const actualFields = Object.keys(fileFields);
      if (typeof expectedField !== 'string'
        || expectedField.trim().length === 0
        || hasBinary
        || actualFields.length !== 1
        || actualFields[0] !== expectedField) {
        throw new IngredientError(
          'BAD_INPUT',
          'connection.api: declared multipart upload must carry exactly its declared body_file field',
          {},
        );
      }
    }
  }
  // ⚠ **`body.*` beside a chunk is legal ONLY for a MULTIPART chunk**, and the
  // asymmetry is the encoding, not a policy. A `binary` chunk IS the whole
  // request body — there is nowhere for a sibling field to go, so accepting one
  // would mean silently dropping it. A `multipart` chunk is one part among
  // several, exactly like the one-shot `body_file.*` path, which has carried
  // `body.*` scalars as TEXT PARTS since D-216.
  //
  // ⛔ **Slice 4 is what forced this, and § 9.6 predicted it would.** X's v2
  // APPEND is `POST /2/media/upload/{id}/append` with `media` (the chunk) AND
  // `segment_index` as a sibling form field. Refusing every `body.*` made the
  // one protocol this whole D exists to unblock INEXPRESSIBLE — discovered, as
  // the encoding split was, by asking what the real pack actually needs.
  const chunkTextFields = extractDotPrefix(params, 'body');
  const chunkIsMultipart = typeof own(params, CHUNKED_UPLOAD_WIRE_FIELD_KEY) === 'string';
  if (hasChunk && hasOwn(params, 'body_raw')) {
    throw new IngredientError('BAD_INPUT', `connection.api: ${CHUNKED_UPLOAD_WIRE_TOKEN_KEY} is exclusive — it cannot combine with body_raw`, {});
  }
  if (hasChunk && !chunkIsMultipart && Object.keys(chunkTextFields).length > 0) {
    throw new IngredientError('BAD_INPUT', `connection.api: a raw (binary) chunk IS the request body — body.* has nowhere to go. Declare chunk_encoding 'multipart' with a chunk_field to send fields beside the chunk`, {});
  }
  if (hasBinary && hasFiles) {
    throw new IngredientError('BAD_INPUT', 'connection.api: body_binary is exclusive — it cannot combine with body_file.*', {});
  }
  if (hasBinary && (hasOwn(params, 'body_raw') || Object.keys(extractDotPrefix(params, 'body')).length > 0)) {
    throw new IngredientError('BAD_INPUT', 'connection.api: body_binary is exclusive — it cannot combine with body.* or body_raw', {});
  }
  if (hasFiles && hasOwn(params, 'body_raw')) {
    throw new IngredientError('BAD_INPUT', 'connection.api: body_file.* cannot combine with body_raw — a multipart body is built from body.* text parts', {});
  }
  // A hand-set Content-Type cannot be honoured: multipart needs the
  // GENERATED boundary, and a binary body takes the record's own type.
  // Silently overwriting it would be worse than refusing.
  if (headers.get('Content-Type') !== null) {
    throw new IngredientError('BAD_INPUT', 'connection.api: an upload body sets its own Content-Type — remove the pinned header.content-type', {});
  }
  const refs = hasChunk ? [] : hasBinary ? [{ field: null, record_id: own(params, 'body_binary') }]
    : Object.entries(fileFields).map(([field, record_id]) => ({ field, record_id }));
  const files = refs.map(ref => {
    if (typeof ref.record_id !== 'string' || !ref.record_id) throw new IngredientError('BAD_INPUT',
      `connection.api: ${ref.field === null ? 'body_binary' : `body_file.${ref.field}`} must be a non-empty file_ref string`, {});
    return { field: ref.field, record_id: ref.record_id };
  });
  const tus = tusMetadata(own(params, HTTP_UPLOAD_WIRE_TUS_KEY));
  if (tus !== undefined && (!hasBinary || hasChunk)) {
    throw new IngredientError('BAD_INPUT', 'connection.api: only a binary upload can go by tus', {});
  }
  return { kind: hasChunk ? 'chunked' as const : hasBinary ? 'binary' as const : 'multipart' as const, tus,
    files, max_bytes: hasChunk ? null : resolveUploadMaxBytes(own(params, HTTP_UPLOAD_WIRE_MAX_BYTES_KEY)),
    text_parts: Object.entries(extractDotPrefix(params, 'body')).map(([name, value]) => ({ name, value: value == null ? '' : String(value) })),
    fileFields, hasBinary, hasChunk, chunkTextFields, chunkIsMultipart };
};

/** The engine's marker for an upload by tus (`HttpOneShotUploadSpec.tus`): what to say about the file besides its name. */
const tusMetadata = (marker: unknown): Record<string, string> | undefined => {
  if (marker === undefined) return undefined;
  let metadata: unknown;
  try { metadata = JSON.parse(String(marker)); } catch { /* refused below */ }
  const entries = metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata) ? Object.entries(metadata) : undefined;
  if (entries === undefined || entries.length > TUS_METADATA_MAX
    || entries.some(([name, value]) => !TUS_METADATA_NAME.test(name) || typeof value !== 'string')) {
    throw new IngredientError('BAD_INPUT', 'connection.api: the upload\'s tus metadata must be a few plain names with text values', {});
  }
  return Object.fromEntries(entries) as Record<string, string>;
};

const buildUploadBody = async (
  params: Record<string, unknown>,
  headers: Headers,
  deps: ConnectionApiHandlerDeps,
): Promise<{
  body: Uint8Array;
  contentType: string;
  contentSha256?: string;
} | undefined> => {
  const description = describeConnectionApiUpload(params, headers);
  if (!description) return undefined;
  const { fileFields, hasBinary, hasChunk, chunkTextFields, chunkIsMultipart } = description;
  // D-217 slice 2b-ii — ONE chunk of a staged plaintext. The engine already
  // staged and content-verified the file (slice 0) and fixed the request count
  // (slice 2a); what arrives here is a token plus a range, and the bytes are
  // resolved on THIS side of the wire so they never enter the dispatch input
  // — which the commit gateway persists as `args` and hashes.
  if (hasChunk) {
    if (deps.readUploadChunk === undefined) {
      throw new IngredientError('SERVER_NOT_REACHABLE', 'connection.api: this host cannot read a staged upload chunk — a chunked upload fails closed', {});
    }
    const token = own(params, CHUNKED_UPLOAD_WIRE_TOKEN_KEY);
    if (typeof token !== 'string' || token.length === 0) {
      throw new IngredientError('BAD_INPUT', `connection.api: ${CHUNKED_UPLOAD_WIRE_TOKEN_KEY} must be a non-empty staging token`, {});
    }
    const offset = own(params, CHUNKED_UPLOAD_WIRE_OFFSET_KEY);
    const length = own(params, CHUNKED_UPLOAD_WIRE_LENGTH_KEY);
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
      throw new IngredientError('BAD_INPUT', `connection.api: ${CHUNKED_UPLOAD_WIRE_OFFSET_KEY} must be a non-negative safe integer`, {});
    }
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length <= 0) {
      throw new IngredientError('BAD_INPUT', `connection.api: ${CHUNKED_UPLOAD_WIRE_LENGTH_KEY} must be a positive safe integer`, {});
    }
    // ONE chunk is ONE request body held in memory, so it inherits the
    // one-shot ceiling for exactly the reason D-216 § 4 set it — the 512 MB
    // chunked ceiling bounds the WALK, never a single buffer. A plan that
    // asked for more than this was mis-computed; refuse before the socket.
    if (length > HTTP_UPLOAD_MAX_BYTES_CEILING) {
      throw new IngredientError('BAD_INPUT', `connection.api: a single chunk of ${length} bytes exceeds the ${HTTP_UPLOAD_MAX_BYTES_CEILING}-byte per-request ceiling`, { max_bytes: HTTP_UPLOAD_MAX_BYTES_CEILING });
    }
    const field = own(params, CHUNKED_UPLOAD_WIRE_FIELD_KEY);
    if (field !== undefined && (typeof field !== 'string' || field.trim().length === 0)) {
      throw new IngredientError('BAD_INPUT', `connection.api: ${CHUNKED_UPLOAD_WIRE_FIELD_KEY} must be a non-empty form-field name when present`, {});
    }
    const chunk = await deps.readUploadChunk(token, offset, length);
    // The staging handle refuses a short read (slice 0), but it is a dep here
    // and a dep is whatever the host wired. A truncated chunk is accepted and
    // stored by most targets, so it is worth the one comparison.
    if (chunk.bytes.byteLength !== length) {
      throw new IngredientError('BAD_INPUT', `connection.api: staged chunk returned ${chunk.bytes.byteLength} bytes for a ${length}-byte range`, {});
    }
    // Presence of a field name IS the encoding — set ⇒ one named form part,
    // absent ⇒ the chunk is the raw body. ⚠ The part's filename is the literal
    // `chunk`, NOT the staged record's: a chunk is one slice of a multi-request
    // upload, not a file in its own right, and repeating the owner's filename
    // on every APPEND would disclose it N times for no protocol benefit.
    if (typeof field === 'string') {
      // The declaration's `body.*` ride along as TEXT PARTS — same coercion the
      // one-shot path uses below, so a caption beside a file and a
      // `segment_index` beside a chunk are the same mechanism, not two.
      const chunkParts: MultipartField[] = Object.entries(chunkTextFields)
        .map(([name, value]) => ({ name, value: value == null ? '' : String(value) }));
      const encoded = encodeMultipart(chunkParts, [{
        name: field.trim(),
        filename: 'chunk',
        mime_type: chunk.mime_type,
        bytes: new Uint8Array(chunk.bytes),
      }], makeBoundary());
      return { body: encoded.body, contentType: encoded.content_type };
    }
    return { body: chunk.bytes, contentType: chunk.mime_type };
  }

  if (deps.readFileBytes === undefined) {
    throw new IngredientError('SERVER_NOT_REACHABLE', 'connection.api: this host cannot resolve file_ref bytes — an upload op fails closed', {});
  }

  const maxBytes = description.max_bytes!;
  let total = 0;
  const resolveRef = async (ref: unknown, where: string) => {
    if (typeof ref !== 'string' || ref.length === 0) {
      throw new IngredientError('BAD_INPUT', `connection.api: ${where} must be a non-empty file_ref string`, {});
    }
    const file = await deps.readFileBytes!(ref);
    total += file.bytes.length;
    // Checked AFTER each resolution and BEFORE any socket opens: a truncated
    // body is accepted and stored by most targets, so a partial upload is
    // worse than a refusal.
    if (total > maxBytes) {
      throw new IngredientError('BAD_INPUT', `connection.api: upload exceeds the ${maxBytes}-byte ceiling`, { max_bytes: maxBytes });
    }
    return { ...file, contentSha256: sha256Hex(file.bytes) };
  };

  if (hasBinary) {
    const file = await resolveRef(own(params, 'body_binary'), 'body_binary');
    if (description.tus !== undefined) {
      const metadata = Object.entries({ ...description.tus, filename: file.filename });
      headers.set('Tus-Resumable', '1.0.0');
      headers.set('Upload-Length', String(file.bytes.length));
      headers.set('Upload-Metadata', metadata.map(([name, value]) => `${name} ${bytesToBase64(new TextEncoder().encode(value))}`).join(','));
    }
    return {
      body: new Uint8Array(file.bytes),
      contentType: description.tus !== undefined ? 'application/offset+octet-stream' : file.mime_type,
      contentSha256: file.contentSha256,
    };
  }

  const textParts: MultipartField[] = description.text_parts;
  const files: MultipartFile[] = [];
  for (const [field, ref] of Object.entries(fileFields)) {
    const file = await resolveRef(ref, `body_file.${field}`);
    files.push({
      name: field,
      filename: file.filename,
      mime_type: file.mime_type,
      bytes: new Uint8Array(file.bytes),
    });
  }
  const encoded = encodeMultipart(textParts, files, makeBoundary());
  return {
    body: encoded.body,
    contentType: encoded.content_type,
    contentSha256: sha256Hex(files[0]!.bytes),
  };
};

/** A pack op may LOWER the handler ceiling, never raise it (D-216 § 4). An
 *  absent / malformed / raised value falls back to the ceiling rather than
 *  failing — the authoring validator is where a bad declaration is caught,
 *  and the handler's job is to stay bounded regardless. */
export const resolveUploadMaxBytes = (declared: unknown): number => {
  if (typeof declared !== 'number' || !Number.isFinite(declared) || declared <= 0) {
    return HTTP_UPLOAD_MAX_BYTES_CEILING;
  }
  return Math.min(Math.trunc(declared), HTTP_UPLOAD_MAX_BYTES_CEILING);
};

/** D-216 slice 3 — the request body's true size on the wire.
 *
 *  ⚠ The pre-D-216 telemetry was `TextEncoder().encode(body).byteLength`,
 *  which silently mis-measures a `Uint8Array` (it stringifies it to
 *  "0,255,27,…" and reports that length). An upload is exactly the case
 *  where `bytes_out` matters most, so it gets the real number. */
const bodyByteLength = (body: string | Uint8Array | undefined): number => {
  if (body === undefined) return 0;
  if (typeof body === 'string') return new TextEncoder().encode(body).byteLength;
  return body.byteLength;
};

export const buildConnectionApiBody = (
  params: Record<string, unknown>,
  headers: Headers,
): string | undefined => {
  // body_raw wins when both shapes appear — recipes that need raw
  // bytes (form posts to legacy endpoints, signed payloads with
  // exact-byte hashing) opt out of JSON encoding here.
  if (hasOwn(params, 'body_raw')) {
    const raw = own(params, 'body_raw');
    if (raw == null) return undefined;
    return typeof raw === 'string' ? raw : String(raw);
  }
  const fields = extractDotPrefix(params, 'body');

  // ⛔⛔ A WHOLE-OBJECT `body`, WHICH THIS ADAPTER USED TO READ WITH NOTHING.
  //   76 operations across 20 packs declare `{ key: 'body', type: 'object' }`
  //   with no dotted alternative, 43 of them pairing it with an
  //   `editable_args` entry of `type: 'json'` — an owner-editable payload on the
  //   approval card. Every one of those calls went out with NO BODY, because
  //   this function read `body_raw` or `body.*` and returned `undefined`
  //   otherwise. Eight shipped write recipes were posting empty (a Zuora
  //   billing account, a Cal.com booking, HelpScout replies…).
  //
  //   🔑 It is not 76 authors making one mistake. A free-form payload is the
  //   RIGHT model for the endpoints they wrap — a Zoho CRM record carries
  //   per-tenant custom fields, so enumerating them as `body.*` is not possible
  //   even in principle — and the declaration plus its json editor is coherent.
  //   The runtime simply did not honour it.
  //
  // ⚠ REFUSES rather than picking a winner when it is combined with `body.*` or
  //   with the decimal-integer spec, per this file's own rule: *"a silent
  //   precedence rule is how a caller ships the wrong body and never learns."*
  //   `body_raw` still wins above, which is documented and unchanged.
  if (hasOwn(params, 'body') && own(params, 'body') != null) {
    if (Object.keys(fields).length > 0) {
      throw new IngredientError(
        'BAD_INPUT',
        'connection.api: `body` and `body.<k>` are exclusive — send the whole payload or its fields, not both',
        {},
      );
    }
    if (own(params, '__rc_json_decimal_integer_fields') !== undefined) {
      throw new IngredientError(
        'BAD_INPUT',
        'connection.api: exact decimal-integer serialization names `body.<k>` fields and cannot apply to a whole-object `body`',
        {},
      );
    }
    const value = own(params, 'body');
    // A string body is sent verbatim, matching `body_raw` and the `http`
    // adapter's own `buildBody`; anything else is JSON.
    if (typeof value === 'string') return value;
    if (!hasContentTypeHeader(headers)) headers.set('Content-Type', 'application/json');
    return JSON.stringify(value);
  }

  if (Object.keys(fields).length === 0) return undefined;
  const contentType = headers.get('Content-Type')
    ?.split(';', 1)[0]
    ?.trim()
    .toLowerCase();
  const decimalIntegerSpec = own(params, '__rc_json_decimal_integer_fields');
  if (decimalIntegerSpec !== undefined
    && contentType !== undefined
    && !isJsonMediaType(contentType)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      'connection.api: exact decimal-integer request serialization requires application/json',
      { content_type: contentType },
    );
  }
  if (contentType === 'application/x-www-form-urlencoded') {
    const form = new URLSearchParams();
    const appendScalar = (key: string, value: unknown): void => {
      if (typeof value !== 'string'
        && typeof value !== 'number'
        && typeof value !== 'boolean') {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.api: form body field '${key}' must be a string, number, boolean, or array of those scalars`,
          { field: key, content_type: contentType },
        );
      }
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.api: form body field '${key}' must be finite`,
          { field: key, content_type: contentType },
        );
      }
      form.append(key, String(value));
    };
    for (const [key, value] of Object.entries(fields)) {
      if (Array.isArray(value)) {
        for (const item of value) appendScalar(key, item);
      } else {
        appendScalar(key, value);
      }
    }
    return form.toString();
  }
  if (!hasContentTypeHeader(headers)) {
    headers.set('Content-Type', 'application/json');
  }
  // A form body above keeps its names as they are (`Parameter1.Name` is one form field); a JSON
  // body nests them.
  const body = nestJsonBodyFields(fields);
  if (decimalIntegerSpec !== undefined) {
    return stringifyJsonBodyWithDecimalIntegers(
      body,
      decimalIntegerSpec,
    );
  }
  return JSON.stringify(body);
};

const hasContentTypeHeader = (headers: Headers): boolean =>
  // `Headers.has()` is case-insensitive per HTTP spec — both
  // `Content-Type` and `content-type` resolve to the same slot.
  headers.has('Content-Type');

const authTypeOf = (auth: ConnectionAuth): string => {
  const raw = (auth as { type?: unknown }).type;
  return typeof raw === 'string' ? raw : String(raw);
};

const requireAuthString = (
  auth: ConnectionAuth,
  field: string,
): string => {
  const value = (auth as unknown as Record<string, unknown>)[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: auth.${field} is required for auth.type='${authTypeOf(auth)}'`,
      { auth_type: authTypeOf(auth), field },
    );
  }
  return value;
};

/** Final credential-use gate for restored/legacy rows. Enrollment validation
 * prevents new unsafe endpoints, but token exchange must remain authoritative
 * even when auth material came from an older database or an internal caller. */
const requireOAuthTokenEndpoint = (
  auth: ConnectionAuth,
  operation: 'OAuth2 refresh' | 'OAuth2 client-credentials exchange',
): string => {
  const endpoint = requireAuthString(auth, 'token_endpoint');
  if (!isValidOAuthEndpointUrl(endpoint)) {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      `${operation} refused: auth.token_endpoint must be a complete HTTPS URL with no embedded username or password and no URL fragment`,
      { cause: 'unsafe_token_endpoint' },
    );
  }
  return currentConnectionAddress('sign-in', endpoint.trim());
};

const requireAuthNameString = (
  auth: ConnectionAuth,
  field: string,
): string => {
  const value = requireAuthString(auth, field);
  if (PROTOTYPE_SENSITIVE_KEYS.has(value)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: auth.${field} cannot be a reserved object key`,
      { auth_type: authTypeOf(auth), field },
    );
  }
  return value;
};

/** Read the binding's `auth_body_fields` opt-in off the engine-owned wire key.
 *
 *  ⚠ Absent for every operation that did not opt in — which is every operation
 *  authored before this existed, so the default has to be "inject nothing".
 *  A malformed value is treated the same way rather than throwing: the key is
 *  engine-written, so a bad one is a bug on our side, and failing every call on
 *  a connection because of it would be a worse outcome than the operation
 *  behaving as it did before the opt-in existed. A record that actually needs
 *  the credential still fails loudly at the vendor. */
const parseAuthBodyFields = (params: Record<string, unknown>): readonly string[] => {
  const raw = own(params, HTTP_AUTH_BODY_FIELDS_WIRE_KEY);
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  } catch {
    return [];
  }
};

/** Object keys a body-field credential must never be written to. Same set the
 *  contract enforces on `field_name` at enrollment — repeated at the ASSIGNMENT
 *  site because this is where `obj[name] = value` actually happens, and the
 *  requested names arrive from a manifest rather than from the validated auth
 *  record. Enrollment validation alone would leave the dangerous operation
 *  guarded only by something that ran somewhere else, earlier. */
const BODY_FIELD_RESERVED_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/** Write the operation's requested credentials into its JSON request body and
 *  return the re-serialized body.
 *
 *  ⚠ An absent body becomes `{}`. A vendor whose credential rides the body
 *  requires a body, and a POST with no other arguments legitimately has none
 *  yet — Plaid's `/item/get` is exactly `{"access_token": …}`. Refusing here
 *  would make the no-argument case unreachable.
 *
 *  ⛔ Fails on anything it cannot inject into HONESTLY: a non-JSON content
 *  type (form-encoded and multipart have their own encodings and are a
 *  deliberate future widening, not something to guess at), a body that parses
 *  to an array or a scalar, an unparseable body, or a requested name this
 *  connection does not carry. */
const applyBodyFieldAuth = (
  entries: ReadonlyArray<{ field_name: string; value: string }>,
  wanted: readonly string[],
  headers: Headers,
  req: { method: string; body?: string | undefined },
): string => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: body-field auth cannot be sent on a ${method} request — `
        + 'the operation declares auth_body_fields but carries no body',
      { auth_type: 'body_field', method },
    );
  }
  const contentType = headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  // The same JSON media-type rule as response decoding: a JSON:API vendor
  // pins `application/vnd.api+json` on the request too, and its body is JSON.
  if (contentType !== undefined && !isJsonMediaType(contentType)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      // ⚠ Deliberately NOT worded like the parse failure below. The two are
      // different problems with different fixes — a mislabelled body vs a
      // malformed one — and a shared phrasing made a test that meant to check
      // this one pass on the other.
      `connection.api: body-field auth needs a JSON content type (got '${contentType}')`,
      { auth_type: 'body_field', content_type: contentType },
    );
  }
  let parsed: unknown;
  if (req.body === undefined || req.body.trim() === '') {
    parsed = {};
  } else {
    try {
      parsed = JSON.parse(req.body);
    } catch {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        'connection.api: body-field auth requires a JSON request body — the composed body did not parse',
        { auth_type: 'body_field' },
      );
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      'connection.api: body-field auth requires a JSON OBJECT request body '
        + `(got ${Array.isArray(parsed) ? 'an array' : typeof parsed})`,
      { auth_type: 'body_field' },
    );
  }
  const byName = new Map(entries.map((e) => [e.field_name, e.value]));
  const body = parsed as Record<string, unknown>;
  for (const name of wanted) {
    if (BODY_FIELD_RESERVED_KEYS.has(name)) {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.api: auth_body_fields cannot name the reserved object key '${name}'`,
        { auth_type: 'body_field' },
      );
    }
    const value = byName.get(name);
    if (value === undefined) {
      // ⚠ Named but absent FAILS. Skipping would send the request with the
      // credential missing, and the vendor's reply ("invalid credentials")
      // would send the owner to re-check a key that was never wrong.
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.api: this operation needs the body credential '${name}', which this `
          + 'connection does not carry — re-enroll it with that field',
        { auth_type: 'body_field', field_name: name },
      );
    }
    body[name] = value;
  }
  return JSON.stringify(body);
};

/** ⚠ `method` and `body` were added for request signing and are unused by every
 *  other member. They were already in scope at the call site — the block above
 *  it builds all four — so this is a widened parameter list rather than the
 *  restructure a signing scheme usually forces.
 *
 *  ⛔ **RETURNS THE BODY TO SEND, and the wrapper object is load-bearing.**
 *  `body_field` is the first member that rewrites the request body, so this can
 *  no longer be `void`. Returning a bare `string | undefined` would have been
 *  the obvious signature and is a trap: `return;` typechecks against it and
 *  means "send no body", so any case left un-updated would silently DROP the
 *  request body instead of failing. Wrapping it makes every bare `return;` a
 *  compile error, which is what forced each case below to say what it sends. */
/** D-322 §24 — shared injection for owner read checks and normal API dispatch. */
export const injectConnectionApiAuth = (
  auth: ConnectionAuth,
  headers: Headers,
  url: URL,
  req: {
    method: string;
    body?: string | undefined;
    nowMs: number;
    /** Names from the binding's `auth_body_fields` (via the engine-owned
     *  `__rc_auth_body_fields` wire key). Empty for every operation that did
     *  not opt in — which is every operation authored before this existed. */
    authBodyFields?: readonly string[] | undefined;
  },
): { readonly body: string | undefined } => {
  if (auth.type === 'oauth2_refresh' && auth.permission_cleanup_pending) {
    throw new Error('Finish the saved permission cleanup before using this connection.');
  }
  switch (auth.type) {
    case 'managed_oauth':
      // The server's broker port applies auth. Never send an unauthenticated native request.
      return { body: req.body };
    case 'none':
      return { body: req.body };
    case 'bearer':
      headers.set('Authorization', `Bearer ${requireAuthString(auth, 'token')}`);
      return { body: req.body };
    case 'basic': {
      // btoa is global in Node 18+ and every browser. ASCII-only
      // by spec; non-ASCII passwords would already break the
      // RFC 7617 base64 contract before reaching this layer.
      const b64 = btoa(
        `${requireAuthString(auth, 'username')}:${requireAuthString(auth, 'password')}`,
      );
      headers.set('Authorization', `Basic ${b64}`);
      return { body: req.body };
    }
    case 'header': {
      const res = validateHeaderAuthEntries(auth.headers);
      if (!res.ok) {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.api: auth.headers ${describeHeaderAuthIssue(res.issue)}`,
          { auth_type: 'header' },
        );
      }
      for (const h of res.entries) headers.set(h.header_name, h.value);
      return { body: req.body };
    }
    case 'query':
      url.searchParams.set(requireAuthNameString(auth, 'param_name'), requireAuthString(auth, 'value'));
      return { body: req.body };
    case 'oauth2_refresh':
    case 'oauth2_client_credentials':
      if (
        typeof auth.current_access_token !== 'string' ||
        auth.current_access_token.trim() === ''
      ) {
        throw new IngredientError(
          'OAUTH_EXPIRED',
          'OAuth2 access token has not been acquired yet — refresh flow did not run or failed silently',
          { auth_type: auth.type },
        );
      }
      if (auth.type === 'oauth2_client_credentials' && auth.token_header !== undefined) {
        headers.set(auth.token_header, auth.current_access_token);
      } else {
        headers.set('Authorization', `Bearer ${auth.current_access_token}`);
      }
      return { body: req.body };
    // D-218 — the `accessJwt` an AT Protocol session exchange produced. Sent as
    // an ordinary bearer, because that is what the protocol asks for.
    //
    // ⚠ **Slice 0 has no exchange yet, so this is the ONLY behaviour it can
    // have and it must FAIL rather than send nothing.** A row enrolls, no
    // session has been minted, and every dispatch stops here with an actionable
    // code. Slice 1 makes the absent-token case reachable-and-fixable by
    // performing the exchange; slice 2 makes an EXPIRED one recoverable by
    // reacting to the 401 that a stale token earns.
    case 'atproto_session':
      if (
        typeof auth.current_access_token !== 'string' ||
        auth.current_access_token.trim() === ''
      ) {
        throw new IngredientError(
          'OAUTH_EXPIRED',
          'AT Protocol session has not been established yet — no accessJwt has been exchanged for this connection',
          { auth_type: auth.type },
        );
      }
      headers.set('Authorization', `Bearer ${auth.current_access_token}`);
      return { body: req.body };
    /** The first member whose credential is COMPUTED. Everything the signature
     *  covers — the final query string, the body — is settled by the time this
     *  runs, which is why the call sits last in the dispatch.
     *
     *  ⛔ `applyRequestSignature` MUTATES `url` and is idempotent by
     *  construction (it strips prior signing material before recomputing). That
     *  matters because this function is not guaranteed to run once per request:
     *  the 401 re-auth path below calls it a second time on the same `url`. */
    case 'request_signature': {
      const signed = applyRequestSignature(
        auth,
        { method: req.method, url, body: req.body },
        req.nowMs,
      );
      for (const [name, value] of Object.entries(signed)) headers.set(name, value);
      return { body: req.body };
    }
    /** The first member that writes to the request BODY rather than a header or
     *  the query string — the whole reason this function returns a body.
     *
     *  ⛔ INJECTS ONLY WHAT THE OPERATION ASKED FOR. `req.authBodyFields` comes
     *  from the binding's `auth_body_fields` via an engine-owned wire key, so a
     *  recipe cannot name a credential or choose the key it lands in. An
     *  operation that named none gets its body back untouched — necessary
     *  because a vendor that rejects unknown body keys (Plaid answers
     *  `UNKNOWN_FIELDS`) would fail every call that does not take the
     *  credential.
     *
     *  ⛔ EVERY UNEXPECTED SHAPE FAILS THE CALL. A non-JSON body, an array, a
     *  scalar, an unparseable string, a name this record does not carry — each
     *  one throws rather than sending the request with the credential quietly
     *  absent. That matters more than it looks: a request missing its
     *  credential earns the vendor's ordinary auth error, which points the
     *  owner at a key that is not the problem.
     *
     *  ⚠ Idempotent by construction (re-parse, then set), so the 401 re-auth
     *  path calling this a second time on the same request is harmless. */
    case 'body_field': {
      const res = validateBodyFieldAuthEntries(auth.fields);
      if (!res.ok) {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.api: auth.fields ${describeBodyFieldAuthIssue(res.issue)}`,
          { auth_type: 'body_field' },
        );
      }
      const wanted = req.authBodyFields ?? [];
      if (wanted.length === 0) return { body: req.body };
      return { body: applyBodyFieldAuth(res.entries, wanted, headers, req) };
    }
  }
  throw new IngredientError(
    'INGREDIENT_OUTPUT_VALIDATION_FAILED',
    `connection.api: unsupported auth.type '${authTypeOf(auth)}'`,
    { auth_type: authTypeOf(auth) },
  );
};

/** What an app says when it refuses a call fits in this many characters, read from at most this much of its answer. */
const REFUSAL_REASON_MAX_CHARS = 300;
const REFUSAL_BODY_MAX_BYTES = 64 * 1024;

/** What stands at the end of a path in an answer, or undefined where the answer does not go that far. */
const within = (body: unknown, ...path: ReadonlyArray<string | number>): unknown =>
  path.reduce<unknown>((at, step) => (Array.isArray(at) || isRecord(at) ? (at as Record<string | number, unknown>)[step] : undefined), body);

/** The sentence in a refusal's body, wherever the app keeps it: `message` (n8n, HubSpot, GitHub), `error.message` (Google,
 *  Stripe), a list of errors (Salesforce), errors by field (Shopify), `description` (Telegram), `detail` (RFC 9457), a
 *  `Detail` in a `Fault` (QuickBooks), one for each record that was sent (Xero), or plain text. */
const refusalWords = (body: unknown): string | undefined => {
  if (typeof body === 'string') return body;
  if (Array.isArray(body)) return refusalWords(body[0]);
  if (!isRecord(body)) return undefined;
  // Help Scout gives the reason under the outer message, sometimes with the field it refused.
  const first = within(body, '_embedded', 'errors', 0);
  if (isRecord(first) && typeof first.message === 'string' && first.message.trim()) {
    return [body.message, first.path, first.message].filter(part => typeof part === 'string' && part.trim()).join(': ');
  }
  const { error, errors } = body;
  const [field, wrong] = isRecord(errors) ? Object.entries(errors)[0] ?? [] : [];
  const fieldWords = refusalWords(wrong);
  // QuickBooks' `Message` and Xero's outer one only name the kind of error. Its `Detail` ends in " : null" where it has no more to say.
  const detail = within(body, 'Fault', 'Error', 0, 'Detail');
  const found = [typeof detail === 'string' ? detail.replace(/\s*:\s*null$/u, '') : undefined, within(body, 'Fault', 'Error', 0, 'Message'),
    within(body, 'Elements', 0, 'ValidationErrors', 0, 'Message'),
    within(body, 'error_details', 'message'),
    isRecord(error) ? error.message : within(error, 0, 'message'), body.message, body.error_description, body.description, body.detail,
    fieldWords !== undefined ? `${field}: ${fieldWords}` : isRecord(errors) ? undefined : refusalWords(errors),
    body.title, body.msg, error, body.Detail, body.Message];
  return found.find((text): text is string => typeof text === 'string' && text.trim().length > 0);
};

/** What an app answered with a refusal, parsed, or undefined for a web page and for what cannot be read. Read inside the
 *  call's own time limit. */
const refusalBody = async (response: Response): Promise<unknown> => {
  const type = response.headers.get('content-type') ?? '';
  if (!/json|text\/plain/iu.test(type)) return undefined;
  try {
    const { text } = await readBoundedResponseText(response, REFUSAL_BODY_MAX_BYTES);
    return /json/iu.test(type) ? JSON.parse(text) as unknown : text;
  } catch {
    return undefined;
  }
};

/** The app's own reason for refusing a call, on one line, or undefined when it gave none a person could use.
 *
 *  ⛔ WITHOUT IT NOBODY CAN ACT ON A REFUSAL. n8n answers *"Cannot delete a published workflow. Unpublish it before
 *  deleting."*; the owner and their AI read "n8n returned 409 Conflict". Never a web page, and never the call's own
 *  credentials. A body that cannot be read leaves the refusal as it was.
 *  ⚠ Model-facing (chat-prompt log): the app's words, as any result of its is. */
const refusalReason = (body: unknown, statusText: string, auth: ConnectionAuth): string | undefined => {
  const words = refusalWords(body);
  if (words === undefined) return undefined;
  // Blanked before the cut, or a credential across the cut would leave its first half.
  const line = hideValues(words, connectionAuthSecrets(auth)).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  const chars = [...line];
  // "404 Not Found: Not Found" says it twice.
  return line === '' || line.toLowerCase() === statusText.toLowerCase() ? undefined
    : chars.length <= REFUSAL_REASON_MAX_CHARS ? line : `${chars.slice(0, REFUSAL_REASON_MAX_CHARS - 1).join('')}…`;
};

/** Map an HTTP response to the right error code per spec § 4.1
 *  + the existing executeHTTP convention (D-040). For write-tier
 *  calls, 5xx becomes `ACTION_DELIVERY_UNCERTAIN` because the
 *  server may have committed before the ack failed; the user must
 *  verify in-system before retrying. */
const classifyHttpError = async (
  response: Response,
  slug: string,
  isWrite: boolean,
  auth: ConnectionAuth,
  redirected: boolean,
  now: number,
): Promise<void> => {
  if (response.ok) return;
  const status = response.status;
  // `refused`: the app answered this request and said no, so nothing was done. Not a 408 (the request did not arrive
  // whole), nor an answer behind a redirect (a POST may have done its work and sent the reader to a page that is gone).
  const refused = status >= 400 && status < 500 && status !== 408 && !redirected ? { refused: true } : {};
  const body = status < 500 ? await refusalBody(response) : undefined;
  const said = refusalReason(body, response.statusText, auth);
  const returned = `${slug} returned ${[status, response.statusText].filter(Boolean).join(' ')}${said !== undefined ? `: ${said}` : ''}`;
  // Before the sign-in is blamed: a reached limit is a 403 at Google, Salesforce and GitHub.
  const limit = status < 500 ? vendorLimit(status, response.headers, body, now) : undefined;
  if (limit !== undefined) throw limitReached(returned, limit, { status, ...refused });
  if (status === 401 || status === 403) {
    throw new IngredientError('OAUTH_EXPIRED', returned, { status, ...refused });
  }
  if (status === 404) {
    throw new IngredientError('API_NOT_FOUND', returned, { status, ...refused });
  }
  if (status >= 500) {
    if (isWrite) {
      throw new IngredientError(
        'ACTION_DELIVERY_UNCERTAIN',
        `Write to ${slug} returned ${status} ${response.statusText} — server error after request dispatch, outcome cannot be confirmed, please verify state in the target system before retrying`,
        { status, cause: 'server_5xx' },
      );
    }
    const wait = waitAsked(response.headers, undefined, now);
    throw new IngredientError(
      'NETWORK_ERROR',
      `${slug} server error: ${status} ${response.statusText}${wait === undefined ? '' : `. It asks to try again in ${waitWords(wait)}.`}`,
      { status, ...(wait === undefined ? {} : { retry_after_ms: wait }) },
    );
  }
  throw new IngredientError('NETWORK_ERROR', returned, { status, ...refused });
};

/** Quote only plain JSON integer literals that JavaScript cannot represent
 * exactly. This is deliberately a lexical pass followed by the native parser:
 * strings (including escaped quotes and digits) are copied byte-for-byte,
 * fractions/exponents keep number semantics, and malformed JSON still fails in
 * `JSON.parse`. The transformed unsafe integer becomes its exact decimal text. */
const stringifyUnsafeJsonIntegers = (json: string): string => {
  let out = '';
  let index = 0;
  while (index < json.length) {
    const char = json[index]!;
    if (char === '"') {
      const start = index++;
      while (index < json.length) {
        if (json[index] === '\\') {
          index += 2;
          continue;
        }
        if (json[index++] === '"') break;
      }
      out += json.slice(start, index);
      continue;
    }
    if (char === '-' || (char >= '0' && char <= '9')) {
      const start = index;
      if (json[index] === '-') index += 1;
      if (json[index] === '0') {
        index += 1;
      } else {
        while (index < json.length && json[index]! >= '0' && json[index]! <= '9') index += 1;
      }
      let integerLiteral = true;
      if (json[index] === '.') {
        integerLiteral = false;
        index += 1;
        while (index < json.length && json[index]! >= '0' && json[index]! <= '9') index += 1;
      }
      if (json[index] === 'e' || json[index] === 'E') {
        integerLiteral = false;
        index += 1;
        if (json[index] === '+' || json[index] === '-') index += 1;
        while (index < json.length && json[index]! >= '0' && json[index]! <= '9') index += 1;
      }
      const token = json.slice(start, index);
      if (integerLiteral) {
        try {
          const value = BigInt(token);
          if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
            out += JSON.stringify(token);
            continue;
          }
        } catch {
          // The native JSON parser below owns malformed-token classification.
        }
      }
      out += token;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
};

/** RFC 6839 — a JSON media type is `application/json`, `text/json`, or any
 *  `application/<name>+json` structured-syntax suffix. Parameters
 *  (`; charset=utf-8`) are ignored; `application/jsonp` and `text/plain` are
 *  not JSON. */
export const isJsonMediaType = (contentType: string): boolean => {
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'application/json'
    || mediaType === 'text/json'
    || /^application\/[a-z0-9!#$&^_.-]+\+json$/.test(mediaType);
};

/** RFC 9110 §15.3.5 / §15.3.6 — a 204 (No Content) or 205 (Reset Content) carries no content, whatever its
 *  content type says, so its body is never parsed: its value is the empty text (`''`), as for a 204 naming no
 *  content type. ⛔ Parsed, a vendor sending `Content-Type: application/json` with its 204 failed as malformed JSON:
 *  a call that succeeded read as one that failed, and a read whose "no such record" is a 204 (Zoho CRM's) could
 *  never be read as gone. */
const NO_CONTENT_STATUSES: ReadonlySet<number> = new Set([204, 205]);

const parseResponseBody = async (
  response: Response,
  slug: string,
  stringifyUnsafeIntegers: boolean,
): Promise<{ readonly value: unknown; readonly byteLength: number }> => {
  const contentType = response.headers.get('content-type') ?? '';
  let text: string;
  let byteLength: number;
  ({ text, byteLength } = await readBoundedResponseText(response));
  if (isJsonMediaType(contentType) && !NO_CONTENT_STATUSES.has(response.status)) {
    try {
      const value = JSON.parse(
        stringifyUnsafeIntegers ? stringifyUnsafeJsonIntegers(text) : text,
      ) as unknown;
      return { value, byteLength };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new IngredientError(
        'NETWORK_ERROR',
        `${slug} returned malformed JSON`,
        { response_body_failure: 'malformed_json' },
      );
    }
  }
  return { value: text, byteLength };
};

const responseHeadersToObject = (
  headers: Headers,
): Record<string, string> => {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => { out[key] = value; });
  return out;
};

/** SMB-finance slice 3 (storage-gdrive `file.download`) — ceiling on a
 *  captured response body. A downloaded document is small; a runaway / wrong
 *  endpoint must fail loud rather than buffer an unbounded body into memory.
 *  Mirrors the CLI `output_capture` 64 MiB cap. */
const RESPONSE_CAPTURE_MAX_BYTES = 64 * 1024 * 1024;
const CREDENTIAL_RESPONSE_MAX_BYTES = 1024 * 1024;

interface CredentialJsonRequest {
  readonly label: string;
  readonly endpoint: string;
  readonly origin: string;
  readonly init: Omit<RequestInit, 'signal'>;
  readonly fetchImpl: typeof fetch;
  readonly details?: Readonly<Record<string, unknown>>;
}

/**
 * Credential exchanges run before the ordinary operation request, so the
 * operation's AbortController cannot protect them. Give the exchange its own
 * end-to-end deadline (including redirects and response streaming), bound its
 * JSON body, and release every response on all exits.
 */
const fetchCredentialJson = async <T>({
  label,
  endpoint,
  origin,
  init,
  fetchImpl,
  details = {},
}: CredentialJsonRequest): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTION_API_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchOriginPinned(fetchImpl, endpoint, {
      ...init,
      signal: controller.signal,
    }, origin);
  } catch (e) {
    clearTimeout(timer);
    // A host handoff refusal is not a failed credential or network probe.
    if (e instanceof IngredientError && e.code === 'run_killed') throw e;
    if (e instanceof CrossOriginRedirectError) {
      throw new IngredientError(
        'TOKEN_REFRESH_FAILED',
        `${label} refused: ${e.message} — credentials not sent to the redirect target`,
        { ...details, cause: 'cross_origin_redirect' },
      );
    }
    const isAbort = (e as Error).name === 'AbortError';
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      isAbort
        ? `${label} timed out after ${CONNECTION_API_TIMEOUT_MS}ms`
        : `${label} failed while contacting the service`,
      { ...details, cause: isAbort ? 'timeout' : 'network' },
    );
  }

  try {
    if (!response.ok) {
      // Keep only recognized protocol codes. Provider descriptions and error
      // bodies can contain credentials and never belong in an owner alert.
      let oauthError: string | undefined;
      try {
        const { text } = await readBoundedResponseText(response, CREDENTIAL_RESPONSE_MAX_BYTES);
        const parsed: unknown = JSON.parse(text);
        const code = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>).error : undefined;
        if (typeof code === 'string' && ['invalid_grant', 'invalid_client', 'unauthorized_client', 'access_denied',
          'invalid_scope', 'invalid_request', 'unsupported_grant_type', 'temporarily_unavailable', 'server_error'].includes(code)) oauthError = code;
      } catch { /* HTTP status remains useful when the bounded body is unavailable. */ }
      throw new IngredientError(
        'TOKEN_REFRESH_FAILED',
        `${label} returned ${response.status}`,
        { ...details, status: response.status, ...(oauthError ? { oauth_error: oauthError } : {}) },
      );
    }

    let text: string;
    try {
      ({ text } = await readBoundedResponseText(response, CREDENTIAL_RESPONSE_MAX_BYTES));
    } catch (e) {
      if (e instanceof ResponseBodyTooLargeError) {
        throw new IngredientError(
          'TOKEN_REFRESH_FAILED',
          `${label} response exceeded the ${e.maxBytes}-byte body limit`,
          { ...details, cause: 'response_too_large', max_bytes: e.maxBytes },
        );
      }
      const isAbort = (e as Error).name === 'AbortError';
      throw new IngredientError(
        'TOKEN_REFRESH_FAILED',
        isAbort
          ? `${label} timed out after ${CONNECTION_API_TIMEOUT_MS}ms while reading the response`
          : `${label} response failed while reading the response`,
        { ...details, cause: isAbort ? 'timeout' : 'response_body' },
      );
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new IngredientError(
        'TOKEN_REFRESH_FAILED',
        `${label} returned malformed JSON`,
        { ...details, cause: 'malformed_json' },
      );
    }
  } finally {
    discardResponseBody(response);
    clearTimeout(timer);
  }
};

/** Portable Uint8Array → base64 (the codebase avoids Node `Buffer` for
 *  portability — `btoa` is global in Node 18+ and every browser). Chunked
 *  `fromCharCode` so a large body never blows the argument-spread stack. */
const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

/** Pull a display filename from a `Content-Disposition` header. Prefers the
 *  RFC 5987 `filename*=UTF-8''…` form (percent-decoded), then the plain
 *  `filename="…"` / `filename=…` form. Returns `null` when absent/unparseable
 *  — the caller falls back to the binding's filename source. */
const filenameFromContentDisposition = (header: string | null): string | null => {
  if (!header) return null;
  const ext = /filename\*\s*=\s*[^']*''([^;]+)/i.exec(header);
  if (ext && ext[1]) {
    try {
      return decodeURIComponent(ext[1].trim());
    } catch {
      /* fall through to the plain form */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  if (plain && plain[1]) return plain[1].trim();
  return null;
};

const mapOutput = (
  data: unknown,
  outputMapping: Record<string, string>,
  fallback?: Record<string, string>,
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [responsePath, fieldName] of Object.entries(outputMapping)) {
    if (PROTOTYPE_SENSITIVE_KEYS.has(fieldName)) continue;
    result[fieldName] = walkPath(data, responsePath);
  }
  if (fallback) {
    for (const [responsePath, fieldName] of Object.entries(fallback)) {
      if (PROTOTYPE_SENSITIVE_KEYS.has(fieldName)) continue;
      if (result[fieldName] === undefined) {
        result[fieldName] = walkPath(data, responsePath);
      }
    }
  }
  return result;
};

/** Read `record.config_json.base_url` — the per-record API root.
 *  Throws `INGREDIENT_OUTPUT_VALIDATION_FAILED` when missing or
 *  malformed; the connection should never have been enrolled
 *  without a base_url, but a corrupted row would otherwise surface
 *  a confusing URL parse error instead of an actionable diagnostic. */
const readBaseUrl = (row: ConnectionRow): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.config_json);
  } catch {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: malformed config_json for connection '${row.name}'`,
      { name: row.name },
    );
  }
  const config = parsed as Record<string, unknown> | null;
  const base = config?.base_url;
  if (typeof base !== 'string' || base.trim() === '') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: connection '${row.name}' has no base_url in config (re-enroll in Settings → Connections)`,
      { name: row.name },
    );
  }
  return currentConnectionAddress('service', base);
};

interface OAuth2TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  instance_url?: unknown;
  api_domain?: unknown;
  scope?: unknown;
}

// Keep both attempts in the same flight. A lost answer could mean the issuer
// already rotated the credential. Only an explicit refusal permits a retry.
async function refreshGrant(request: CredentialJsonRequest, now: () => number): Promise<OAuth2TokenResponse> {
  try {
    return await fetchCredentialJson<OAuth2TokenResponse>(request);
  } catch (error) {
    const details = error instanceof IngredientError ? error.details : undefined;
    if ((details?.status !== 400 && details?.status !== 401) || !details.oauth_error
      || details.oauth_error === 'server_error' || details.oauth_error === 'temporarily_unavailable') throw error;
    const endpoint = previousHubSpotTokenAddress(request.endpoint, now());
    if (!endpoint) throw error;
    return fetchCredentialJson<OAuth2TokenResponse>({ ...request, endpoint, origin: new URL(endpoint).origin,
      details: { token_endpoint: endpoint } });
  }
}
// Untagged credentials share an exchange only within their transport. A
// server-issued native family also shares across transports in this process.
const oauthRefreshFlights = new WeakMap<typeof fetch, Map<string, Promise<OAuth2TokenResponse>>>();
const nativeTokenFlights = new Map<string, Promise<OAuth2TokenResponse>>();

/** Exchange an OAuth2 client id + secret for a short-lived bearer token.
 *  This is adapter-internal credential bootstrap: recipe operations can never
 *  invoke the token endpoint or observe the client secret. The request uses
 *  the standard form-encoded client-credentials grant, supported by Airbyte's
 *  public token endpoint as well as conventional OAuth issuers. */
export const exchangeOAuth2ClientCredentials = async (
  auth: Extract<ConnectionAuth, { type: 'oauth2_client_credentials' }>,
  fetchImpl: typeof fetch,
  now: () => number,
  ask: Readonly<Record<string, string>> = {},
): Promise<ConnectionAuth> => {
  const clientId = requireAuthString(auth, 'client_id');
  const clientSecret = requireAuthString(auth, 'client_secret');
  const tokenEndpoint = requireOAuthTokenEndpoint(auth, 'OAuth2 client-credentials exchange');
  const body = new URLSearchParams({ grant_type: 'client_credentials', ...ask });
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  const tokenAuthStyle = auth.token_auth_style ?? 'body';
  if (tokenAuthStyle === 'basic') {
    headers.Authorization =
      `Basic ${bytesToBase64(new TextEncoder().encode(`${clientId}:${clientSecret}`))}`;
  } else {
    body.set('client_id', clientId);
    body.set('client_secret', clientSecret);
  }
  if (auth.scope !== undefined) {
    const scope = auth.scope.trim();
    if (scope.length === 0) {
      throw new IngredientError(
        'TOKEN_REFRESH_FAILED',
        'OAuth2 client-credentials exchange: auth.scope must be non-empty when present',
      );
    }
    body.set('scope', scope);
  }

  const tokenOrigin = new URL(tokenEndpoint).origin;
  const data = await fetchCredentialJson<OAuth2TokenResponse>({
    label: 'OAuth2 client-credentials exchange',
    endpoint: tokenEndpoint,
    origin: tokenOrigin,
    fetchImpl,
    init: {
      method: 'POST',
      headers,
      body: body.toString(),
    },
    details: { token_endpoint: tokenEndpoint },
  });
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      'OAuth2 client-credentials exchange returned a non-object token response',
    );
  }
  if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      'OAuth2 client-credentials exchange response missing access_token',
    );
  }
  if (data.token_type !== undefined
    && (typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer')) {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      `OAuth2 client-credentials exchange returned unsupported token_type '${data.token_type}'`,
    );
  }
  const expiresIn = data.expires_in;
  const hasUsableExpiry = typeof expiresIn === 'number'
    && Number.isFinite(expiresIn)
    && expiresIn > 0;
  return {
    type: 'oauth2_client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
    token_endpoint: tokenEndpoint,
    ...(auth.token_auth_style !== undefined ? { token_auth_style: auth.token_auth_style } : {}),
    ...(auth.scope !== undefined ? { scope: auth.scope } : {}),
    ...(auth.token_header !== undefined ? { token_header: auth.token_header } : {}),
    current_access_token: data.access_token,
    ...(hasUsableExpiry ? { expires_at: now() + expiresIn * 1_000 } : {}),
  };
};

/** Exchange a refresh token for a fresh access token via the
 *  enrolled `token_endpoint`. POST form-urlencoded per OAuth2 RFC
 *  6749 § 6. Failures map to `TOKEN_REFRESH_FAILED` so the user
 *  surface points to "reconnect the account" rather than the
 *  generic NETWORK_ERROR.
 *
 *  Exported for D-129 P2 — the housekeeping reconciliation harness
 *  reuses the exact same refresh dance from outside the api handler
 *  so re-implementing the OAuth2 grant flow in two places stays
 *  avoided. The harness builds its own persist callback (the
 *  connection-store upsert with re-encoded `auth_ciphertext`). */
export interface OAuth2RefreshResult {
  auth: ConnectionAuth;
  runtime_base: VendorOAuthRuntimeBaseResolution;
  /** Only an explicit, well-formed token-response scope is grant evidence. */
  granted_scopes?: readonly string[];
}

/** Refresh with the provider response metadata retained. Callers that own the
 * connection row use this form so a Salesforce/Pipedrive tenant-origin change
 * can be persisted atomically beside a rotated credential. */
export const refreshOAuth2WithMetadata = async (
  auth: Extract<ConnectionAuth, { type: 'oauth2_refresh' }>,
  fetchImpl: typeof fetch,
  now: () => number,
  provider?: ConnectionVendorProvider | null,
): Promise<OAuth2RefreshResult> => {
  if (auth.permission_cleanup_pending) throw new Error('Finish the saved permission cleanup before renewing this connection.');
  const refreshToken = requireAuthString(auth, 'refresh_token');
  const clientId = requireAuthString(auth, 'client_id');
  const tokenEndpoint = requireOAuthTokenEndpoint(auth, 'OAuth2 refresh');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const tokenAuthStyle = auth.token_auth_style ?? 'body';
  if (auth.client_secret && tokenAuthStyle === 'basic') {
    headers.Authorization =
      `Basic ${bytesToBase64(new TextEncoder().encode(`${clientId}:${auth.client_secret}`))}`;
  } else {
    body.set('client_id', clientId);
    if (auth.client_secret) {
      body.set('client_secret', auth.client_secret);
    }
  }

  // SSRF: pin redirects to the token endpoint's own origin. A
  // 307/308 from a compromised / open-redirect token endpoint would
  // otherwise re-POST the refresh_token + client_secret to an attacker
  // host (method + body preserved on 307/308). Same-origin redirects
  // re-send to the same trusted origin only; cross-origin is refused
  // before the secret leaves the box.
  const tokenOrigin = new URL(tokenEndpoint).origin;
  let flights = auth.native_credential_id ? nativeTokenFlights : oauthRefreshFlights.get(fetchImpl);
  if (!flights) { flights = new Map(); oauthRefreshFlights.set(fetchImpl, flights); }
  const flightKey = JSON.stringify([tokenEndpoint, clientId, auth.client_secret, tokenAuthStyle,
    auth.native_credential_id ? ['family', auth.native_credential_id] : refreshToken]);
  let flight = flights.get(flightKey);
  if (!flight) {
    flight = refreshGrant({
      label: 'OAuth2 refresh',
      endpoint: tokenEndpoint,
      origin: tokenOrigin,
      fetchImpl,
      init: {
        method: 'POST',
        headers,
        body: body.toString(),
      },
      details: { token_endpoint: tokenEndpoint },
    }, now);
    flights.set(flightKey, flight);
    void flight.finally(() => flights!.delete(flightKey)).catch(() => {});
  }
  const data = await flight;
  if (!data || typeof data.access_token !== 'string' || data.access_token === '') {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      `OAuth2 refresh response missing access_token`,
    );
  }
  const next: ConnectionAuth = {
    type: 'oauth2_refresh',
    refresh_token:
      typeof data.refresh_token === 'string' && data.refresh_token !== ''
        ? data.refresh_token
        : refreshToken,
    ...(auth.required_scopes !== undefined ? { required_scopes: [...auth.required_scopes] } : {}),
    ...(auth.native_credential_id !== undefined ? { native_credential_id: auth.native_credential_id } : {}),
    ...(auth.saved_oauth_app !== undefined ? { saved_oauth_app: { ...auth.saved_oauth_app } } : {}),
    client_id: clientId,
    ...(auth.client_secret !== undefined ? { client_secret: auth.client_secret } : {}),
    token_endpoint: tokenEndpoint,
    ...(auth.token_auth_style !== undefined ? { token_auth_style: auth.token_auth_style } : {}),
    current_access_token: data.access_token,
    ...(typeof data.expires_in === 'number'
      ? { expires_at: now() + data.expires_in * 1_000 }
      : {}),
  };
  const scopes = typeof data.scope === 'string' && data.scope.length <= 16384 && !/[\r\n\0]/.test(data.scope)
    ? [...new Set(data.scope.split(/\s+/).filter(Boolean))].sort() : undefined;
  return {
    auth: next,
    ...(scopes !== undefined && scopes.length <= 256 && scopes.every(s => s.length <= 2048) ? { granted_scopes: scopes } : {}),
    runtime_base: provider === undefined || provider === null
      ? { status: 'not_expected' }
      : resolveVendorOAuthRuntimeBase(
          provider,
          data as unknown as Readonly<Record<string, unknown>>,
        ),
  };
};

/** Backward-compatible auth-only refresh. Consumers that do not own connection
 * config keep their existing contract; row-aware gates use the metadata form. */
export const refreshOAuth2 = async (
  auth: Extract<ConnectionAuth, { type: 'oauth2_refresh' }>,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<ConnectionAuth> =>
  (await refreshOAuth2WithMetadata(auth, fetchImpl, now)).auth;

// ────────────────────────────────────────────────────────────────
// D-218 — AT Protocol session exchange
// ────────────────────────────────────────────────────────────────

/** The two XRPC procedures a session lives on. Constants, not configuration —
 *  see `atprotoSessionUrl`. */
const ATPROTO_CREATE_SESSION_NSID = 'com.atproto.server.createSession';
const ATPROTO_REFRESH_SESSION_NSID = 'com.atproto.server.refreshSession';

type AtprotoSessionAuth = Extract<ConnectionAuth, { type: 'atproto_session' }>;

/** What both session procedures return. ⚠ Read as OPAQUE strings — the AT
 *  Protocol spec says "the JWT fields and semantics are not a stable part of
 *  the specification", so nothing here parses one. */
interface AtprotoSessionResponse {
  accessJwt?: unknown;
  refreshJwt?: unknown;
}

/** Derive a session endpoint from the connection's OWN base URL.
 *
 *  ⛔ **This is § 7.5b's ruling as code, and the derivation IS the security
 *  property.** Every other exchanging auth type carries a `token_endpoint`
 *  field; this one deliberately has none, because a credential-only
 *  destination is the highest-value exfiltration primitive in the system — a
 *  place an account password gets POSTed that no reviewer would think to audit.
 *  Deriving from `base_url` means the password can only ever reach the host
 *  this connection already talks to.
 *
 *  Uses the same `composeApiUrl` every op path goes through, so a PDS mounted
 *  under a base path resolves identically to the ops beside it. */
const atprotoSessionUrl = (baseUrl: string, nsid: string): URL => {
  try {
    return composeApiUrl(baseUrl, `/xrpc/${nsid}`);
  } catch (e) {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      `AT Protocol session: cannot resolve '${nsid}' against base_url '${baseUrl}': ${(e as Error).message}`,
      { nsid },
    );
  }
};

/** POST one session procedure and read the token pair out of it.
 *
 *  ⚠ **Origin-pinned, and it matters more here than anywhere else in this
 *  file.** A 307/308 preserves method AND body, so an open redirect on a
 *  compromised PDS would re-POST `createSession`'s body — **the app password
 *  itself** — to the redirect target. `fetchOriginPinned` refuses before the
 *  credential leaves the box.
 *
 *  ⚠ **No error path may echo the request body.** The message carries the
 *  status and the procedure name; the response text is deliberately not
 *  included, because a PDS that rejects a login commonly quotes what it was
 *  sent. */
const postAtprotoSession = async (
  url: URL,
  init: { headers: Record<string, string>; body?: string },
  fetchImpl: typeof fetch,
  nsid: string,
): Promise<{ accessJwt: string; refreshJwt?: string }> => {
  const data = await fetchCredentialJson<AtprotoSessionResponse>({
    label: `AT Protocol ${nsid}`,
    endpoint: url.toString(),
    origin: url.origin,
    fetchImpl,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...init.headers },
      ...(init.body !== undefined ? { body: init.body } : {}),
    },
    details: { nsid },
  });
  const accessJwt = data.accessJwt;
  if (typeof accessJwt !== 'string' || accessJwt === '') {
    throw new IngredientError(
      'TOKEN_REFRESH_FAILED',
      `AT Protocol ${nsid} response missing accessJwt`,
      { nsid },
    );
  }
  const refreshJwt = data.refreshJwt;
  return {
    accessJwt,
    ...(typeof refreshJwt === 'string' && refreshJwt !== '' ? { refreshJwt } : {}),
  };
};

/** Fold a fresh token pair back onto the auth row, preserving the credential.
 *
 *  ⛔ **A missing `refreshJwt` DROPS the stored one — it does not keep it.**
 *  `refreshOAuth2` falls back to the old refresh token when a response omits
 *  one, which is right for OAuth2 where rotation is optional and the old token
 *  usually still works. Here rotation is mandatory and **using the refresh
 *  token invalidates it**, so the stored copy is already dead. Keeping it would
 *  store a credential guaranteed to fail; dropping it says "log in again",
 *  which is exactly what the retained app password (§ 7.5c) makes possible. */
const withAtprotoTokens = (
  auth: AtprotoSessionAuth,
  tokens: { accessJwt: string; refreshJwt?: string },
): ConnectionAuth => ({
  type: 'atproto_session',
  identifier: auth.identifier,
  app_password: auth.app_password,
  current_access_token: tokens.accessJwt,
  ...(tokens.refreshJwt !== undefined ? { refresh_token: tokens.refreshJwt } : {}),
});

/** Log in with the stored app password — `com.atproto.server.createSession`.
 *
 *  ⚠ The ONLY call in this file that puts a long-lived account credential on
 *  the wire. Everything about it is deliberate: derived endpoint, origin pin,
 *  JSON body (the protocol's shape, and the reason `basic` could not express
 *  this type), and an error path that never quotes what was sent. */
export const createAtprotoSession = async (
  auth: AtprotoSessionAuth,
  baseUrl: string,
  fetchImpl: typeof fetch,
): Promise<ConnectionAuth> => {
  const identifier = requireAuthString(auth, 'identifier');
  const appPassword = requireAuthString(auth, 'app_password');
  const url = atprotoSessionUrl(baseUrl, ATPROTO_CREATE_SESSION_NSID);
  const tokens = await postAtprotoSession(
    url,
    {
      headers: {},
      body: JSON.stringify({ identifier, password: appPassword }),
    },
    fetchImpl,
    ATPROTO_CREATE_SESSION_NSID,
  );
  return withAtprotoTokens(auth, tokens);
};

/** Renew with the stored refresh token — `com.atproto.server.refreshSession`.
 *
 *  🔑 **The refresh token goes in the AUTHORIZATION HEADER, not the body**, and
 *  that single fact is most of why `oauth2_refresh` could not express this
 *  type: its whole shape is a form-encoded grant with the token in the payload.
 *
 *  ⛔ **Calling this INVALIDATES the token it sent.** By the time it returns,
 *  the caller's stored copy is dead whether or not the new one is ever
 *  persisted — which is why the persist failure that follows is not
 *  recoverable by retrying, and why (§ 7.5d) failing the call would help
 *  nobody. */
export const refreshAtprotoSession = async (
  auth: AtprotoSessionAuth,
  baseUrl: string,
  fetchImpl: typeof fetch,
): Promise<ConnectionAuth> => {
  const refreshToken = requireAuthString(auth, 'refresh_token');
  const url = atprotoSessionUrl(baseUrl, ATPROTO_REFRESH_SESSION_NSID);
  const tokens = await postAtprotoSession(
    url,
    { headers: { Authorization: `Bearer ${refreshToken}` } },
    fetchImpl,
    ATPROTO_REFRESH_SESSION_NSID,
  );
  return withAtprotoTokens(auth, tokens);
};

/** Deps for the shared OAuth2 refresh gate — a subset of `ConnectionApiHandlerDeps`.
 *  The `connection.mcp` handler supplies the same shape so both kinds share ONE
 *  refresh implementation (single source for the single-flight + lead-time +
 *  best-effort-persist semantics). */
export interface EnsureFreshAuthDeps {
  withAuthRenewal?<T>(row: ConnectionRow, run: () => Promise<T>): Promise<T>;
  /** Persist a refreshed OAuth2 auth back to the connection store. Best-effort:
   *  a failure is swallowed — the fresh token is still used for the current call;
   *  the next call sees the un-persisted state and refreshes again (wasteful but
   *  safe). */
  persistAuth: (
    row: ConnectionRow,
    newAuth: ConnectionAuth,
    configPatch?: { base_url: string },
  ) => Promise<void>;
  /** fetch implementation. Defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
  /** Wall-clock source. Defaults to `Date.now`. */
  now?: () => number;
  /** D-218 § 7.5d — a refreshed credential could not be written back.
   *
   *  ⛔ **The swallow stays non-fatal and stops being SILENT.** Failing the call
   *  would help nobody: the exchange already invalidated the stored token one
   *  step earlier, so failing destroys a successful call and recovers nothing.
   *  But for a single-use rotating credential the swallow is not free either —
   *  the durable row now holds a DEAD token, and the next call pays an extra
   *  round trip to discover that and log in again. Recoverable, and worth
   *  seeing.
  *
  *  Absent ⇒ silent, exactly as before (test harnesses, dbless boots). */
  onPersistFailure?: (row: ConnectionRow, error: unknown) => void;
  /** A registered provider omitted or malformed its refresh-response runtime
   * base. The credential is still persisted (rotation may already have made the
   * old refresh token unusable), but the unsafe destination is ignored. */
  onRuntimeBaseIssue?: (
    row: ConnectionRow,
    issue: Extract<VendorOAuthRuntimeBaseResolution, { status: 'missing' | 'invalid' }>,
  ) => void;
}

export interface FreshConnectionAuth {
  auth: ConnectionAuth;
  /** Valid provider-issued replacement for `config.base_url`. */
  runtime_base_url?: string;
}
const nativeFamilyFlights = new Map<string, Promise<FreshConnectionAuth>>();

const vendorOfRow = (row: ConnectionRow): string | undefined => {
  try {
    const parsed: unknown = JSON.parse(row.config_json);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const vendor = (parsed as Record<string, unknown>).vendor;
    return typeof vendor === 'string' ? vendor : undefined;
  } catch {
    return undefined;
  }
};

const registeredProviderForRow = (
  row: ConnectionRow,
): ConnectionVendorProvider | null => {
  const vendor = vendorOfRow(row);
  return vendor === undefined ? null : getVendorProvider(vendor);
};

/** D-443 — a key the account hands out itself comes from the account's own address, whatever address
 *  is stored. ⛔ One from another address is dropped: the connection was moved to another account
 *  since, and must not carry the first one's key there. */
const atOwnAccount = (row: ConnectionRow, auth: ClientCredentialsAuth): {
  readonly auth: ClientCredentialsAuth; readonly ask?: Readonly<Record<string, string>>;
} => {
  const vendor = row.kind === 'api' ? vendorOfRow(row) : undefined;
  if (!accountHandsOutKeys(vendor)) return { auth };
  let source: ReturnType<typeof accountKeySource>;
  try { source = accountKeySource(vendor, readBaseUrl(row)); }
  catch (e) { throw new IngredientError('TOKEN_REFRESH_FAILED', (e as Error).message, { name: row.name }); }
  const { ask, ...own } = source!;
  const { current_access_token: _key, expires_at: _ends, ...signIn } = auth;
  return { auth: { ...(auth.token_endpoint === own.token_endpoint ? auth : signIn), ...own }, ask };
};

/** Build the "refresh the OAuth2 access token if it's missing or within the
 *  lead window" gate shared by the `connection.api` + `connection.mcp` handlers.
 *  Non-oauth2 auth passes through untouched. Both refresh-token and
 *  client-credentials grants use this same gate. A per-`row.pk` single-flight map
 *  (one per gate instance) collapses concurrent calls touching the same
 *  connection onto one in-flight refresh; the map clears on settle so a
 *  later-expired token re-enters the path. The rotated token is persisted
 *  best-effort.
 *
 *  Untagged gates remain per handler instance; their raw exchange can be
 *  shared when they use the same transport and refresh token. Server-issued
 *  native families share the full exchange and persistence flight across
 *  handlers and transports in this process. Their host persistence callback
 *  updates matching grant members while preserving local permission needs.
 *  Separate processes have independent flights. */
export const createEnsureFreshAuthDetailed = (
  deps: EnsureFreshAuthDeps,
): ((row: ConnectionRow, auth: ConnectionAuth) => Promise<FreshConnectionAuth>) => {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const now = deps.now ?? (() => Date.now());
  const refreshFlight = new Map<string, Promise<FreshConnectionAuth>>();

  /** Run ONE credential exchange per row at a time, then persist it.
   *
   *  ⚠ **Extracted by D-218 so both auth families share it**, rather than the
   *  new one growing a second copy of the single-flight and drifting from this
   *  one. `produce` is the only difference between them.
   *
   *  ⛔ **The persist failure is NOT recoverable by retrying, and the comment
   *  that used to sit here said the opposite.** It read: *"the next call just
   *  re-refreshes from the un-persisted state — wasteful but safe."* That is
   *  true for OAuth2, where the old refresh token generally still works. It is
   *  FALSE for a single-use rotating credential: the exchange already
   *  invalidated the stored token, so the un-persisted state is not
   *  stale-but-usable, it is dead.
   *
   *  🔑 Failing the call here would not help either — the invalidation happened
   *  one step earlier, inside `produce`, so failing would destroy a SUCCESSFUL
   *  call and recover nothing (§ 7.5d). The recovery is the retained app
   *  password: the next call finds a dead refresh token and logs in again, and
   *  `onPersistFailure` makes the cost of that visible instead of silent.
   *
   *  ⚠ **The same recovery covers the CROSS-RUNTIME race, and it is the only
   *  thing that does.** This map is per handler instance, so a server and an
   *  extension refreshing the same connection concurrently each get a token and
   *  one of them ends up holding a copy the other already invalidated. For
   *  OAuth2 that is benign — the comment below says LWW plus issuer revocation
   *  resolve it, and for OAuth2 they do. **There is no issuer here that
   *  tolerates it** (D-218 § 5b). What makes it survivable is that a dead
   *  refresh token is not a dead connection: it is one extra login. */
  const exchangeInFlight = (
    row: ConnectionRow,
    produce: () => Promise<FreshConnectionAuth>,
  ): Promise<FreshConnectionAuth> => {
    const existing = refreshFlight.get(row.pk);
    if (existing) return existing;
    const flight = (async () => {
      try {
        const renew = async () => {
        const next = await produce();
        // Still within the single-flight, before the map clears in `finally`.
        try {
          await deps.persistAuth(
            row,
            next.auth,
            next.runtime_base_url === undefined
              ? undefined
              : { base_url: next.runtime_base_url },
          );
        } catch (e) {
          // Non-fatal by ruling, not by convenience — see the block comment
          // above. ⚠ But no longer silent: a swallowed write costs a real extra
          // round trip on the next call and points at a storage problem.
          // The sink itself must never break dispatch.
          try { deps.onPersistFailure?.(row, e); } catch { /* sink is advisory */ }
        }
        return next;
        };
        return await (deps.withAuthRenewal ? deps.withAuthRenewal(row, renew) : renew());
      } finally {
        refreshFlight.delete(row.pk);
      }
    })();
    refreshFlight.set(row.pk, flight);
    return flight;
  };

  return async (row: ConnectionRow, stored: ConnectionAuth): Promise<FreshConnectionAuth> => {
    const { auth, ask }: { auth: ConnectionAuth; ask?: Readonly<Record<string, string>> } =
      stored.type === 'oauth2_client_credentials' ? atOwnAccount(row, stored) : { auth: stored };
    if (auth.type === 'oauth2_refresh' && auth.permission_cleanup_pending) {
      throw new Error('Finish the saved permission cleanup before using this connection.');
    }
    // D-218 — an AT Protocol session takes the same single-flight and the same
    // persist, and a DIFFERENT freshness rule.
    //
    // ⛔ **There is no clock here, deliberately (§ 7.5a).** The protocol
    // supplies no `expires_in` and tells clients its tokens are opaque, so
    // there is no honest number to compare against `now()`. A row that HAS a
    // token is treated as fresh; an expired one earns a 401, and reacting to
    // that is slice 2. Until then a stale session surfaces as an auth error
    // rather than silently renewing on a guessed schedule — which is the
    // honest failure, not a convenient one.
    if (auth.type === 'atproto_session') {
      // ⚠ `.trim()`, matching `injectAuth` exactly. A whitespace-only token
      // would otherwise read as "fresh" here and be REJECTED there — the row
      // would fail every dispatch with no exchange ever attempted, which a
      // slice-0 test caught by asserting the whitespace case.
      if (typeof auth.current_access_token === 'string'
        && auth.current_access_token.trim() !== '') {
        return { auth };
      }
      return exchangeInFlight(row, async () => {
        const baseUrl = readBaseUrl(row);
        const hasRefresh = typeof auth.refresh_token === 'string'
          && auth.refresh_token.trim() !== '';
        if (!hasRefresh) {
          return { auth: await createAtprotoSession(auth, baseUrl, fetchImpl) };
        }
        try {
          return { auth: await refreshAtprotoSession(auth, baseUrl, fetchImpl) };
        } catch (e) {
          // D-218 § 7.5c — the retained app password earning its keep. A
          // refresh token dies for ordinary reasons: it aged out, the session
          // was revoked, or a previous rotation failed to persist. Logging in
          // again turns every one of those from a dead connection into one
          // extra request.
          //
          // ⛔ **But only when the server actually REJECTED the refresh.** The
          // app password is the most valuable thing this row holds, and it is
          // sent only where there is reason to believe it will help:
          //
          //   - a status-carrying rejection (4xx/5xx) ⇒ the TOKEN is the
          //     problem, and a fresh login is exactly the fix;
          //   - a cross-origin redirect refusal ⇒ ⛔ NEVER. Our own guard just
          //     refused to hand this endpoint a REFRESH token; handing it the
          //     account credential instead is the worst possible response;
          //   - a network failure or a malformed response ⇒ the request never
          //     landed or the server is broken. A login would fail the same
          //     way, so it buys nothing and transmits the credential for
          //     nothing.
          //
          // ONE attempt. A failed login throws, and the caller sees the login's
          // error rather than the refresh's — the more actionable of the two.
          const status = (e as IngredientError)?.details?.status;
          if (typeof status !== 'number') throw e;
          return { auth: await createAtprotoSession(auth, baseUrl, fetchImpl) };
        }
      });
    }
    if (!isRenewableOAuth2(auth)) return { auth };
    const expiresAt = auth.expires_at;
    const haveAccessToken = typeof auth.current_access_token === 'string'
      && auth.current_access_token !== '';
    const fresh = haveAccessToken
      && typeof expiresAt === 'number'
      && expiresAt - OAUTH2_REFRESH_LEAD_MS > now();
    const family = auth.type === 'oauth2_refresh' && auth.native_credential_id
      ? JSON.stringify([auth.native_credential_id, auth.client_id, auth.client_secret, auth.token_endpoint, auth.token_auth_style]) : undefined;
    const shared = nativeFamilyFlights;
    const waiting = family ? shared.get(family) : undefined;
    const localNeeds = (result: FreshConnectionAuth): FreshConnectionAuth => {
      if (result.auth.type !== 'oauth2_refresh' || auth.type !== 'oauth2_refresh') return result;
      const { required_scopes: ignored, saved_oauth_app: ignoredOrigin, ...credential } = result.auth; void ignored; void ignoredOrigin;
      return { ...result, auth: { ...credential, ...(auth.required_scopes !== undefined ? { required_scopes: [...auth.required_scopes] } : {}),
        ...(auth.saved_oauth_app !== undefined ? { saved_oauth_app: { ...auth.saved_oauth_app } } : {}) } };
    };
    if (waiting) return localNeeds(await waiting);
    if (fresh) return { auth };

    const flight = exchangeInFlight(row, async () => {
      if (auth.type !== 'oauth2_refresh') {
        return { auth: await exchangeOAuth2ClientCredentials(auth, fetchImpl, now, ask) };
      }
      const refreshed = await refreshOAuth2WithMetadata(
        auth,
        fetchImpl,
        now,
        registeredProviderForRow(row),
      );
      if (
        refreshed.runtime_base.status === 'missing'
        || refreshed.runtime_base.status === 'invalid'
      ) {
        try {
          deps.onRuntimeBaseIssue?.(row, refreshed.runtime_base);
        } catch {
          // Advisory only: never sacrifice a successfully rotated credential.
        }
      }
      return {
        auth: refreshed.auth,
        ...(refreshed.runtime_base.status === 'valid'
          ? { runtime_base_url: refreshed.runtime_base.base_url }
          : {}),
      };
    });
    if (family) { shared.set(family, flight); void flight.finally(() => shared!.delete(family)).catch(() => {}); }
    return localNeeds(await flight);
  };
};

/** Auth-only compatibility surface used by connection kinds that do not need
 * the refreshed runtime URL for their in-flight request. Persistence still
 * receives the atomic config patch through the detailed gate. */
export const createEnsureFreshAuth = (
  deps: EnsureFreshAuthDeps,
): ((row: ConnectionRow, auth: ConnectionAuth) => Promise<ConnectionAuth>) => {
  const detailed = createEnsureFreshAuthDetailed(deps);
  return async (row, auth) => (await detailed(row, auth)).auth;
};

/** Build the api handler bound to per-runtime deps. The returned
 *  `ConnectionKindHandler` is registered at the boot site:
 *
 *    createConnectionAdapter({
 *      store,
 *      handlers: { api: createConnectionApiHandler({ decodeAuth, persistAuth }) },
 *      ...
 *    })
 *
 *  The single-flight refresh map is closed over the factory call
 *  — one map per handler instance, scoped to one runtime. Servers
 *  + extensions get separate maps; that's correct: each runtime
 *  refreshes independently, with LWW + OAuth2-issuer revocation
 *  resolving cross-runtime races. */
/** Pure URL/method/header construction used by the live connection adapter
 * and D-261 review. It never decrypts a credential or reads file contents. */
export const describeConnectionApiRequest = (record: ConnectionRow, params: Record<string, unknown>, slug: string) => {
  // ────────────── input validation ──────────────
  const rawMethod = own(params, 'method');
  if (typeof rawMethod !== 'string' || rawMethod === '') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: 'method' is required (got ${typeof rawMethod})`,
      { slug: slug, name: record.name },
    );
  }
  const method = rawMethod.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: 'method' must be one of GET / POST / PUT / PATCH / DELETE / HEAD / OPTIONS (got '${rawMethod}')`,
      { slug: slug, name: record.name, method: rawMethod },
    );
  }
  const rawPath = own(params, 'path');
  if (typeof rawPath !== 'string' || rawPath === '') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.api: 'path' is required (got ${typeof rawPath})`,
      { slug: slug, name: record.name },
    );
  }

  const baseUrl = readBaseUrl(record);

  // ────────────── path param interpolation (D-112 parity) ──────────────
  // The engine's namespace resolver (`resolveDeep`) resolves only
  // namespace refs (`{{config.*}}`, `{{step.*}}`, …) before dispatch —
  // a bare `{{deal_id}}` / `{{contact_id}}` is NOT a namespace, so it
  // survives to here as a literal in `path`. Connection-api wrappers
  // declare such path params as flat input fields (`deal_id: null` +
  // `path: '/crm/v3/objects/deals/{{deal_id}}'`), exactly like the HTTP
  // adapter does; mirror its D-112 pass so the id lands in the URL.
  // `interpolateUrl` applies position-aware encoding + rejects raw `/`
  // injection; `assertUrlSafe` catches a `..` segment a ref value could
  // smuggle in (encodeURIComponent leaves `.` untouched). Run on the raw
  // path BEFORE `new URL`, which would normalise `..`/`.` away. A missing
  // param leaves its `{{ref}}` marker in place (HTTP-adapter parity) —
  // recipe validation requires the wrapper's `null` inputs, so a live
  // call always supplies them.
  let resolvedPath: string;
  try {
    resolvedPath = interpolateUrl(rawPath, (ref) => own(params, ref));
    assertUrlSafe(resolvedPath);
  } catch (e) {
    if (e instanceof UrlRefInvalidError) {
      throw new IngredientError(
        'URL_REF_INVALID',
        `connection.api (${slug}): ${e.message}`,
        { slug: slug, name: record.name, ref: e.ref },
      );
    }
    throw e;
  }

  // ────────────── URL construction ──────────────
  // D-192 #8h — `composeApiUrl` preserves the base_url's path prefix for a leading-slash
  // op path (OpenAPI server+path concatenation); a bare `new URL(path, base)` would REPLACE
  // it, dropping a versioned base segment (`.../v1.0` + `/me/…` → `.../me/…`). Absolute /
  // protocol-relative paths fall through unchanged so the cross-origin guard below still
  // refuses them; an already-rooted continuation cursor (Graph `@odata.nextLink`) is not
  // doubled. `assertUrlSafe(resolvedPath)` (above) still guards `..`/`.` traversal.
  const queryParams = extractDotPrefix(params, 'query');
  const resolveRequestUrl = (apiBase: string): { url: URL; baseOrigin: string } => {
    let nextUrl: URL;
    try {
      nextUrl = composeApiUrl(apiBase, resolvedPath);
    } catch (e) {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.api: cannot resolve path '${resolvedPath}' against base_url '${apiBase}': ${(e as Error).message}`,
        { slug: slug, name: record.name },
      );
    }
    // Cross-origin guard (Codex review HIGH). A path that resolves to a
    // DIFFERENT origin than base_url — absolute `scheme://host`,
    // protocol-relative `//host`, or a backslash trick `new URL` normalizes —
    // would send the request WITH the connection's auth to an attacker host.
    let nextBaseOrigin = '';
    try {
      nextBaseOrigin = new URL(apiBase).origin;
    } catch { /* readBaseUrl already validated the stored base; refreshed bases are normalized. */ }
    if (nextUrl.origin !== nextBaseOrigin) {
      throw new IngredientError(
        'URL_REF_INVALID',
        `connection.api (${slug}): resolved path '${resolvedPath}' changes the origin to `
          + `'${nextUrl.origin}' (base_url origin '${nextBaseOrigin}') — cross-origin dispatch refused`,
        { slug: slug, name: record.name },
      );
    }
    for (const [k, v] of Object.entries(queryParams)) {
      if (Array.isArray(v)) {
        for (const item of v) appendQueryScalar(nextUrl.searchParams, k, item);
      } else {
        appendQueryScalar(nextUrl.searchParams, k, v);
      }
    }
    return { url: nextUrl, baseOrigin: nextBaseOrigin };
  };


  // ────────────── headers + body ──────────────
  const headerInputs = extractDotPrefix(params, 'header');
  const headers = new Headers();
  for (const [k, v] of Object.entries(headerInputs)) {
    headers.set(k, String(v));
  }
  return { method, baseUrl, resolveRequestUrl, headers };
};

export const createConnectionApiHandler = (
  deps: ConnectionApiHandlerDeps,
): ConnectionKindHandler => {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const now = deps.now ?? (() => Date.now());

  // Per-row single-flight OAuth2 refresh gate (shared with connection.mcp).
  const ensureFreshAuth = createEnsureFreshAuthDetailed({
    persistAuth: deps.persistAuth,
    ...(deps.withAuthRenewal ? { withAuthRenewal: deps.withAuthRenewal } : {}),
    fetchImpl,
    now,
    ...(deps.onPersistFailure ? { onPersistFailure: deps.onPersistFailure } : {}),
    ...(deps.onRuntimeBaseIssue
      ? { onRuntimeBaseIssue: deps.onRuntimeBaseIssue }
      : {}),
  });

  const handler: ConnectionKindHandler = async (
    record: ConnectionRow,
    params: Record<string, unknown>,
    call: ResolvedCall,
    ctx?: ConnectionHandlerCtx,
  ): Promise<unknown> => {
    // ────────────── D-217 slice 2b-ii-β — the chunked walk ──────────────
    // ⚠ FIRST, before `method` / `path` validation, because a walk HAS no
    // single method or path — it is N requests, each with its own, declared by
    // the op. The commit Gateway above saw exactly one dispatch; the protocol
    // runs here, below it, so one act stays one commit row and one approval
    // (§ 8a amendment).
    //
    // 🔑 The runner calls THIS handler back, once per phase — see
    // `runChunkedUpload`. So every chunk gets the same auth injection, SSRF
    // origin-pinning, redirect policy and response parse as any other request,
    // rather than a second implementation of them that can drift. A phase input
    // never carries the walk key, so the recursion is exactly two deep and
    // `assertNoNestedWalk` pins it.
    if (hasOwn(params, CHUNKED_UPLOAD_WIRE_WALK_KEY)) {
      return runWalk(record, params, call, ctx);
    }

    const request = describeConnectionApiRequest(record, params, call.slug);
    const { method, resolveRequestUrl, headers } = request;
    let baseUrl = request.baseUrl;
    let { url, baseOrigin } = resolveRequestUrl(baseUrl);
    // D-216 — an upload body short-circuits the JSON/form path and brings
    // its own Content-Type (a generated multipart boundary, or the record's
    // own type). GET/HEAD never carry one.
    const upload = method === 'GET' || method === 'HEAD'
      ? undefined
      : await buildUploadBody(params, headers, deps);
    if (upload !== undefined) headers.set('Content-Type', upload.contentType);
    if (upload?.contentSha256 !== undefined) {
      ctx?.setUploadContentSha256?.(upload.contentSha256);
    }
    // ⚠ `let`, because body-field auth rewrites it below. Every other auth type
    // hands the same value straight back.
    let body = upload !== undefined
      ? upload.body
      : method === 'GET' || method === 'HEAD'
        ? undefined
        : buildConnectionApiBody(params, headers);

    // ────────────── auth (decrypt + maybe refresh + inject) ──────────────
    const auth = await deps.decodeAuth(record);
    const observe = async (status: 'ok' | 'auth_failed' | 'unreachable', usedAuth: ConnectionAuth): Promise<void> => {
      try { await deps.observeAccess?.(record, usedAuth, { status, at: now(), base_url: baseUrl,
        check_key: connectionApiAccessKey(method, resolveRequestUrl(baseUrl).url.toString()) }); }
      catch { /* Reporting must not break or repeat a vendor operation. */ }
    };
    const refresh = async (usedAuth: ConnectionAuth, reportedAuth: ConnectionAuth = usedAuth) => {
      try { return await ensureFreshAuth(record, usedAuth); }
      catch (error) {
        if (error instanceof IngredientError && error.code === 'TOKEN_REFRESH_FAILED') {
          const details = error.details;
          if (details?.cause === 'network' || details?.cause === 'timeout' || details?.status === 429
            || typeof details?.status === 'number' && details.status >= 500) await observe('unreachable', reportedAuth);
          else if (details?.status === 401 || details?.status === 403 || details?.status === 400
            && ['invalid_grant', 'invalid_client', 'unauthorized_client', 'access_denied'].includes(String(details?.oauth_error))) await observe('auth_failed', reportedAuth);
        }
        throw error;
      }
    };
    const refreshed = await refresh(auth);
    let liveAuth = refreshed.auth;
    if (
      refreshed.runtime_base_url !== undefined
      && refreshed.runtime_base_url !== baseUrl
    ) {
      baseUrl = refreshed.runtime_base_url;
      ({ url, baseOrigin } = resolveRequestUrl(baseUrl));
    }
    const authBodyFields = parseAuthBodyFields(params);
    {
      const injected = injectConnectionApiAuth(liveAuth, headers, url, {
        method,
        body: typeof body === 'string' ? body : undefined,
        nowMs: deps.now?.() ?? Date.now(),
        authBodyFields,
      });
      // ⚠ Only a STRING body is replaceable. An upload's body is a stream /
      // buffer that `injectAuth` never saw (it is handed `undefined` above), so
      // writing the return value back over it would silently discard the
      // bytes. Body-field auth on an upload operation is refused inside
      // `applyBodyFieldAuth` by the content-type check, not here.
      if (typeof body === 'string' || body === undefined) body = injected.body;
    }

    // ────────────── fetch with timeout ──────────────
    const timeoutMs = resolveTimeoutMs(
      own(params, 'timeout_ms') ?? CONNECTION_API_TIMEOUT_MS,
    );
    const isWrite = isWriteRiskTier(call.risk_tier);
    /** One trip to the target, with its own timeout budget.
     *
     *  ⚠ Extracted by D-218 slice 2 so the 401 path can run it a SECOND time.
     *  Each attempt gets a fresh controller — a retry that inherited an
     *  already-fired abort signal would fail instantly and look like a target
     *  problem. */
    const attempt = async (): Promise<{
      readonly response: Response;
      /** The answer came from another address than the one the call went to. */
      readonly redirected: boolean;
      finish(): void;
    }> => {
      await deps.beforeRequest?.(call, {
        expected: resolveRequestUrl(request.baseUrl).url.toString(),
        actual: resolveRequestUrl(baseUrl).url.toString(),
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let finished = false;
      const finish = (): void => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
      };
      try {
        // SSRF: follow redirects manually, pinned to base_url's origin.
        // The cross-origin guard above only covers the INITIAL url; without
        // this a 3xx to an internal / metadata host would be followed
        // (carrying non-stripped custom auth headers) and its body returned
        // to the recipe. Same-origin redirects still work.
        const requestAuth = liveAuth;
        const requestFetch: typeof fetch = requestAuth.type === 'managed_oauth'
          ? async (input, init) => {
              if (deps.managedOAuthFetch === undefined) {
                throw new IngredientError('CONNECTION_REFUSED', 'Managed OAuth is unavailable on this host.');
              }
              return deps.managedOAuthFetch(requestAuth, input.toString(), init ?? {});
            }
          : fetchImpl;
        const response = await fetchOriginPinned(requestFetch, url.toString(), {
          method,
          headers,
          body: body as BodyInit | undefined,
          signal: controller.signal,
        }, baseOrigin);
        return { response, finish, redirected: response.url !== '' && response.url !== url.toString() };
      } catch (e) {
        finish();
        if (e instanceof IngredientError) throw e;
        if (e instanceof CrossOriginRedirectError) {
          throw new IngredientError(
            'URL_REF_INVALID',
            `connection.api (${call.slug}): ${e.message} — cross-origin redirect refused`,
            { slug: call.slug, name: record.name },
          );
        }
        await observe('unreachable', liveAuth);
        const isAbort = (e as Error).name === 'AbortError';
        if (isWrite) {
          throw new IngredientError(
            'ACTION_DELIVERY_UNCERTAIN',
            `Write via connection '${record.name}' ${isAbort ? `timed out after ${timeoutMs}ms` : `failed: ${(e as Error).message}`} — outcome cannot be confirmed, please verify state in the target system before retrying`,
            {
              slug: call.slug,
              name: record.name,
              risk_tier: call.risk_tier,
              cause: isAbort ? 'timeout' : 'network',
            },
          );
        }
        if (isAbort) {
          throw new IngredientError(
            'STEP_TIMEOUT',
            `connection.api call to '${record.name}' timed out after ${timeoutMs}ms`,
            { slug: call.slug, name: record.name },
          );
        }
        throw new IngredientError(
          'NETWORK_ERROR',
          `connection.api call to '${record.name}' failed: ${(e as Error).message}`,
          { slug: call.slug, name: record.name },
        );
      }
    };

    let pending = await attempt();
    try {
      let response = pending.response;

    // ────────────── D-218 § 7.5a — reactive re-auth on a 401 ──────────────
    //
    // 🔑 **This is the ONLY retry on this dispatch path, and it is narrow
    // BECAUSE a 401 is a clean rejection.** `ACTION_DELIVERY_UNCERTAIN` exists
    // for 5xx and timeouts because the target may have COMMITTED before the ack
    // was lost. A 401 is different in kind: the request was refused at auth,
    // before the handler, so re-sending it cannot double-apply a write. That is
    // a property of the status code — provable, not a hope about the target —
    // which is why this carve-out does NOT generalise to any other status and
    // must not be widened into one.
    //
    // ⛔ Bounded by four conditions, every one of them load-bearing:
    //
    //   1. **401 ONLY.** ⚠ `classifyHttpError` buckets `401 || 403` into a
    //      single `OAUTH_EXPIRED` throw, so the retry reads the STATUS, not the
    //      error code. A 403 is *authenticated but forbidden* — refreshing
    //      changes nothing and re-sending is pure amplification.
    //   2. **An auth type that can exchange.** `atproto_session`, and a key the
    //      account hands out itself (D-443): Shopify's lasts a day, and one that
    //      was withdrawn meanwhile would fail every call until then. The rest of
    //      OAuth2 has a working expiry gate and widening to it would change a
    //      shipped path with no ruling behind it.
    //   3. **ONCE.** No loop, no ladder. A second 401 is the answer.
    //   4. **Only if the exchange actually CHANGED the token** — otherwise the
    //      retry is byte-identical to the call that just failed.
    //
    // ⚠ A re-exchange that THROWS propagates instead of the 401. That is the
    // more actionable error: "your app password no longer works" tells the
    // owner what to do, where a bare 401 on the op does not.
    if (response.status === 401 && (liveAuth.type === 'atproto_session'
      || liveAuth.type === 'oauth2_client_credentials' && accountHandsOutKeys(vendorOfRow(record)))) {
      const staleToken = liveAuth.current_access_token;
      // Clearing the cached token is how the existing gate is asked to exchange
      // — it then refreshes or logs in by its own rule, and the single-flight
      // still collapses concurrent 401s into ONE exchange, which matters
      // doubly when the refresh token is single-use. The cleared copy is local;
      // what gets persisted is built from the row's own credential fields.
      const reauthResult = await refresh({
        ...liveAuth,
        current_access_token: undefined,
      }, liveAuth);
      const reauthed = reauthResult.auth;
      // ⚠ This narrowing is what the TYPE SYSTEM needs to read the field off a
      // `ConnectionAuth`, NOT a second guard — the behavioural one is
      // `liveAuth.type` above. A mutation sweep confirmed it: casting past this
      // changes nothing, while deleting the outer check lets an
      // `oauth2_refresh` row retry. Do not "simplify" by trusting this one.
      const freshToken = reauthed.type === 'atproto_session' || reauthed.type === 'oauth2_client_credentials'
        ? reauthed.current_access_token
        : undefined;
      if (freshToken !== undefined && freshToken !== staleToken) {
        // Release the refused response before replacing it — an unread body
        // holds its socket open, and this is the one path that discards a
        // response instead of throwing on it.
        await response.body?.cancel().catch(() => {});
        pending.finish();
        // ⚠ The second call on an already-mutated `headers`/`url`. Harmless for
        // a static credential, and NOT harmless for a signature — which is why
        // `applyRequestSignature` strips prior signing material before it
        // recomputes. This path is gated to the two exchanging types above, so a
        // signing row never reaches it; the pin in the tests is what keeps
        // that true if the gate is ever widened.
        //
        // ⚠ Body-field auth is idempotent for the same reason — it re-parses
        // and SETS rather than appending — so the return value is fed back the
        // same way the first call does it. Dropping it here would leave the
        // retry sending the pre-injection body if the gate is ever widened.
        {
          const reinjected = injectConnectionApiAuth(reauthed, headers, url, {
            method,
            body: typeof body === 'string' ? body : undefined,
            nowMs: deps.now?.() ?? Date.now(),
            authBodyFields,
          });
          if (typeof body === 'string' || body === undefined) body = reinjected.body;
        }
        liveAuth = reauthed;
        pending = await attempt();
        response = pending.response;
      }
    }

    const calls = callsLeft(response.headers);
    if (calls !== undefined) deps.onCallsLeft?.(record.name, calls);

    // ────────────── status classification + body parse ──────────────
    try { await classifyHttpError(response, call.slug, isWrite, liveAuth, pending.redirected, now()); }
    catch (error) {
      // A reached limit says nothing about the sign-in, nor that the service cannot be reached: what was known stays.
      if (error instanceof IngredientError && error.code === 'OAUTH_EXPIRED') await observe('auth_failed', liveAuth);
      else if (response.status >= 500) await observe('unreachable', liveAuth);
      throw error;
    }

    // SMB-finance slice 3 — response_capture (storage-gdrive `file.download`):
    // read the raw response BODY rather than JSON/text-parsing it, and return
    // base64 bytes + detected mime + filename. The gateway ingests these into
    // the CAS and returns a `file_ref` with the bytes STRIPPED — the bytes
    // transit server memory only, never an op-step value or the audit. Driven
    // by the engine-set `__rc_*` wire keys (see `buildApiDispatchInput`); a
    // recipe arg can never set them (the gateway strips the `__rc_` prefix).
    if (own(params, '__rc_capture') === '1') {
      // Both declared and chunked responses are capped before an attacker can
      // make the server buffer the complete body. This supersedes the former
      // post-arrayBuffer check, which detected an overage only after allocating
      // it in full.
      const bytes = await readBoundedResponseBytes(response, RESPONSE_CAPTURE_MAX_BYTES);
      const ctHeader = response.headers.get('content-type') ?? '';
      const detectedMime = ctHeader.split(';')[0].trim();
      const fallbackMime = String(own(params, '__rc_mime') ?? '');
      const mime_type = detectedMime || fallbackMime || 'application/octet-stream';
      const argFilename = String(own(params, '__rc_filename') ?? '');
      const filename =
        argFilename
        || filenameFromContentDisposition(response.headers.get('content-disposition'))
        || 'download';
      ctx?.setBytes(bytes.byteLength, bodyByteLength(body));
      await observe('ok', liveAuth);
      return {
        status: response.status,
        headers: responseHeadersToObject(response.headers),
        bytes_b64: bytesToBase64(bytes),
        mime_type,
        filename,
      };
    }

    // P4.2 — surface bytes_out (request body length) before body parse.
    // bytes_in lands after parseResponseBody so we know the actual
    // content length even when the server omitted the response header.
    const bytesOut = bodyByteLength(body);
    const parsed = await parseResponseBody(
      response,
      call.slug,
      own(params, '__rc_json_unsafe_integers') === 'string',
    );
    const result = parsed.value;
    // D-428 §5.3 — GraphQL can answer with errors on HTTP 200. As in refusalReason, remove
    // this request's credentials before the gateway quotes or cuts any of the messages.
    const query = own(params, 'body.query');
    if (typeof query === 'string' && isRecord(result)) {
      const errors = [result.errors, graphqlRefusal(result, query)].flat().filter(isRecord);
      const keys = errors.length > 0 ? connectionAuthSecrets(liveAuth) : [];
      const clean = (said: unknown): unknown => typeof said === 'string' ? hideValues(said, keys) : said;
      for (const error of errors) {
        for (const key of ['message', 'field', 'path']) {
          if (Object.hasOwn(error, key)) error[key] = Array.isArray(error[key]) ? error[key].map(clean) : clean(error[key]);
        }
      }
    }
    const declaredLen = response.headers.get('content-length');
    const bytesIn = declaredLen !== null && Number.isFinite(Number(declaredLen))
      ? Number(declaredLen)
      : parsed.byteLength;
    ctx?.setBytes(bytesIn, bytesOut);
    // GraphQL reports a reached limit inside an answer of 200 (Shopify). Without `data` nothing was read or changed.
    if (typeof query === 'string' && isRecord(result) && (result.data === undefined || result.data === null)) {
      const limit = vendorLimit(response.status, response.headers, result, now());
      if (limit !== undefined) {
        const said = refusalReason(result, response.statusText, liveAuth);
        throw limitReached(`${call.slug} answered${said === undefined ? '' : `: ${said}`}`, limit, { status: response.status, refused: true });
      }
    }

    // ────────────── shape + output mapping ──────────────
    // Spec § 4.1: response shape `{ status, headers, result }`.
    // Wrappers may declare `output` mappings (e.g.
    // `{"result.id": "ticket_id"}`) — apply mapOutput when set so
    // downstream `{{step.<id>.<field>}}` refs hit the wrapper's
    // declared keys rather than the raw `{status, headers, result}`.
    // Empty `output` (test fixtures) → return raw shape.
    const data = {
      status: response.status,
      headers: responseHeadersToObject(response.headers),
      result,
    };
    await observe('ok', liveAuth);
    if (Object.keys(call.output).length === 0) {
      return data;
    }
    return mapOutput(data, call.output, call.fallback);
    } catch (e) {
      if (e instanceof ResponseBodyTooLargeError) {
        if (isWrite) {
          throw new IngredientError(
            'ACTION_DELIVERY_UNCERTAIN',
            `Write via connection '${record.name}' returned an oversized response after request dispatch — outcome cannot be confirmed, please verify state in the target system before retrying`,
            {
              slug: call.slug,
              name: record.name,
              risk_tier: call.risk_tier,
              cause: 'response_too_large',
              max_bytes: e.maxBytes,
            },
          );
        }
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.api (${call.slug}): response exceeded the ${e.maxBytes}-byte body limit`,
          {
            slug: call.slug,
            name: record.name,
            max_bytes: e.maxBytes,
            ...(e.declaredBytes !== undefined ? { declared_bytes: e.declaredBytes } : {}),
            ...(e.observedBytes !== undefined ? { observed_bytes: e.observedBytes } : {}),
          },
        );
      }
      if (e instanceof IngredientError) {
        if (isWrite && e.details?.response_body_failure !== undefined) {
          throw new IngredientError(
            'ACTION_DELIVERY_UNCERTAIN',
            `Write via connection '${record.name}' returned an unreadable response after request dispatch — outcome cannot be confirmed, please verify state in the target system before retrying`,
            {
              slug: call.slug,
              name: record.name,
              risk_tier: call.risk_tier,
              cause: e.details.response_body_failure,
            },
          );
        }
        throw e;
      }
      const isAbort = (e as Error).name === 'AbortError';
      if (isWrite) {
        throw new IngredientError(
          'ACTION_DELIVERY_UNCERTAIN',
          `Write via connection '${record.name}' ${isAbort ? `timed out after ${timeoutMs}ms while reading the response` : `returned an unreadable response: ${(e as Error).message}`} — outcome cannot be confirmed, please verify state in the target system before retrying`,
          {
            slug: call.slug,
            name: record.name,
            risk_tier: call.risk_tier,
            cause: isAbort ? 'timeout' : 'response_body',
          },
        );
      }
      if (isAbort) {
        throw new IngredientError(
          'STEP_TIMEOUT',
          `connection.api call to '${record.name}' timed out after ${timeoutMs}ms while reading the response`,
          { slug: call.slug, name: record.name },
        );
      }
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.api call to '${record.name}' response failed: ${(e as Error).message}`,
        { slug: call.slug, name: record.name },
      );
    } finally {
      discardResponseBody(pending.response);
      pending.finish();
    }
  };

  /** D-217 slice 2b-ii-β — one act, N requests, below the commit boundary.
   *
   *  ⚠ **`call.output` is deliberately EMPTIED for the phases.** A wrapper's
   *  `output` mapping describes the ACT's result, and the act's result is what
   *  FINALIZE returned. Mapping every phase would rewrite the INIT response
   *  before `session_from` — which a manifest writes against the raw
   *  `{status, headers, result}` shape — ever reads it, and the walk would fail
   *  for a reason no author could see. Everything else on `call` is preserved:
   *  `risk_tier` in particular, so each request classifies its errors as the
   *  write it is. */
  const runWalk = async (
    record: ConnectionRow,
    params: Record<string, unknown>,
    call: ResolvedCall,
    ctx?: ConnectionHandlerCtx,
  ): Promise<unknown> => {
    // ⛔ Exclusive, and REFUSED rather than ignored. The walk branch returns
    // before the body builder runs, so a one-shot body shape riding along here
    // would be silently dropped — a caller shipping the wrong body and never
    // learning, which is the precedence hazard `buildUploadBody` refuses for
    // exactly the same reason.
    const collides = [
      CHUNKED_UPLOAD_WIRE_TOKEN_KEY, 'body_binary', 'body_raw',
    ].find((k) => hasOwn(params, k))
      ?? (Object.keys(extractDotPrefix(params, 'body_file')).length > 0
        ? 'body_file.*'
        : undefined);
    if (collides !== undefined) {
      throw new IngredientError(
        'BAD_INPUT',
        `connection.api: ${CHUNKED_UPLOAD_WIRE_WALK_KEY} is exclusive — it cannot combine with ${collides}. The walk builds each request's body itself, one phase at a time`,
        { slug: call.slug, name: record.name },
      );
    }
    let walkInput;
    try {
      walkInput = parseChunkedWalkInput(own(params, CHUNKED_UPLOAD_WIRE_WALK_KEY));
    } catch (e) {
      throw new IngredientError(
        'BAD_INPUT',
        `connection.api (${call.slug}): ${(e as Error).message}`,
        { slug: call.slug, name: record.name },
      );
    }

    if (deps.uploadStaging === undefined) {
      throw new IngredientError(
        'SERVER_NOT_REACHABLE',
        'connection.api: this host cannot stage a file for a chunked upload — the walk fails closed',
        { slug: call.slug, name: record.name },
      );
    }

    // ⛔ Bounded BEFORE decrypting anything. `stagePlaintext` sizes off the
    // metadata path, so an over-ceiling file is refused without touching the
    // ciphertext — and refusing to stage means the walk never starts, so no
    // bytes leave.
    const maxBytes = Math.min(
      walkInput.spec.max_bytes ?? HTTP_CHUNKED_UPLOAD_MAX_BYTES_CEILING,
      HTTP_CHUNKED_UPLOAD_MAX_BYTES_CEILING,
    );
    let staged: { token: string; size_bytes: number };
    try {
      staged = await deps.uploadStaging.stage({
        file_ref: walkInput.file_ref,
        ...(walkInput.expect_sha256 !== undefined
          ? { expect_sha256: walkInput.expect_sha256 }
          : {}),
        max_bytes: maxBytes,
      });
    } catch (e) {
      // A content-pin mismatch lands here: the file changed between the engine
      // sizing it and this staging it. Nothing has been sent.
      throw new IngredientError(
        'BAD_INPUT',
        `connection.api (${call.slug}): cannot stage '${walkInput.file_ref}' for a chunked upload: ${(e as Error).message}`,
        { slug: call.slug, name: record.name },
      );
    }

    let run;
    try {
      run = await runChunkedUpload({
        input: walkInput,
        staged,
        connectionName: record.name,
        now,
        performPhase: (phaseParams, phaseCtx) =>
          handler(record, phaseParams, { ...call, output: {} }, phaseCtx),
      });
    } catch (e) {
      // Refused before the first request — a declaration that fails the § 8a
      // predicate at run time, an over-ceiling file, a size that no longer
      // matches the plan, or a count that does not match the one approved. No
      // bytes left, so there is nothing to record.
      if (e instanceof IngredientError) throw e;
      throw new IngredientError(
        'BAD_INPUT',
        `connection.api (${call.slug}): ${(e as Error).message}`,
        { slug: call.slug, name: record.name },
      );
    } finally {
      // ⚠ Not best-effort housekeeping — this is the owner's decrypted
      // plaintext. The boot sweep is the backstop for a SIGKILL, not a
      // substitute for disposing on every exit path including a throw.
      // A failing dispose must not mask the walk's own outcome.
      await deps.uploadStaging.dispose(staged.token).catch(() => {});
    }

    // ⛔ BEFORE the throw below, never after. § 6.3 — a walk that failed at
    // chunk k still sent k chunks to a third party, and the audit records what
    // LEFT rather than what was intended. The adapter's emit closure reads
    // these on the error path too, so this is what makes a failed upload a
    // truthful row instead of a no-op.
    ctx?.setBytes(run.bytes_in, run.bytes_out);
    // ⚠ The bytes alone cannot tell a complete upload from an abandoned one
    // that moved the same volume — and `committed_unconfirmed` is an `ok` row
    // like `committed`, so without this the § 8.1 distinction dies here.
    ctx?.setChunkedUpload?.({
      outcome: run.outcome,
      chunks_sent: run.chunks_sent,
      chunk_count: walkInput.count,
      requests: run.requests,
      requests_succeeded: run.requests_succeeded,
      requests_failed: run.requests_failed,
    });

    if (run.outcome === 'processing_failed') {
      throw new IngredientError(
        'NETWORK_ERROR',
        `Chunked upload via connection '${record.name}' was finalized, but the target reported terminal processing failure: ${run.message ?? 'no detail'}`,
        {
          slug: call.slug,
          name: record.name,
          chunks_sent: run.chunks_sent,
          bytes_sent: run.bytes_sent,
          requests: run.requests,
        },
      );
    }

    if (run.outcome === 'failed') {
      const detail = {
        slug: call.slug,
        name: record.name,
        chunks_sent: run.chunks_sent,
        bytes_sent: run.bytes_sent,
        requests: run.requests,
      };
      // ⛔ A failed FINALIZE is NOT a definite failure. Fail-closed guarantees
      // the commit request is unreachable after a bad chunk — so `failed` means
      // "never created" for every phase EXCEPT this one, where the commit
      // request did go out and its outcome is precisely what could not be
      // confirmed. Reporting it as definite invites the retry that double-posts,
      // which is the same hazard § 8.1 rules on for the poll.
      if (run.failed_phase === 'finalize') {
        throw new IngredientError(
          'ACTION_DELIVERY_UNCERTAIN',
          `Chunked upload via connection '${record.name}' sent all ${run.chunks_sent} chunk(s) but could not confirm the commit request: ${run.message ?? 'no detail'} — verify in the target system before retrying, a retry may double-post`,
          detail,
        );
      }
      // Everything else fails closed: FINALIZE was never sent, so the asset was
      // never created. Re-thrown under the code the single request produced, so
      // a 403 on chunk 3 still reads as a 403.
      const cause = run.failed_error;
      throw new IngredientError(
        cause?.code ?? 'BAD_INPUT',
        `Chunked upload via connection '${record.name}' failed at ${run.failed_phase ?? 'the walk'} after ${run.chunks_sent} of ${walkInput.count} chunk(s); no commit request was sent, so nothing was created. ${run.message ?? ''}`.trim(),
        detail,
      );
    }

    // ⚠ FINALIZE's response, and no other phase's — the INIT handle is state
    // the WALK owns and must not become a step value (§ 4.1).
    const data = {
      ...(isRecord(run.result) ? run.result : { result: run.result }),
      upload: {
        outcome: run.outcome,
        requests: run.requests,
        chunks_sent: run.chunks_sent,
        bytes_sent: run.bytes_sent,
        ...(run.message !== undefined ? { message: run.message } : {}),
      },
    };
    if (Object.keys(call.output).length === 0) {
      return data;
    }
    return mapOutput(data, call.output, call.fallback);
  };

  return handler;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
