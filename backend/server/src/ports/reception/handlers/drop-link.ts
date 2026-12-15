/** D-149 P7 § A.5.4 — `drop_link` packet handlers (GET + POST).
 *
 *  The pre-handler dispatcher in `handler.ts` already verified the
 *  bearer token, the per-IP rate limit, the post-verify daily cap, and
 *  that the cached registry row is enabled + non-revoked + non-expired.
 *  By the time these handlers run the request is authorized — the
 *  remaining work is:
 *
 *    GET (upload-form picker):
 *      1. Parse the stored `DropLinkConfig` blob.
 *      2. Build the redacted packet (strict-pick + reshape).
 *      3. Issue a per-render form-nonce (single-use; bound to endpoint).
 *      4. Render the upload form HTML in public mode.
 *
 *    POST (multipart/form-data upload):
 *      1. Parse the `multipart/form-data` body — fixed closed shape:
 *         `form_nonce` + optional `visitor_name` / `visitor_email` /
 *         `visitor_description` + `blob` (the file part).
 *      2. Single-use form-nonce consume (CSRF guard).
 *      3. Origin / Referer same-origin verify (CSRF guard).
 *      4. Per-form rolling-day cap check against the substrate per
 *         spec § A.5.4 line 779 + § DROP_BLOB_LIMITS default 50/day.
 *      5. Stream the blob to scratch while computing sha256 + size +
 *         head-bytes, then write it to the shared CAS BlobStore; abort
 *         + 413 if size_cap_bytes exceeded; abort + 415 if magic-byte
 *         detector disagrees with the visitor-reported MIME against
 *         the per-config allowlist; sanitize the filename
 *         (path-traversal defense per § T-16); persist the row.
 *      6. Encrypt visitor PII (name / email / description) via
 *         `drop-pii.ts` with AAD bound to `(endpoint_id, blob_id, field)`.
 *      7. Emit signed `drop_blob.received` audit row (one per blob per
 *         § N.3).
 *      8. Return the success page (200).
 *
 *  Spec § Must Hold I-7: blob bytes NEVER traverse Recued's cloud. The
 *  request thread streams visitor → user's server scratch → local CAS
 *  directly via `writeDropBlobStream`.
 *
 *  Spec § Must Hold I-12: visitor writes are async — the substrate
 *  persists the metadata row + returns success; engine-side reactive
 *  trigger fires the `data.file` entity creation + optional virus-scan
 *  recipe off-thread. */

import { randomBytes, randomUUID } from 'node:crypto';
import { readLiveReceptionEndpoint } from '../endpoint-authority.js';
import { admitDropBlob } from '../drop-admission.js';
import { verifyReceptionSameOrigin } from './same-origin.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import { extractMultipartBoundary, parseMultipartForm } from '../multipart-form.js';
import {
  DROP_LINK_DEFAULT_SUBMIT_BUTTON_LABEL,
  DROP_LINK_DEFAULT_SUCCESS_MESSAGE,
  DROP_LINK_VISITOR_DESCRIPTION_MAX,
  DROP_LINK_VISITOR_EMAIL_MAX,
  DROP_LINK_VISITOR_NAME_MAX,
  isDocumentUploadEndpoint,
  isFileVersionRequestEndpoint,
  validateDropLinkConfig,
  validateDropLinkUpload,
  type DropLinkProcessingOutcome,
  type DropLinkUploadInput,
  type DropLinkUploadValidationFailure,
  type RedactedPacketBuildAuditEvent,
  type TrustFooterDeploymentMode,
  type VisitorReceiptFieldEcho,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { buildReceptionPacket } from '../redacted-packet.js';
import { resolveReceptionTrustFooter } from './trust-footer.js';
import { resolveVisitorReceipt } from './visitor-receipt.js';
import {
  buildDropLinkPacketRawInput,
  buildDropLinkSourceView,
  parseDropLinkConfig,
} from '../transformations/drop-link.js';
import { sanitizeFilename, writeDropBlobStream } from '../drop-blob-storage.js';
import { sealDropBlobPiiField } from '../drop-pii.js';
import {
  renderDropLinkErrorHtml,
  renderDropLinkHtml,
  renderDropLinkPlaceholderHtml,
  renderDropLinkSuccessHtml,
  type DropLinkRenderInput,
} from './drop-link-render.js';
import {
  RECEPTION_DROP_UPLOADER_SRC,
  RECEPTION_DROP_UPLOADER_SRI,
} from '../static-assets.js';
import type { ReceptionEndpointContext } from '../redacted-packet.js';
import type { ReceptionKindHandler } from './types.js';
import type { PublicEndpointRegistryStore } from '../../../storage/public-endpoint-registry-store.js';
import type { DropBlobInsertInput, DropBlobStore } from '../../../storage/reception-drop-store.js';
import type { BlobStore } from '../../../storage/blob-store.js';

// ────────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────────

/** Surrounding-fields cap. The blob itself has its own size_cap;
 *  surrounding text fields combined (name + email + description +
 *  form_nonce + boundary overhead) shouldn't exceed this. The handler
 *  parses these BEFORE the file part to enforce. */
const MAX_TEXT_FIELDS_BYTES = 16 * 1024;


/** Form-nonce TTL — visitors have 30 minutes to upload after loading.
 *  Mirrors the intake_form nonce. */
export const DROP_LINK_NONCE_TTL_MS = 30 * 60 * 1000;

/** Bytes of entropy for the per-render CSP script nonce. Its own constant
 *  because it is a DIFFERENT thing from the single-use form nonce (which the
 *  shared bounded store now mints) — the two only ever coincidentally shared a
 *  size. */
const CSP_SCRIPT_NONCE_BYTES = 24;


// ────────────────────────────────────────────────────────────────
// Form-nonce store (in-memory, per-process)
// ────────────────────────────────────────────────────────────────

export interface DropLinkNonceStore {
  issue(endpoint_id: string, now: number): string;
  consume(endpoint_id: string, nonce: string, now: number): boolean;
}

/** ⚠ NO `maxPerScope`: the scope is `endpoint_id`, shared by every concurrent
 *  visitor to this door. A per-scope cap would let the Nth visitor evict the
 *  first visitor's nonce. See `bounded-nonce-store.ts`. */
export const createInMemoryDropLinkNonceStore = (): DropLinkNonceStore => {
  const store = createBoundedNonceStore<null>({ ttlMs: DROP_LINK_NONCE_TTL_MS });
  return {
    issue: (endpoint_id, now) => store.issue(endpoint_id, now, null),
    consume: (endpoint_id, nonce, now) =>
      store.consume(endpoint_id, nonce, now) !== null,
  };
};

// ────────────────────────────────────────────────────────────────
// Response helpers
// ────────────────────────────────────────────────────────────────

/** D-172 step 5c — the drop page's Content-Security-Policy, delivered via the
 *  RESPONSE HEADER (nonces are robust in the header, spotty in `<meta>`). The
 *  full strict policy minus `script-src`, which is parameterized: a per-render
 *  `'nonce-<random>'` admits ONLY the one SRI-pinned uploader `<script>` (the GET
 *  render), `'none'` on every JS-free page (success / error / placeholder). Any
 *  other script — inline OR same-origin without the nonce — stays blocked, so the
 *  page is inert to injection except the single uploader. */
const buildDropLinkCsp = (scriptNonce?: string): string => {
  const scriptSrc = scriptNonce !== undefined ? `'nonce-${scriptNonce}'` : `'none'`;
  return [
    `default-src 'self'`,
    `img-src 'self' http: https: data:`,
    `style-src 'self'`,
    `script-src ${scriptSrc}`,
    `frame-ancestors 'none'`,
    `base-uri 'none'`,
    `form-action 'self'`,
    `object-src 'none'`,
  ].join('; ');
};

export const writeDropHtmlResponse = (
  res: ServerResponse,
  body: string,
  status = 200,
  scriptNonce?: string,
): void => {
  res.statusCode = status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('content-security-policy', buildDropLinkCsp(scriptNonce));
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-length', String(Buffer.byteLength(body, 'utf8')));
  res.end(body);
};

const writeHtmlResponse = writeDropHtmlResponse;

const writeErrorPage = (
  res: ServerResponse,
  display_name: string,
  message: string,
  status: number,
): void => {
  writeHtmlResponse(res, renderDropLinkErrorHtml({ display_name, message }), status);
};

// ────────────────────────────────────────────────────────────────
// Bearer extract (mirrors intake_form / dispatcher)
// ────────────────────────────────────────────────────────────────

const extractBearer = (req: IncomingMessage): string => {
  const url = new URL(req.url ?? '/', 'http://x');
  const q = url.searchParams.get('t');
  if (q && q.length > 0) return q;
  const headerToken = req.headers['x-recued-endpoint-token'];
  if (typeof headerToken === 'string' && headerToken.length > 0) return headerToken;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice('Bearer '.length).trim();
  }
  return '';
};

// ────────────────────────────────────────────────────────────────
// Origin / Referer verification (CSRF guard)
// ────────────────────────────────────────────────────────────────

const verifyOrigin = verifyReceptionSameOrigin;

// ────────────────────────────────────────────────────────────────
// Multipart input
// ────────────────────────────────────────────────────────────────

export { extractMultipartBoundary };

const ALLOWED_TEXT_FIELD_NAMES: ReadonlySet<string> = new Set([
  'form_nonce',
  'visitor_name',
  'visitor_email',
  'visitor_description',
]);

export const parseMultipartUpload = (input: Pick<Parameters<typeof parseMultipartForm>[0],
  'req' | 'boundary' | 'onTextField' | 'onFilePart'>): Promise<void> =>
  parseMultipartForm({
    ...input,
    fileField: 'blob',
    textFields: ALLOWED_TEXT_FIELD_NAMES,
    maxTextBytes: MAX_TEXT_FIELDS_BYTES,
  });

// ────────────────────────────────────────────────────────────────
// GET handler
// ────────────────────────────────────────────────────────────────

export interface DropLinkGetHandlerDeps {
  readonly canReceiveDocumentUpload?: (endpoint_id: string) => boolean;
  readonly getStore: () => PublicEndpointRegistryStore;
  readonly getDropLinkNonceStore: () => DropLinkNonceStore;
  readonly now: () => number;
  readonly emitAudit?: (event: RedactedPacketBuildAuditEvent) => string | undefined;
  /** D-149 P12 § A.20.7 — deployment mode for the Public Trust Footer.
   *  Boot-constant derived in `bin.ts` from the public base URL host
   *  (`isProDdnsHost`). Absent ⇒ the handler renders no trust footer. */
  readonly receptionDeploymentMode?: TrustFooterDeploymentMode;
}

export const createDropLinkPacketHandler = (
  deps: DropLinkGetHandlerDeps,
): ReceptionKindHandler => {
  return async (req: IncomingMessage, res: ServerResponse, endpoint: ReceptionEndpointContext) => {
    const endpoint_id = endpoint.endpoint_id;
    if (!endpoint_id) {
      writeHtmlResponse(res, renderDropLinkPlaceholderHtml(), 503);
      return;
    }
    if (deps.canReceiveDocumentUpload?.(endpoint_id) === false) {
      writeErrorPage(res, 'this drop link', 'This upload link is no longer available. Ask for a new link.', 410);
      return;
    }

    const row = deps.getStore().findById(endpoint_id);
    if (!row) {
      writeHtmlResponse(res, renderDropLinkPlaceholderHtml(), 503);
      return;
    }
    const config = parseDropLinkConfig(row.metadata);
    if (!config) {
      writeHtmlResponse(res, renderDropLinkPlaceholderHtml(), 503);
      return;
    }

    const now = deps.now();
    const source = buildDropLinkSourceView(config);
    const rawInput = buildDropLinkPacketRawInput(source);
    const opts: Parameters<typeof buildReceptionPacket>[3] = {
      now,
      randomToken: () => randomUUID(),
      ...(deps.emitAudit !== undefined ? { emitAudit: deps.emitAudit } : {}),
    };
    // Defense in depth — substrate strict-picks at packet build.
    buildReceptionPacket('drop_link_packet', rawInput, endpoint, opts);

    const nonce = deps.getDropLinkNonceStore().issue(endpoint_id, now);
    const bearer = extractBearer(req);

    // D-149 P12 § A.20.7 — resolve the Public Trust Footer (reads the
    // per-server toggle off the reception_page singleton).
    const trust_footer =
      deps.receptionDeploymentMode !== undefined
        ? resolveReceptionTrustFooter({
            store: deps.getStore(),
            deployment_mode: deps.receptionDeploymentMode,
          })
        : null;

    // D-172 step 5c — a fresh per-render CSP nonce admits the ONE SRI-pinned
    // resumable-uploader script (progressive enhancement over the JS-free form).
    // DISTINCT from `form_nonce` (the single-use anti-replay upload token above).
    const scriptNonce = randomBytes(CSP_SCRIPT_NONCE_BYTES).toString('base64');

    const renderInput: DropLinkRenderInput = {
      display_name: config.display_name,
      document_request: isDocumentUploadEndpoint(row) || isFileVersionRequestEndpoint(row),
      ...(config.instructions ? { instructions: config.instructions } : {}),
      visitor_name_requirement: config.required_visitor_fields.name,
      visitor_email_requirement: config.required_visitor_fields.email,
      visitor_description_requirement: config.required_visitor_fields.description,
      submit_button_label:
        config.submit_button_label ?? DROP_LINK_DEFAULT_SUBMIT_BUTTON_LABEL,
      size_cap_bytes: config.size_cap_bytes,
      allowed_mime_types: config.allowed_mime_types,
      endpoint_id,
      bearer_secret: bearer,
      form_nonce: nonce,
      trust_footer,
      uploader_script: {
        nonce: scriptNonce,
        src: RECEPTION_DROP_UPLOADER_SRC,
        integrity: RECEPTION_DROP_UPLOADER_SRI,
      },
    };

    writeHtmlResponse(res, renderDropLinkHtml(renderInput), 200, scriptNonce);
  };
};

// ────────────────────────────────────────────────────────────────
// POST upload handler
// ────────────────────────────────────────────────────────────────

export interface DropLinkUploadHandlerDeps {
  readonly canReceiveDocumentUpload?: (endpoint_id: string) => boolean;
  readonly getStore: () => PublicEndpointRegistryStore;
  readonly getPepper: () => Buffer;
  /** Trust the forwarded public scheme only behind the configured proxy. */
  readonly trustForwardedProto?: boolean;
  readonly getDropBlobStore: () => DropBlobStore;
  readonly getBlobStore: () => BlobStore;
  readonly getDropLinkNonceStore: () => DropLinkNonceStore;
  readonly getDropBlobPiiKey: () => Uint8Array;
  readonly getDropBlobsRoot: () => string;
  readonly auditLog: AuditLogStore;
  readonly now: () => number;
  /** D-149 § A.20.3 / § A.20.7 — deployment mode for the Public Trust
   *  Footer carried in the Visitor Receipt's `privacy_footer` slot.
   *  Absent ⇒ the receipt renders without a privacy footer. */
  readonly receptionDeploymentMode?: TrustFooterDeploymentMode;
  /** D-149 § Must Hold I-5 — drop the visitor-facing registry-cache entry
   *  when a `one_time` link self-revokes on a clean upload. The rpc
   *  `endpoint.revoke` path fires `reception.endpoint_changed` →
   *  `registryCache.invalidate`; this in-handler revoke bypasses the bus,
   *  so without an explicit invalidate the dispatcher keeps serving the
   *  stale enabled entry (and accepting further uploads) for up to
   *  `REGISTRY_CACHE_STALENESS_MS` (60s) — defeating `one_time`. Absent ⇒
   *  the handler relies on the staleness ceiling alone. */
  readonly invalidateRegistryCache?: (endpoint_id: string) => void;
}

export interface ChecklistDropUpload {
  readLiveEndpoint: () => import('@recued/contracts').EndpointSummary | null;
  nonceScope: string;
  returnHref: string;
}

export const createDropLinkUploadHandler = (
  deps: DropLinkUploadHandlerDeps,
): ((req: IncomingMessage, res: ServerResponse, endpoint: ReceptionEndpointContext, checklist?: ChecklistDropUpload) => Promise<void>) => {
  return async (req, res, endpoint, checklist) => {
    const writeErrorPage = (response: ServerResponse, display_name: string, message: string, status: number) =>
      writeHtmlResponse(response, renderDropLinkErrorHtml({ display_name, message,
        ...(checklist ? { return_href: checklist.returnHref } : {}) }), status);
    const endpoint_id = endpoint.endpoint_id;
    if (!endpoint_id) {
      writeErrorPage(res, 'this drop link', 'Upload unavailable.', 503);
      return;
    }
    if (req.method !== 'POST') {
      writeErrorPage(res, 'this drop link', 'Method not allowed.', 405);
      return;
    }
    if (!verifyOrigin(req, deps.trustForwardedProto === true)) {
      writeErrorPage(res, 'this drop link', 'Upload blocked by origin policy.', 403);
      return;
    }

    const liveEndpoint = checklist?.readLiveEndpoint ?? (() => deps.canReceiveDocumentUpload?.(endpoint_id) === false
      ? null : readLiveReceptionEndpoint(req, endpoint_id, 'drop_link', deps));
    const row = liveEndpoint();
    if (!row) {
      writeErrorPage(res, 'this drop link', 'This upload link is no longer available. Ask for a new link.', 410);
      return;
    }
    const config = parseDropLinkConfig(row.metadata);
    if (!config) {
      writeErrorPage(res, 'this drop link', 'Upload unavailable.', 503);
      return;
    }
    const display_name = config.display_name;

    const persist = (input: DropBlobInsertInput): boolean => {
      const result = admitDropBlob({ registry: deps.getStore(), drops: deps.getDropBlobStore(),
        input, now: deps.now(), authorize: () => liveEndpoint() !== null });
      if ('conflict' in result) {
        if (result.conflict === 'not_authorized') {
          writeErrorPage(res, display_name, 'This upload link is no longer available. Ask for a new link.', 410);
        } else {
          res.setHeader('Retry-After', '3600');
          writeErrorPage(res, display_name, 'This drop link has hit its daily upload limit. Please try again tomorrow.', 429);
        }
        return false;
      }
      if (result.one_time_consumed) deps.invalidateRegistryCache?.(endpoint_id);
      return true;
    };

    const boundary = extractMultipartBoundary(req.headers['content-type']);
    if (!boundary) {
      writeErrorPage(res, display_name, 'Upload must be multipart/form-data.', 400);
      return;
    }

    const now = deps.now();

    // Per-day cap pre-check. Substrate's per_endpoint_daily_cap kicks
    // in at the dispatcher; the per-config knob can clamp tighter (or
    // looser; the substrate-side default is 50/day). We re-check here
    // against the per-config `max_uploads_per_endpoint_per_day`.
    const DAY_MS = 24 * 60 * 60 * 1000;
    const dayCount = deps.getDropBlobStore().countWithinWindow({
      endpoint_id,
      window_start_at: now - DAY_MS,
      now,
    });
    if (dayCount >= config.max_uploads_per_endpoint_per_day) {
      res.setHeader('Retry-After', '3600');
      writeErrorPage(
        res,
        display_name,
        'This drop link has hit its daily upload limit. Please try again tomorrow.',
        429,
      );
      return;
    }

    // Parse multipart — buffer the leading text fields + stream the
    // blob to disk while computing sha256 + size + magic-byte signature.
    //
    // Codex review P1 #2 fold (2026-05-13) — `form_nonce` is consumed
    // INSIDE `onTextField` as soon as it arrives. A well-formed POST
    // emits the hidden form_nonce field BEFORE the blob part (the
    // renderer places it first in the form), so a valid visitor flow
    // never streams the blob with a bad nonce. A crafted POST that
    // reorders parts to send the blob first is still safe: any failure
    // path (bad / missing / replayed nonce, oversize text field,
    // truncated stream) blows away the temp+final blob in the outer
    // cleanup below so no orphaned files survive on disk.
    const textFields: Record<string, string> = {};
    const blob_id = randomUUID();
    type WriteResult = Awaited<ReturnType<typeof writeDropBlobStream>>;
    let blobResult: WriteResult | null = null;
    let blobMimeReported: string | null = null;
    let blobFilenameRaw: string | null = null;
    let parseError: { code: 'parse'; message: string; status: number } | null = null;
    let nonceConsumed = false;
    try {
      await parseMultipartUpload({
        req,
        boundary,
        onTextField: (name, value) => {
          if (name === 'visitor_name' && value.length > DROP_LINK_VISITOR_NAME_MAX) {
            throw new Error('visitor_name_too_long');
          }
          if (name === 'visitor_email' && value.length > DROP_LINK_VISITOR_EMAIL_MAX) {
            throw new Error('visitor_email_too_long');
          }
          if (
            name === 'visitor_description' &&
            value.length > DROP_LINK_VISITOR_DESCRIPTION_MAX
          ) {
            throw new Error('visitor_description_too_long');
          }
          if (name === 'form_nonce') {
            if (nonceConsumed) throw new Error('duplicate_form_nonce');
            const ok = deps.getDropLinkNonceStore().consume(checklist?.nonceScope ?? endpoint_id, value, now);
            nonceConsumed = true;
            if (!ok) throw new Error('invalid_form_nonce');
          }
          textFields[name] = value;
        },
        onFilePart: async (part) => {
          // Require the single-use form_nonce part BEFORE the blob part. The
          // renderer always emits form_nonce first, so a legitimate visitor
          // passes; a crafted blob-first POST is rejected HERE — before the
          // bytes are streamed into the CAS — so a bad/absent nonce can no
          // longer orphan a CAS blob (the prior behavior left it for sweep).
          if (!nonceConsumed) throw new Error('nonce_required_before_blob');
          blobMimeReported = part.content_type ?? '';
          blobFilenameRaw = part.filename;
          blobResult = await writeDropBlobStream(part.stream, {
            drop_blobs_root: deps.getDropBlobsRoot(),
            blobs: deps.getBlobStore(),
            size_cap_bytes: config.size_cap_bytes,
            now,
          });
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'size_cap_exceeded') {
        parseError = { code: 'parse', message: 'Upload exceeded the size cap.', status: 413 };
      } else if (message === 'text_fields_too_large' || message === 'prefile_buffer_overflow') {
        parseError = { code: 'parse', message: 'Upload metadata too large.', status: 413 };
      } else if (
        message === 'visitor_name_too_long' ||
        message === 'visitor_email_too_long' ||
        message === 'visitor_description_too_long'
      ) {
        parseError = { code: 'parse', message: 'Upload metadata too long.', status: 400 };
      } else if (
        message === 'invalid_form_nonce' ||
        message === 'duplicate_form_nonce' ||
        message === 'nonce_required_before_blob'
      ) {
        parseError = {
          code: 'parse',
          message: 'This upload form is stale. Please reload the page and try again.',
          status: 400,
        };
      } else {
        parseError = { code: 'parse', message: 'Upload could not be parsed.', status: 400 };
      }
    }

    if (parseError) {
      writeErrorPage(res, display_name, parseError.message, parseError.status);
      return;
    }
    if (!blobResult) {
      writeErrorPage(res, display_name, 'Upload missing a file part.', 400);
      return;
    }
    if (!liveEndpoint()) {
      writeErrorPage(res, display_name, 'This upload link is no longer available. Ask for a new link.', 410);
      return;
    }
    if (!nonceConsumed) {
      // Reached the end of the multipart payload without ever seeing
      // form_nonce — treat as a stale / crafted POST. The CAS blob is
      // left for the D-172 caller-derived keep-set sweep rather than
      // deleted inline, because identical bytes may already be shared.
      writeErrorPage(
        res,
        display_name,
        'This upload form is stale. Please reload the page and try again.',
        400,
      );
      return;
    }
    const blob: WriteResult = blobResult;

    // Filename sanitize.
    const filename_sanitized = sanitizeFilename(blobFilenameRaw ?? '');
    if (filename_sanitized === null) {
      // Persist with `'rejected_filename'` to record the attempt in
      // Mary's abuse inbox; return a 400 so the visitor sees the
      // failure but the substrate retains the row.
      try {
        if (!persist({
          blob_id,
          endpoint_id,
          uploaded_at: now,
          source_ip_hash: null,
          visitor_email_encrypted: null,
          visitor_name_encrypted: null,
          visitor_description_encrypted: null,
          filename_sanitized: '(rejected)',
          mime_type_reported: blobMimeReported ?? '',
          mime_type_detected: '',
          size_bytes: 0,
          content_hash: '',
          storage_path: '',
          processing_outcome: 'rejected_filename',
        })) return;
      } catch {
        /* swallow */
      }
      writeErrorPage(res, display_name, 'Filename is invalid.', 400);
      return;
    }

    // Build the upload input + run the validator (covers MIME +
    // size + filename + visitor-field requirements).
    const uploadInput: DropLinkUploadInput = {
      ...(textFields.visitor_name ? { visitor_name: textFields.visitor_name } : {}),
      ...(textFields.visitor_email ? { visitor_email: textFields.visitor_email } : {}),
      ...(textFields.visitor_description
        ? { visitor_description: textFields.visitor_description }
        : {}),
      mime_type_reported: blobMimeReported ?? '',
      filename: filename_sanitized,
      size_bytes: blob.size_bytes,
    };
    const validationFailures = validateDropLinkUpload(uploadInput, config);

    // Magic-byte cross-check — server-detected MIME MUST match the
    // visitor-reported MIME AND be in the per-config allowlist. The
    // validator already gates the reported MIME against the allowlist;
    // the magic-byte detector adds a payload-vs-claim check (a
    // disguised .exe renamed .pdf fails here).
    const reported = blobMimeReported ?? '';
    const detected = blob.mime_detected;
    const magicMismatch =
      detected === null ||
      (reported.length > 0 && detected !== (reported as typeof detected));

    // Map first validation failure to a processing outcome the abuse
    // inbox can sort by.
    const outcomeFromFailure = (
      f: DropLinkUploadValidationFailure,
    ): DropLinkProcessingOutcome => {
      switch (f.code) {
        case 'size_cap_exceeded':
          return 'rejected_size';
        case 'mime_type_not_allowed':
          return 'rejected_mime';
        case 'filename_invalid':
          return 'rejected_filename';
        case 'visitor_email_domain_rejected':
          return 'rejected_domain';
        default:
          return 'failed';
      }
    };

    let outcome: DropLinkProcessingOutcome = 'pending';
    if (validationFailures.length > 0) {
      outcome = outcomeFromFailure(validationFailures[0]!);
    } else if (magicMismatch) {
      outcome = 'rejected_mime';
    }

    // Encrypt PII.
    const key = deps.getDropBlobPiiKey();
    const [
      visitor_email_encrypted,
      visitor_name_encrypted,
      visitor_description_encrypted,
    ] = await Promise.all([
      sealDropBlobPiiField({
        key,
        endpoint_id,
        blob_id,
        field: 'visitor_email',
        plaintext: textFields.visitor_email ?? null,
      }),
      sealDropBlobPiiField({
        key,
        endpoint_id,
        blob_id,
        field: 'visitor_name',
        plaintext: textFields.visitor_name ?? null,
      }),
      sealDropBlobPiiField({
        key,
        endpoint_id,
        blob_id,
        field: 'visitor_description',
        plaintext: textFields.visitor_description ?? null,
      }),
    ]);

    // Persist the metadata row regardless of outcome. Mary's abuse
    // inbox reads rejected outcomes for review; engine reactive
    // trigger fires only on `'pending'`.
    if (!persist({
      blob_id,
      endpoint_id,
      uploaded_at: now,
      source_ip_hash: null, // dispatcher writes the per-IP hash to the access log
      visitor_email_encrypted,
      visitor_name_encrypted,
      visitor_description_encrypted,
      filename_sanitized,
      mime_type_reported: reported,
      mime_type_detected: detected ?? '',
      size_bytes: blob.size_bytes,
      content_hash: blob.content_hash,
      storage_path: blob.relative_path,
      scan_status: 'unscanned',
      processing_outcome: outcome,
    })) return;

    // Signed `drop_blob.received` audit row per § N.3 (one per upload).
    try {
      await deps.auditLog.logActivity({
        activity_id: `drop_blob.received-${now}-${blob_id}`,
        timestamp: now,
        action: 'drop_blob.received',
        target: endpoint_id,
        detail: JSON.stringify({
          blob_id,
          processing_outcome: outcome,
          content_hash: blob.content_hash,
          size_bytes: blob.size_bytes,
          mime_type_reported: reported,
          mime_type_detected: detected,
        }),
        reserve: true,
      });
    } catch {
      // Audit failure must not block the success page — row is persisted.
    }

    // Validator failure surfaces a 400 with the first failure's detail
    // (matches the intake_form posture). Magic-mismatch + size-cap
    // outcomes also return error pages so the visitor sees the rejection.
    if (validationFailures.length > 0) {
      writeErrorPage(res, display_name, validationFailures[0]!.detail, 400);
      return;
    }
    if (magicMismatch) {
      writeErrorPage(res, display_name, 'Uploaded file type did not match what was declared.', 415);
      return;
    }

    if (checklist) {
      res.statusCode = 303;
      res.setHeader('Location', checklist.returnHref);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.end();
      return;
    }

    const successMessage = config.success_message ?? DROP_LINK_DEFAULT_SUCCESS_MESSAGE;

    // D-149 § A.20.3 — Visitor Receipt. Echoes the visitor-submitted
    // PII fields (verbatim) + the sanitized filename; `null` when the
    // endpoint's `visitor_receipt` config is absent / disabled. Reached
    // only on a clean upload (validator passed + magic-byte match).
    const fieldsEcho: VisitorReceiptFieldEcho[] = [];
    if (textFields.visitor_name) {
      fieldsEcho.push({ label: 'Name', value: textFields.visitor_name });
    }
    if (textFields.visitor_email) {
      fieldsEcho.push({ label: 'Email', value: textFields.visitor_email });
    }
    if (textFields.visitor_description) {
      fieldsEcho.push({ label: 'Description', value: textFields.visitor_description });
    }
    fieldsEcho.push({ label: 'File', value: filename_sanitized });
    const receipt = resolveVisitorReceipt({
      store: deps.getStore(),
      receptionDeploymentMode: deps.receptionDeploymentMode,
      config: config.visitor_receipt,
      reference_id: blob_id,
      submitted_at: now,
      endpoint_kind: 'drop_link',
      fields_echo: fieldsEcho,
    });

    writeHtmlResponse(
      res,
      renderDropLinkSuccessHtml({
        display_name,
        success_message: successMessage,
        receipt,
      }),
      200,
    );
  };
};

// ────────────────────────────────────────────────────────────────
// Default fallback (deps-absent stub)
// ────────────────────────────────────────────────────────────────

/** Substrate-compatible default handler — registered in
 *  `handlers/index.ts`. The dispatcher in `handler.ts` re-binds the
 *  handler with deps at boot; this default is the deps-absent fallback
 *  + preserves the substrate-wide 503 JSON contract the P2 stub
 *  shipped. */
export const handleDropLinkPacket: ReceptionKindHandler = async (
  _req,
  res,
  _endpoint,
) => {
  res.statusCode = 503;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: { code: 'not_implemented' } }));
};

// Internal helper exposed for tests.
export { parseDropLinkConfig, validateDropLinkConfig };
