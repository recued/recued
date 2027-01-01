/** D-149 P6 § A.5.3 — `intake_form` packet handlers (GET + POST).
 *
 *  The pre-handler dispatcher in `handler.ts` already verified the
 *  bearer token, the per-IP rate limit, the post-verify daily cap, and
 *  that the cached registry row is enabled + non-revoked + non-expired.
 *  By the time these handlers run the request is authorized — the only
 *  work left is:
 *
 *    GET (slot-picker analog):
 *      1. Parse the stored `IntakeFormConfig` blob.
 *      2. Build the redacted packet (strict-pick + reshape).
 *      3. Issue a per-render form-nonce (single-use; bound to endpoint).
 *      4. Render the form HTML in public mode (closed-list field types).
 *
 *    POST (submission):
 *      1. Parse `application/x-www-form-urlencoded` body.
 *      2. Single-use form-nonce consume (CSRF guard).
 *      3. Origin / Referer same-origin verify (CSRF guard).
 *      4. Honeypot check (`'spam'` outcome when tripped).
 *      5. Domain-allowlist check (`'rejected_domain'` outcome when tripped).
 *      6. Per-field validation against the form_definition schema.
 *      7. Encrypt PII via `form-pii.ts` AAD-bound to `(endpoint, id, field)`.
 *      8. Insert `reception_form_submission` row.
 *      9. For a paired pending row, run the paired recipe through the
 *         D-207 gated runner (`coordinatePairedRun`).
 *     10. Emit signed `form_submission.received` audit row.
 *     11. Return the success page (or redirect_url_after_submit when set).
 *
 *  Engine-side reactive trigger fires on the row insert; the engine
 *  path handles target-entity creation (`task` / `note` / `commitment` /
 *  `inbox_item`) + reactive recipe dispatch + notification per
 *  `submission_processing_rule`. Substrate never blocks the visitor
 *  thread on engine work (§ Must Hold I-12).
 *
 *  Privacy contract (§ A.5.3 lines 760-762): the visitor sees only the
 *  visitor-visible form fields + the configured display name +
 *  instructions + submit button. User-only metadata never crosses the
 *  packet boundary; user_only_field_names + per_field_visibility maps
 *  stay server-side at every step.
 *
 *  Spec: D-149 § A.5.3 + § Must Hold I-12 + I-12b + § N.6. */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { extractReceptionBearer as extractBearer, readLiveReceptionEndpoint } from '../endpoint-authority.js';
import { verifyReceptionSameOrigin } from './same-origin.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import { ROOM_FOR_MANY, type VisitorOf } from '../../../network/visitor.js';
import type { ReceptionSaleRefusal } from '../../../reception-recipe-runner.js';
import {
  validateIntakeFormSubmission,
  intakeFormChoiceText,
  intakeFormFieldsForRequestType,
  intakeFormRequestType,
  intakeFormTargetForRequestType,
  intakeRequestedItemLabels,
  isReceptionFormPairBinding,
  receptionPairBindingEquals,
  INTAKE_FORM_DEFAULT_SUBMIT_BUTTON_LABEL,
  INTAKE_FORM_DEFAULT_SUCCESS_MESSAGE,
  INTAKE_FORM_REQUESTED_ITEMS_MAX,
  type EndpointSummary,
  type IntakeFormConfigField,
  type IntakeFormSubmissionInput,
  type IntakeFormSubmissionProcessingOutcome,
  type IntakeFormConfig,
  type ReceptionFormPairBinding,
  type RedactedPacketBuildAuditEvent,
  type TrustFooterDeploymentMode,
  type VisitorReceiptFieldEcho,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { buildReceptionPacket } from '../redacted-packet.js';
import { resolveReceptionTrustFooter } from './trust-footer.js';
import { resolveVisitorReceipt } from './visitor-receipt.js';
import type { BookingIntakeAccess } from '../booking-intake.js';
import { mintVisitorLookupPath } from './visitor-lookup-mint.js';
import type { ReceptionManageCredentialStore }
  from '../../../storage/reception-manage-credential-store.js';
import {
  buildIntakeFormPacketRawInput,
  buildIntakeFormSourceView,
  parseIntakeFormConfig,
  type IntakeFormReviewSnapshot,
} from '../transformations/intake-form.js';
import { sealFormSubmissionField } from '../form-pii.js';
import { resolveIntakeCalendarSlots, visibleFieldTypeMap } from '../processors/intake-destination-mapping.js';
import {
  INTAKE_DRAFT_TTL_MS,
  intakeDraftHash,
  makeIntakeDraftToken,
  type IntakeDraftAnswers,
  type IntakeDraftItemRow,
  type IntakeDraftRef,
  type IntakeDraftStore,
} from '../../../storage/reception-intake-drafts.js';
import { requestedItemInputNames } from './intake-requested-items.js';
import {
  INTAKE_DRAFT_PARAM,
  SAVE_INTAKE_DRAFT_PARAM,
  CHOOSE_INTAKE_REQUEST_TYPE_PARAM,
  renderIntakeDraftSavedHtml,
  renderIntakeFormHtml,
  renderIntakeFormPlaceholderHtml,
  renderIntakeFormErrorHtml,
  renderIntakeFormSuccessHtml,
} from './intake-form-render.js';
import type { ReceptionOutputBlock } from './reception-page-render.js';
import type { ReceptionEndpointContext } from '../redacted-packet.js';
import type { ReceptionKindHandler } from './types.js';
import type { PublicEndpointRegistryStore } from '../../../storage/public-endpoint-registry-store.js';
import type { FormSubmissionStore } from '../../../storage/reception-form-store.js';
import type { ReceptionIntakeRecipePairResolution } from '../intake-recipe-pair.js';
import type { StoredFileIngestInput } from '../../../collections/file/inbound-file-collection.js';
import {
  commitIntakeAttachmentSubmission, intakeAttachmentField, intakeAttachmentFingerprint, intakeAttachmentIds, intakeSubmissionKey,
  IntakeAttachmentError, prepareIntakeAttachment, readIntakeAttachmentBody,
  type IntakeAttachmentInsertResult, type IntakeAttachmentStorage, type IntakeAttachmentUpload,
} from './intake-form-attachment.js';

/** Substrate-level submission schema version, stamped on the encrypted
 *  `reception_form_submission` row. Approval-time promotion derives the
 *  destination record's `schema_version` from this sealed row, so there is
 *  still one authoritative version literal.
 *  Bumped only when `form_definition` gains versioning (D-149 § A.5.3). */
const SUBMISSION_SCHEMA_VERSION = 1;

/** Max POST body bytes. Each form field caps at 4KB (textarea); 16
 *  fields + email + nonce ⇒ comfortable ceiling at 64 KB. */
const MAX_BODY_BYTES = 64 * 1024;

// ────────────────────────────────────────────────────────────────
// Response helpers
// ────────────────────────────────────────────────────────────────

export const writeHtmlResponse = (res: ServerResponse, body: string, status = 200): void => {
  res.statusCode = status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-length', String(Buffer.byteLength(body, 'utf8')));
  res.end(body);
};

const writeErrorPage = (
  res: ServerResponse,
  display_name: string,
  message: string,
  status: number,
  heading?: string,
): void => {
  writeHtmlResponse(
    res,
    renderIntakeFormErrorHtml({ display_name, message, ...(heading ? { heading } : {}) }),
    status,
  );
};

const writeSourceRateLimitPage = (
  res: ServerResponse,
  display_name: string,
  now: number,
  retry_after_at: number,
): void => {
  res.setHeader(
    'Retry-After',
    String(Math.max(1, Math.ceil((retry_after_at - now) / 1000))),
  );
  writeErrorPage(
    res,
    display_name,
    "You've reached this form's hourly submission limit. Please try again later.",
    429,
  );
};

// ────────────────────────────────────────────────────────────────
// Form-nonce store (in-memory, per-process)
// ────────────────────────────────────────────────────────────────

/** Per-issued form-nonce stamp. The POST submit handler consumes
 *  these once + cross-checks against the registry. Keys are
 *  the nonce itself (see `bounded-nonce-store.ts`); the carried value is the
 *  source-checked pair (or explicit unpaired state) seen by GET. */
export interface IntakeFormNonceStore {
  /** Issue a fresh nonce + return the encoded form-nonce. */
  issue(
    endpoint_id: string,
    now: number,
    pair_binding?: ReceptionFormPairBinding | null,
    attachment_config_hash?: string,
    draft?: IntakeFormNonceStamp['draft'],
    request_type?: IntakeFormNonceStamp['request_type'],
  ): string;
  /** Consume a nonce — returns its immutable render stamp on a single-use
   * match within the TTL, `null` otherwise. Generic forms carry a null pair. */
  consume(endpoint_id: string, nonce: string, now: number): IntakeFormNonceStamp | null;
  peek(endpoint_id: string, nonce: string, now: number): IntakeFormNonceStamp | null;
}

export interface IntakeFormNonceStamp {
  readonly pair_binding: ReceptionFormPairBinding | null;
  readonly attachment_config_hash?: string;
  readonly draft?: {
    readonly binding: string;
    readonly ref?: Pick<IntakeDraftRef, 'draft_id' | 'revision'>;
  };
  readonly request_type?: { readonly config_hash: string; readonly value?: string };
}

/** Default TTL — visitors have 30 minutes to submit after loading. */
export const INTAKE_FORM_NONCE_TTL_MS = 30 * 60 * 1000;


/** ⚠ NO `maxPerScope`: the scope is `endpoint_id`, shared by every concurrent
 *  visitor to this form. A per-scope cap would let the Nth visitor evict the
 *  first visitor's nonce. See `bounded-nonce-store.ts`. */
export const createInMemoryIntakeFormNonceStore = (): IntakeFormNonceStore => {
  const store = createBoundedNonceStore<IntakeFormNonceStamp>({
    ttlMs: INTAKE_FORM_NONCE_TTL_MS,
  });
  const copy = (stamp: IntakeFormNonceStamp): IntakeFormNonceStamp => ({
    ...stamp, pair_binding: stamp.pair_binding === null ? null : { ...stamp.pair_binding },
    ...(stamp.draft ? { draft: {
      ...stamp.draft, ...(stamp.draft.ref ? { ref: { ...stamp.draft.ref } } : {}),
    } } : {}),
    ...(stamp.request_type ? { request_type: { ...stamp.request_type } } : {}),
  });
  return {
    issue(endpoint_id, now, pair_binding = null, attachment_config_hash, draft, request_type) {
      if (pair_binding !== null
        && !isReceptionFormPairBinding(pair_binding)) {
        throw new Error('intake form nonce: invalid pair binding');
      }
      // Copy IN and OUT — the stamp is immutable render evidence, so a caller
      // holding the original object must not be able to mutate what a later
      // consume reads back.
      return store.issue(
        endpoint_id,
        now,
        copy({ pair_binding, ...(attachment_config_hash !== undefined ? { attachment_config_hash } : {}),
          ...(draft ? { draft } : {}), ...(request_type ? { request_type } : {}) }),
      );
    },
    consume(endpoint_id, nonce, now) {
      const hit = store.consume(endpoint_id, nonce, now);
      if (hit === null) return null;
      return copy(hit.value);
    },
    peek(endpoint_id, nonce, now) {
      const hit = store.peek(endpoint_id, nonce, now);
      return hit === null ? null : copy(hit.value);
    },
  };
};

export type ResolveIntakeFormRecipePair = (input: {
  readonly endpoint_id: string;
  readonly form_config: IntakeFormConfig;
}) => ReceptionIntakeRecipePairResolution;

/** D-200 Slice 6g.13 — narrow post-insert seam. The public handler supplies no
 * recipe, economics, Seller identity, template, provider result, or URL. The
 * production adapter source-derives those inputs from the durable row/pair and
 * returns only a checked ephemeral hosted redirect after its durable fences. */
export type CoordinateIntakeFormPairedRun = (input: {
  readonly submission_id: string;
  readonly form_config: IntakeFormConfig;
}) => Promise<
  /** D-207 slice 1c — the paired recipe RAN TO COMPLETION through the Gateway. Nothing is
   *  outstanding: the visitor gets the ordinary success page and it is true.
   *
   *  This is the outcome a NON-PAYMENT door produces — a lead-capture, a support triage, a
   *  booking. It is the whole point of D-207: a public form whose recipe finished, with no
   *  payment code anywhere in the path.
   *
   *  D-207 slice 2 — `render` mode. The run's resolved `output.render` blocks ride along and
   *  are rendered INTO the success page by the shared block renderer. An empty array is the
   *  ordinary case and means exactly what it did before: a recipe that declares no output
   *  finishes, and the visitor gets the plain thank-you. */
  | { readonly kind: 'completed'; readonly render: ReadonlyArray<ReceptionOutputBlock> }
  /** D-207 slice 1c — the paired recipe HELD at the D-157 gate (`awaiting_approval`).
   *  The submission is durable and the owner will review it in the D-173 Inbox, so the
   *  ordinary success page is the HONEST answer here: "we got it, we'll be in touch".
   *  An anonymous actor is pinned to the `read` ceiling, so EVERY write a public form
   *  performs surfaces here rather than firing silently for a stranger — this is the
   *  common outcome for a door that writes, not an edge case. */
  | { readonly kind: 'held' }
  /** Could not proceed. The visitor was on a form that promised something further (a
   *  checkout) and is not getting it — so they MUST be told. See the fall-through below.
   *  `refusal` names the reason when it is one the owner can fix; the owner's notice says it. */
  | { readonly kind: 'refused'; readonly refusal?: ReceptionSaleRefusal }
>;

/** D-207 — what the owner is told when a visitor on a paired form is shown the error page
 *  (`reception-turned-away-notice.ts`). Every value is the owner's or the server's: the
 *  visitor's answers stay sealed. */
export interface IntakeFormTurnedAwayEvent {
  readonly endpoint_id: string;
  readonly submission_id: string;
  /** The form's name, as the owner wrote it. */
  readonly form_name: string;
  readonly at: number;
  readonly refusal?: ReceptionSaleRefusal;
}

/** D-207 slice 1c — the visitor-facing response for a paired submit.
 *
 *  THE SILENT-SUCCESS-PAGE BUG lived in the absence of this function. A visitor filled in a
 *  form bound to a paired recipe, submitted, and — when the recipe could not produce the
 *  redirect it promised — the handler fell straight through to the success page. They were
 *  told "thank you, we got your submission" and were NEVER ASKED TO PAY. The `catch` branch
 *  did the same, so a provider outage produced the identical lie.
 *
 *  A thank-you page is a CLAIM: "nothing is outstanding — we have what we need." Only
 *  these outcomes may make it:
 *
 *    - `completed` — the paired recipe ran to completion through the Gateway. Nothing is
 *      outstanding. This is the ordinary D-207 non-payment door (lead capture, triage).
 *    - `held` — the run is parked at the D-157 gate. The submission is durable and the
 *      owner will review it in the D-173 Inbox. "We got it, we'll be in touch" is TRUE.
 *    - `null` — an ordinary intake with no paired recipe. Success, as before.
 *
 *  And these may NOT:
 *
 *    - `refused` / `unavailable` — the submission is durable (the owner still sees it) but
 *      the visitor was promised a checkout and is not getting one, and ONLY THEY can act on
 *      that. Tell them, and tell them nothing was charged.
 *
 *  Exported so the contract is asserted against the REAL decision the handler makes, not a
 *  restatement of it in a test. */
export type IntakeFormPairedRunDisposition =
  | 'completed' | 'held' | 'refused' | 'unavailable' | null;

export type IntakeFormSubmitResponse =
  | { readonly kind: 'success' }
  | { readonly kind: 'error'; readonly status: 503 }
  /** D-207 slice 2c — the submission was NOT accepted, and on this form that
   *  cannot be hidden, so it is not hidden. 400, not 503: 503 means WE failed
   *  (the run refused, the provider was down); this means we did not take it. */
  | { readonly kind: 'rejected'; readonly status: 400; readonly message: string };

/** The domain allowlist bounced this address. The visitor is a HUMAN who will
 *  otherwise never hear another thing, and they can act on this — with a
 *  different address, or by mailing the owner. */
export const INTAKE_FORM_DOMAIN_REJECTED_MESSAGE =
  'We can’t accept submissions from that email address. '
  + 'Please try a different one, or contact us directly.';

/** The honeypot tripped. Deliberately says nothing about WHY — a bot learns
 *  nothing here it did not already have. It is worded for the case that
 *  actually matters: a real person whose password manager or screen reader
 *  filled a field they could not see. Under the silent design, that person was
 *  thanked and dropped forever. */
export const INTAKE_FORM_NOT_PROCESSED_MESSAGE =
  'We couldn’t process this submission. Nothing was sent. '
  + 'Please try again, or contact us directly.';

/** D-207 slice 2c — WHAT THE VISITOR IS TOLD. One function, so the contract is
 *  asserted against the real decision rather than a restatement of it in a test.
 *
 *  A thank-you page is a CLAIM: "nothing is outstanding — we have what we need."
 *  D-149 lets a SPAM or DOMAIN-REJECTED submission make that claim on purpose:
 *  the response carried nothing either way, so the lie cost no one anything and
 *  it stopped a bot from fingerprinting the honeypot by comparing two
 *  submissions.
 *
 *  ⛔ THAT TRADE INVERTS THE MOMENT THE RESPONSE CARRIES A PRODUCT. On a form
 *  whose paired recipe renders — a checkout button, a quote — the bot ALREADY
 *  knows it was rejected, because the product is not there. The silence is spent
 *  no matter what we do here, so it buys nothing; and its only remaining victim
 *  is the human. So on those forms, and ONLY those, rejection is honest.
 *
 *  Everywhere else the D-149 default stands untouched, because there the silence
 *  still works. That is why this takes `pair_renders_response` and not a toggle:
 *  the condition under which silence is sound is a FACT about the form, derived
 *  from the recipe, and not something anyone should have to remember to set. */
export const intakeFormSubmitResponse = (input: {
  readonly disposition: IntakeFormPairedRunDisposition;
  readonly processing_outcome: IntakeFormSubmissionProcessingOutcome;
  readonly pair_renders_response: boolean;
}): IntakeFormSubmitResponse => {
  if (input.disposition === 'refused' || input.disposition === 'unavailable') {
    return { kind: 'error', status: 503 };
  }
  if (input.pair_renders_response) {
    if (input.processing_outcome === 'rejected_domain') {
      return { kind: 'rejected', status: 400, message: INTAKE_FORM_DOMAIN_REJECTED_MESSAGE };
    }
    if (input.processing_outcome === 'spam') {
      return { kind: 'rejected', status: 400, message: INTAKE_FORM_NOT_PROCESSED_MESSAGE };
    }
  }
  // `pending` — including a run that COMPLETED or is HELD at the D-157 gate.
  // Held is durable and the owner reviews it, so "we got it" stays true.
  return { kind: 'success' };
};

const resolvePairOrUnpaired = (
  resolver: ResolveIntakeFormRecipePair | undefined,
  endpoint_id: string,
  form_config: IntakeFormConfig,
): ReceptionIntakeRecipePairResolution => resolver?.({ endpoint_id, form_config })
  ?? { kind: 'unpaired' };

const nonceMatchesCurrentPair = (
  stamp: IntakeFormNonceStamp,
  current: ReceptionIntakeRecipePairResolution,
): boolean => {
  if (current.kind === 'stale') return false;
  if (current.kind === 'unpaired') return stamp.pair_binding === null;
  return stamp.pair_binding !== null
    && receptionPairBindingEquals(stamp.pair_binding, current.binding);
};

// ────────────────────────────────────────────────────────────────
// Origin / Referer verification (CSRF guard)
// ────────────────────────────────────────────────────────────────

const verifyOrigin = verifyReceptionSameOrigin;

// ────────────────────────────────────────────────────────────────
// Body parsing
// ────────────────────────────────────────────────────────────────

const readBody = async (req: IncomingMessage): Promise<string> => {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        aborted = true;
        reject(new Error('body_too_large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => reject(err));
  });
};

/** Always-present reserved form-key set (the substrate's own fields).
 *  Field names from the form_definition extend this allowlist at parse
 *  time; an unknown key triggers a 400. */
const RESERVED_FORM_KEYS = new Set<string>(['t', 'form_nonce', 'visitor_email']);

const textInputNames = (field: IntakeFormConfigField): readonly string[] =>
  field.type === 'requested_items' ? requestedItemInputNames(field.name) : [field.name];

interface ParsedFormBody {
  /** Reserved fields (form_nonce, visitor_email) the substrate handles. */
  readonly form_nonce: string;
  readonly visitor_email: string;
  /** Per-field visitor values keyed by form_definition name. */
  readonly fields: Record<string, string | ReadonlyArray<string>>;
  /** Raw item rows retain partial answers for Save for later. */
  readonly itemRows: Record<string, readonly IntakeDraftItemRow[]>;
  readonly honeypotsTripped: ReadonlyArray<string>;
}

export const parseFormBody = (
  raw: string | URLSearchParams,
  fields: ReadonlyArray<IntakeFormConfigField>,
  honeypotNames: ReadonlySet<string>,
): ParsedFormBody | { error: 'unknown_field' | 'malformed' } => {
  const params = typeof raw === 'string' ? new URLSearchParams(raw) : raw;
  const allowedKeys = new Set([...RESERVED_FORM_KEYS, ...fields.flatMap(textInputNames), ...honeypotNames]);

  for (const [key] of params) {
    if (!allowedKeys.has(key)) {
      return { error: 'unknown_field' };
    }
  }

  const out: Record<string, string | ReadonlyArray<string>> = {};
  const itemRows: ParsedFormBody['itemRows'] = {};
  const honeypotsTripped: string[] = [];
  for (const f of fields) {
    if (honeypotNames.has(f.name)) continue;
    if (f.type === 'requested_items') {
      const [descriptionName, quantityName] = requestedItemInputNames(f.name);
      const descriptions = params.getAll(descriptionName);
      const quantities = params.getAll(quantityName);
      if (descriptions.length !== quantities.length || descriptions.length > INTAKE_FORM_REQUESTED_ITEMS_MAX) {
        return { error: 'malformed' };
      }
      if (descriptions.length) {
        itemRows[f.name] = descriptions.map((description, index) => ({ description, quantity: quantities[index]! }));
      }
      continue;
    }
    if (f.type === 'array<text>') {
      const raw = params.get(f.name);
      if (raw !== null) {
        const items = raw
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        out[f.name] = items;
      }
      continue;
    }
    if (f.type === 'boolean') {
      const raw = params.get(f.name);
      // Browsers omit the key entirely when the checkbox is unchecked;
      // present-and-empty is treated as `false`.
      if (raw === null) continue;
      out[f.name] = raw === 'true' || raw === 'on' ? 'true' : 'false';
      continue;
    }
    const raw = params.get(f.name);
    if (raw !== null) out[f.name] = raw;
  }

  for (const n of honeypotNames) {
    // `getAll`, not `get`: a bot can prefix an EMPTY duplicate of the
    // honeypot field (`website=&website=filled`) so `get` returns only
    // the leading '' and the trap never trips. Trip if ANY value is
    // non-empty.
    if (params.getAll(n).some((v) => v.length > 0)) {
      honeypotsTripped.push(n);
    }
  }

  return {
    form_nonce: params.get('form_nonce') ?? '',
    visitor_email: params.get('visitor_email') ?? '',
    fields: out,
    itemRows,
    honeypotsTripped,
  };
};

// ────────────────────────────────────────────────────────────────
// Coerce typed fields for submission validator + AEAD payload
// ────────────────────────────────────────────────────────────────

const coerceSubmissionFields = (
  parsed: Record<string, string | ReadonlyArray<string>>,
  fieldDefs: ReadonlyArray<IntakeFormConfigField>,
): Record<string, IntakeFormSubmissionInput['fields'][string]> => {
  const fieldByName = new Map<string, IntakeFormConfigField>();
  for (const f of fieldDefs) fieldByName.set(f.name, f);
  const out: Record<string, IntakeFormSubmissionInput['fields'][string]> = {};
  for (const [name, raw] of Object.entries(parsed)) {
    const def = fieldByName.get(name);
    if (!def) {
      // Unknown — validator will reject; pass through verbatim.
      out[name] = raw as string;
      continue;
    }
    if (def.type === 'number') {
      // Validator handles string-form numbers; pass through.
      out[name] = raw as string;
      continue;
    }
    if (def.type === 'boolean') {
      out[name] = raw === 'true';
      continue;
    }
    if (def.type === 'array<text>') {
      out[name] = Array.isArray(raw) ? raw : [String(raw)];
      continue;
    }
    out[name] = raw as string;
  }
  return out;
};

// ────────────────────────────────────────────────────────────────
// GET handler
// ────────────────────────────────────────────────────────────────

const visibleIntakeFields = (config: IntakeFormConfig,
  fields = config.form_definition.fields): ReadonlyArray<IntakeFormConfigField> =>
  fields.filter(field => !config.form_definition.user_only_field_names?.includes(field.name)
    && !config.anti_spam.honeypot_fields.includes(field.name));

const attachmentConfigHash = (metadata: Readonly<Record<string, unknown>>): string =>
  createHash('sha256').update(JSON.stringify(metadata)).digest('hex');

const DRAFT_UNAVAILABLE = 'This draft is no longer available. Reopen the original form link to start again.';
const DRAFT_STALE = 'This page is out of date. Reopen the form from your link and try again.';
const DRAFT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const intakeDraftBinding = (
  row: EndpointSummary, pair: ReceptionIntakeRecipePairResolution, bearer: string,
): string | undefined => pair.kind === 'stale' ? undefined : intakeDraftHash(JSON.stringify([
  row.metadata, pair.kind === 'ready' ? pair.binding : null, bearer,
]));

const currentDraftBinding = (
  row: EndpointSummary | null, resolver: ResolveIntakeFormRecipePair | undefined, bearer: string,
): string | undefined => {
  if (!row) return undefined;
  const config = parseIntakeFormConfig(row.metadata);
  return config ? intakeDraftBinding(row, resolvePairOrUnpaired(resolver, row.endpoint_id, config), bearer) : undefined;
};

export interface IntakeFormPacketHandlerDeps {
  readonly getStore: () => PublicEndpointRegistryStore;
  readonly getFormNonceStore: () => IntakeFormNonceStore;
  readonly now: () => number;
  readonly canReceiveAttachment?: boolean;
  readonly draftAccess?: { store: IntakeDraftStore; getPepper: () => Buffer };
  readonly resolveRecipePair?: ResolveIntakeFormRecipePair;
  readonly emitAudit?: (event: RedactedPacketBuildAuditEvent) => string | undefined;
  /** D-149 P12 § A.20.7 — deployment mode for the Public Trust Footer.
   *  Boot-constant derived in `bin.ts` from the public base URL host
   *  (`isProDdnsHost`). Absent ⇒ the handler renders no trust footer. */
  readonly receptionDeploymentMode?: TrustFooterDeploymentMode;
}

/** A private form's nonce is scoped to the credential and the current form
 * config. A nonce from the shared form or another booking cannot submit it. */
const intakeNonceScope = (row: EndpointSummary, access?: BookingIntakeAccess): string =>
  access ? JSON.stringify([row.endpoint_id, access.credential_id, attachmentConfigHash(row.metadata)]) : row.endpoint_id;

const renderIntakePage = (
  deps: Pick<IntakeFormPacketHandlerDeps, 'getStore' | 'getFormNonceStore' | 'now' | 'receptionDeploymentMode'>,
  row: EndpointSummary,
  config: IntakeFormConfig,
  pair: ReceptionIntakeRecipePairResolution,
  bearer: string,
  options: {
    attachment: boolean;
    draft?: { binding: string; token?: string; ref?: IntakeDraftRef };
    answers?: IntakeDraftAnswers;
    access?: BookingIntakeAccess;
  },
): string => {
  const field = intakeFormRequestType(config.form_definition);
  const selected = field && options.answers?.fields[field.name];
  const value = selected !== undefined && field?.values?.includes(selected) ? selected : undefined;
  const attachment = options.attachment ? intakeAttachmentField(visibleIntakeFields(config)) : undefined;
  const draft = options.draft;
  const configHash = field || attachment ? attachmentConfigHash(row.metadata) : undefined;
  const nonce = deps.getFormNonceStore().issue(
    intakeNonceScope(row, options.access), deps.now(), pair.kind === 'ready' ? pair.binding : null,
    attachment ? configHash : undefined,
    draft ? { binding: draft.binding,
      ...(draft.ref ? { ref: { draft_id: draft.ref.draft_id, revision: draft.ref.revision } } : {}),
    } : undefined,
    field ? { config_hash: configHash!, ...(value !== undefined ? { value } : {}) } : undefined,
  );
  return renderIntakeFormHtml({
    display_name: config.display_name,
    ...(config.instructions ? { instructions: config.instructions } : {}),
    fields: visibleIntakeFields(config, intakeFormFieldsForRequestType(config.form_definition, value)),
    ...(attachment ? { attachment_field: attachment.name } : {}),
    ...(draft ? { draft: draft.token ? { token: draft.token } : {} } : {}),
    ...(options.answers ? { answers: options.answers } : {}),
    ...(field ? { request_type: { field, ...(value !== undefined ? { value } : {}) } } : {}),
    honeypot_fields: config.anti_spam.honeypot_fields,
    visitor_email_requirement: config.required_visitor_fields.email,
    submit_button_label: config.submit_button_label ?? INTAKE_FORM_DEFAULT_SUBMIT_BUTTON_LABEL,
    endpoint_id: row.endpoint_id,
    bearer_secret: bearer,
    ...(options.access ? { private_path: options.access.action_path } : {}),
    form_nonce: nonce,
    trust_footer: deps.receptionDeploymentMode !== undefined
      ? resolveReceptionTrustFooter({ store: deps.getStore(), deployment_mode: deps.receptionDeploymentMode }) : null,
    uses_ai: pair.kind === 'ready' && pair.uses_ai,
  });
};

export const createIntakeFormPacketHandler = (
  deps: IntakeFormPacketHandlerDeps,
) => {
  return async (req: IncomingMessage, res: ServerResponse, endpoint: ReceptionEndpointContext, access?: BookingIntakeAccess) => {
    const endpoint_id = endpoint.endpoint_id;
    if (!endpoint_id) {
      writeHtmlResponse(res, renderIntakeFormPlaceholderHtml(), 503);
      return;
    }

    const row = access ? access.readEndpoint() : deps.getStore().findById(endpoint_id);
    if (!row) {
      writeHtmlResponse(res, renderIntakeFormPlaceholderHtml(), access ? 410 : 503);
      return;
    }
    const config = parseIntakeFormConfig(row.metadata);
    if (!config) {
      writeHtmlResponse(res, renderIntakeFormPlaceholderHtml(), 503);
      return;
    }

    const now = deps.now();
    const source = buildIntakeFormSourceView(
      config,
      `Submissions are rate-limited at ${config.anti_spam.rate_limit_per_ip}/hour per IP.`,
    );
    const rawInput = buildIntakeFormPacketRawInput(source);
    const opts: Parameters<typeof buildReceptionPacket>[3] = {
      now,
      randomToken: () => randomUUID(),
      ...(deps.emitAudit !== undefined ? { emitAudit: deps.emitAudit } : {}),
    };
    const built = buildReceptionPacket('intake_form_packet', rawInput, endpoint, opts);

    // The substrate-built packet exposes the visitor-visible fields the
    // RENDERER consumes; honeypot fields are intentionally absent there.
    // The renderer mixes honeypots back in from the source view at HTML
    // emit time so bots see + fill them. Visible fields are mirrored
    // from the config (closed shape) for type info; user-only fields
    // are gone by virtue of the source view's filter.
    const visibleFieldDefs = visibleIntakeFields(config);

    const pairResolution = resolvePairOrUnpaired(
      deps.resolveRecipePair,
      endpoint_id,
      config,
    );
    if (pairResolution.kind === 'stale') {
      writeHtmlResponse(res, renderIntakeFormPlaceholderHtml(), 503);
      return;
    }
    const bearer = access?.action_path ?? extractBearer(req);
    const draftToken = new URL(req.url ?? '/', 'http://x').searchParams.get(INTAKE_DRAFT_PARAM);
    const draftAccess = deps.draftAccess;
    const binding = draftAccess ? intakeDraftBinding(row, pairResolution, bearer) : undefined;
    let draftRef: IntakeDraftRef | null = null;
    let answers: IntakeDraftAnswers | undefined;
    if (draftToken !== null) {
      if (draftAccess && binding && DRAFT_TOKEN_PATTERN.test(draftToken)) {
        draftRef = draftAccess.store.find(intakeDraftHash(draftToken), endpoint_id, binding, now);
      }
      if (!draftRef || !draftAccess) {
        writeErrorPage(res, config.display_name, DRAFT_UNAVAILABLE, 410, 'Draft unavailable');
        return;
      }
      try {
        answers = await draftAccess.store.load(draftRef, now) ?? undefined;
      } catch {
        writeErrorPage(res, config.display_name, 'This draft could not be opened. Try again later.', 503, 'Draft unavailable');
        return;
      }
      const live = access ? access.readEndpoint() : readLiveReceptionEndpoint(req, endpoint_id, 'intake_form', {
        ...deps, getPepper: draftAccess.getPepper,
      });
      if (!answers || !draftAccess.store.isCurrent(draftRef, deps.now())
        || currentDraftBinding(live, deps.resolveRecipePair, bearer) !== binding) {
        writeErrorPage(res, config.display_name, DRAFT_UNAVAILABLE, 410, 'Draft unavailable');
        return;
      }
    }

    // Defense in depth — assert the substrate's redacted packet didn't
    // emit a field that's NOT in the renderer's visibleFieldDefs set.
    // (The redacted-packet substrate already strict-picks, so this is
    // tautological; the check is a no-op in production but a guard
    // rail for any future shape drift.)
    const visibleSet = new Set(visibleFieldDefs.map((f) => f.name));
    for (const vf of built.payload.form_definition.visitor_visible_fields) {
      if (!visibleSet.has(vf.name)) {
        // Substrate drift — strip the renderer's input rather than
        // emitting an inconsistent form (no half-rendered UI).
        writeHtmlResponse(res, renderIntakeFormPlaceholderHtml(), 503);
        return;
      }
    }

    writeHtmlResponse(res, renderIntakePage(deps, row, config, pairResolution, bearer, {
      attachment: deps.canReceiveAttachment === true,
      ...(binding ? { draft: { binding, ...(draftRef && draftToken !== null ? { token: draftToken, ref: draftRef } : {}) } } : {}),
      ...(answers ? { answers } : {}),
      ...(access ? { access } : {}),
    }));
  };
};

// ────────────────────────────────────────────────────────────────
// POST submit handler
// ────────────────────────────────────────────────────────────────

export interface IntakeFormSubmitHandlerDeps {
  readonly timeZone?: () => string;
  readonly issueIntakeDetails?: (submissionId: string) => string | null;
  readonly getStore: () => PublicEndpointRegistryStore;
  readonly getPepper: () => Buffer;
  /** Whether an address stands for many visitors, who then share a form's limit for one. */
  readonly visitorOf?: VisitorOf;
  /** Trust the forwarded public scheme only behind the configured proxy. */
  readonly trustForwardedProto?: boolean;
  readonly getSubmissionStore: () => FormSubmissionStore;
  readonly getFormNonceStore: () => IntakeFormNonceStore;
  readonly getFormSubmissionPiiKey: () => Uint8Array;
  readonly attachmentStorage?: IntakeAttachmentStorage;
  readonly drafts?: IntakeDraftStore;
  readonly auditLog: AuditLogStore;
  readonly now: () => number;
  readonly resolveRecipePair?: ResolveIntakeFormRecipePair;
  readonly coordinatePairedRun?: CoordinateIntakeFormPairedRun;
  /** D-207 — tell the owner each time a visitor is shown the paired-run error page. Never
   *  awaited: the visitor's page does not wait on the owner's channels. Absent ⇒ nobody is
   *  told, as before. */
  readonly noticeTurnedAway?: (event: IntakeFormTurnedAwayEvent) => void;
  /** D-149 § A.20.3 / § A.20.7 — deployment mode for the Public Trust
   *  Footer carried in the Visitor Receipt's `privacy_footer` slot.
   *  Absent ⇒ the receipt renders without a privacy footer. */
  readonly receptionDeploymentMode?: TrustFooterDeploymentMode;
  /** D-240 slice 2 — the per-record credential store the viewback link is
   *  minted from. Absent ⇒ no link is minted and the receipt renders exactly as
   *  it did before D-240, which is what every server without the store wired
   *  should see. */
  readonly getCredentialStore?: () => ReceptionManageCredentialStore;
}

const navigateIntakeForm = async (
  req: IncomingMessage, res: ServerResponse, deps: IntakeFormSubmitHandlerDeps,
  row: EndpointSummary, config: IntakeFormConfig, draftToken: string | null, choosing: boolean, access?: BookingIntakeAccess,
): Promise<void> => {
  const drafts = deps.drafts;
  const endpointId = row.endpoint_id;
  const nonceScope = intakeNonceScope(row, access);
  const chooser = intakeFormRequestType(config.form_definition);
  const fail = (message: string, status: number) =>
    writeErrorPage(res, config.display_name, message, status, choosing ? 'Couldn’t open the questions' : 'Couldn’t save draft');
  if (choosing && !chooser) {
    req.resume();
    fail('This form has no request type question.', 400);
    return;
  }
  if (!drafts && (!choosing || draftToken !== null)) {
    req.resume();
    fail('Saving a draft is temporarily unavailable.', 503);
    return;
  }
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    req.resume();
    fail('Reopen the form from its link and try again.', 415);
    return;
  }
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(await readBody(req));
  } catch {
    req.resume();
    fail('These answers are too large.', 413);
    return;
  }
  const fields = visibleIntakeFields(config);
  const parsed = parseFormBody(params, fields, new Set(config.anti_spam.honeypot_fields));
  if ('error' in parsed || parsed.honeypotsTripped.length || !/^[a-f0-9]{48}$/.test(parsed.form_nonce)) {
    fail('Reopen the form from its link and try again.', 400);
    return;
  }
  const bearer = access?.action_path ?? extractBearer(req);
  const pair = resolvePairOrUnpaired(deps.resolveRecipePair, endpointId, config);
  const binding = intakeDraftBinding(row, pair, bearer);
  const authorize = () => currentDraftBinding(
    (access ? access.readEndpoint() : readLiveReceptionEndpoint(req, endpointId, 'intake_form', deps)), deps.resolveRecipePair, bearer,
  ) === binding;
  if (!binding || !authorize()) {
    fail(DRAFT_STALE, 409);
    return;
  }
  const token = draftToken ?? makeIntakeDraftToken(deps.getPepper(), endpointId, parsed.form_nonce);
  const draftId = intakeDraftHash(token);
  const now = deps.now();
  const previous = drafts?.find(draftId, endpointId, binding, now) ?? null;
  const savedNonce = intakeDraftHash(parsed.form_nonce);
  const nonces = deps.getFormNonceStore();
  const stamp = nonces.peek(nonceScope, parsed.form_nonce, now);
  const selected = chooser && params.get(chooser.name);
  if (chooser && (selected === null || selected === undefined || !chooser.values?.includes(selected)
    || params.getAll(chooser.name).length !== 1)) {
    fail('Choose a request type to continue.', 400);
    return;
  }
  const configHash = chooser ? attachmentConfigHash(row.metadata) : undefined;
  const nonceCurrent = (): boolean => {
    const current = nonces.peek(nonceScope, parsed.form_nonce, deps.now());
    if (!current || current.request_type?.config_hash !== configHash || !nonceMatchesCurrentPair(current, pair)) return false;
    return draftToken === null
      ? current.draft?.ref === undefined && (!drafts || current.draft?.binding === binding)
      : previous !== null && current.draft?.binding === binding
        && current.draft.ref?.draft_id === draftId && current.draft.ref.revision === previous.revision;
  };
  const confirm = (ref: IntakeDraftRef) => {
    nonces.consume(nonceScope, parsed.form_nonce, deps.now());
    writeHtmlResponse(res, renderIntakeDraftSavedHtml({
      endpoint_id: endpointId, bearer_secret: bearer,
      ...(access ? { private_path: access.action_path } : {}), token, expires_at: ref.expires_at,
      has_attachment: deps.attachmentStorage !== undefined && intakeAttachmentField(fields) !== undefined,
    }));
  };
  const showQuestions = (answers: IntakeDraftAnswers, ref?: IntakeDraftRef) => {
    if (!authorize()) {
      fail(DRAFT_STALE, 409);
      return;
    }
    nonces.consume(nonceScope, parsed.form_nonce, deps.now());
    writeHtmlResponse(res, renderIntakePage(deps, row, config, pair, bearer, {
      attachment: deps.attachmentStorage !== undefined,
      ...(access ? { access } : {}),
      ...(drafts ? { draft: { binding, ...(ref ? { ref, token } : {}) } } : {}),
      answers,
    }));
  };
  const showSavedQuestions = async (ref: IntakeDraftRef) => {
    const answers = await drafts!.load(ref, deps.now());
    if (answers && drafts!.isCurrent(ref, deps.now())) showQuestions(answers, ref);
    else fail(DRAFT_STALE, 409);
  };
  // A retry of the same native POST can recover its link even after the nonce was consumed.
  if (previous?.saved_nonce === savedNonce) {
    if (!choosing) {
      confirm(previous);
    } else {
      try {
        await showSavedQuestions(previous);
      } catch {
        fail('Reopen the saved draft and try again.', 503);
      }
    }
    return;
  }
  if (!nonceCurrent()) {
    fail(DRAFT_STALE, 409);
    return;
  }
  const draftFields = fields.filter(field => field.type !== 'file' && (field.show_for_request_type === undefined
    || (field.show_for_request_type === selected && selected === stamp?.request_type?.value)));
  const draftFieldNames = new Set(draftFields.map(field => field.name));
  const itemRows = Object.entries(parsed.itemRows).filter(([name]) => draftFieldNames.has(name));
  const answers: IntakeDraftAnswers = {
    visitor_email: config.required_visitor_fields.email === 'omit' ? '' : parsed.visitor_email,
    fields: Object.fromEntries(draftFields.flatMap(field => {
      const value = params.get(field.name);
      return value === null ? [] : [[field.name, value]];
    })),
    ...(itemRows.length ? { item_rows: Object.fromEntries(itemRows) } : {}),
  };
  if (choosing && draftToken === null) {
    showQuestions(answers);
    return;
  }
  try {
    const result = await drafts!.save({
      draft_id: draftId, endpoint_id: endpointId, binding, saved_nonce: savedNonce,
      expires_at: Math.min(previous?.expires_at ?? now + INTAKE_DRAFT_TTL_MS, row.expires_at ?? Infinity),
    }, previous?.revision, answers, deps.now, authorize, nonceCurrent);
    if (result.kind === 'saved') {
      if (choosing) await showSavedQuestions(result.ref);
      else confirm(result.ref);
    } else if (result.kind === 'stale') {
      fail(DRAFT_STALE, 409);
    } else {
      fail('Draft storage is full. Try again later.', 503);
    }
  } catch {
    fail('This draft could not be saved. Try again later.', 503);
  }
};

export const createIntakeFormSubmitHandler = (
  deps: IntakeFormSubmitHandlerDeps,
): ((
  req: IncomingMessage,
  res: ServerResponse,
  endpoint: ReceptionEndpointContext,
  sourceIpHash: string,
  access?: BookingIntakeAccess,
) => Promise<void>) => {
  const submit = async (
    req: IncomingMessage, res: ServerResponse, endpoint: ReceptionEndpointContext, sourceIpHash: string,
    pendingFile: { upload?: IntakeAttachmentUpload; releaseLease?: () => void }, access?: BookingIntakeAccess,
  ): Promise<void> => {
    const endpoint_id = endpoint.endpoint_id;
    if (!endpoint_id) {
      writeErrorPage(res, 'this form', 'Submission unavailable.', 503);
      return;
    }
    if (req.method !== 'POST') {
      writeErrorPage(res, 'this form', 'Method not allowed.', 405);
      return;
    }
    if (typeof sourceIpHash !== 'string' || sourceIpHash.length === 0) {
      // This is an internal dispatcher projection. Missing it would silently
      // collapse all visitors into a shared bucket (or bypass the durable
      // guard), so a partially wired production caller must fail closed.
      writeErrorPage(res, 'this form', 'Submission unavailable.', 503);
      return;
    }

    if (!verifyOrigin(req, deps.trustForwardedProto === true)) {
      req.resume();
      writeErrorPage(res, 'this form', 'Submission blocked by origin policy.', 403);
      return;
    }

    // Check live authority before reading a potentially large attachment.
    const liveEndpoint = () => access ? access.readEndpoint() : readLiveReceptionEndpoint(req, endpoint_id, 'intake_form', deps);
    const row = liveEndpoint();
    if (!row) {
      req.resume();
      writeErrorPage(res, 'this form', 'This form is no longer available. Ask for a new link.', 410);
      return;
    }
    const initialConfig = parseIntakeFormConfig(row.metadata);
    if (!initialConfig) {
      req.resume();
      writeErrorPage(res, 'this form', 'Submission unavailable.', 503);
      return;
    }

    const display_name = initialConfig.display_name;
    const nonceScope = intakeNonceScope(row, access);
    const query = new URL(req.url ?? '/', 'http://x').searchParams;
    const draftToken = query.get(INTAKE_DRAFT_PARAM);
    const drafts = deps.drafts;
    if (draftToken !== null && (!drafts || !DRAFT_TOKEN_PATTERN.test(draftToken))) {
      req.resume();
      writeErrorPage(res, display_name, DRAFT_UNAVAILABLE, 410);
      return;
    }
    const choosing = query.get(CHOOSE_INTAKE_REQUEST_TYPE_PARAM) === '1';
    if (choosing || query.get(SAVE_INTAKE_DRAFT_PARAM) === '1') {
      await navigateIntakeForm(req, res, deps, row, initialConfig, draftToken, choosing, access);
      return;
    }
    const draftId = draftToken === null ? undefined : intakeDraftHash(draftToken);
    const draftSubmissionId = draftId === undefined ? undefined : intakeSubmissionKey(endpoint_id, `draft:${draftId}`);
    const bearer = draftId === undefined ? '' : access?.action_path ?? extractBearer(req);
    const visibleFields = visibleIntakeFields(initialConfig);
    const attachmentField = deps.attachmentStorage ? intakeAttachmentField(visibleFields) : undefined;
    const storage = attachmentField ? deps.attachmentStorage : undefined;
    const configHash = storage ? attachmentConfigHash(row.metadata) : undefined;
    const submissionStore = deps.getSubmissionStore();
    const nonces = deps.getFormNonceStore();
    const findCurrentDraft = (stamp: IntakeFormNonceStamp | null, live: EndpointSummary | null): IntakeDraftRef | null => {
      const draftStamp = stamp?.draft;
      if (!draftId || !drafts || !draftStamp?.ref || draftStamp.ref.draft_id !== draftId) return null;
      const binding = currentDraftBinding(live, deps.resolveRecipePair, bearer);
      if (!binding || binding !== draftStamp.binding) return null;
      const ref = drafts.find(draftId, endpoint_id, binding, deps.now());
      return ref?.revision === draftStamp.ref.revision ? ref : null;
    };
    let bodyRaw: string | URLSearchParams;
    let requestHash: string | undefined;
    try {
      if (storage && attachmentField) {
        const accepted = await readIntakeAttachmentBody({
          req, fileField: attachmentField.name, maxTextBytes: MAX_BODY_BYTES, storage,
          textFields: new Set([...RESERVED_FORM_KEYS, ...initialConfig.anti_spam.honeypot_fields,
            ...visibleFields.filter(field => field.type !== 'file').flatMap(textInputNames)]),
          authorizeFile: nonce => {
            const live = liveEndpoint();
            if (!nonce || !live) return false;
            const stamp = nonces.peek(nonceScope, nonce, deps.now());
            const attachmentAllowed = attachmentField.show_for_request_type === undefined
              || attachmentField.show_for_request_type === stamp?.request_type?.value;
            return (stamp !== null && attachmentAllowed && stamp.attachment_config_hash === configHash && (draftId
              ? findCurrentDraft(stamp, live) !== null : stamp.draft?.ref === undefined))
              || (!access && submissionStore.findById(draftSubmissionId ?? intakeSubmissionKey(endpoint_id, nonce)) !== null);
          },
        });
        pendingFile.upload = accepted.upload;
        bodyRaw = accepted.params;
        requestHash = intakeAttachmentFingerprint(deps.getPepper(), accepted.params, accepted.upload);
      } else {
        bodyRaw = await readBody(req);
        if (draftId) requestHash = intakeAttachmentFingerprint(deps.getPepper(), new URLSearchParams(bodyRaw), undefined);
      }
    } catch (error) {
      req.resume();
      if (error instanceof IntakeAttachmentError) {
        writeErrorPage(res, display_name, error.message, error.status);
      } else if (error instanceof Error && ['body_too_large', 'size_cap_exceeded', 'text_fields_too_large', 'prefile_buffer_overflow'].includes(error.message)) {
        writeErrorPage(res, display_name, error.message === 'size_cap_exceeded'
          ? 'The attachment exceeds the size limit.' : 'Submission was too large.', 413);
      } else {
        writeErrorPage(res, display_name, 'Submission could not be parsed.', storage ? 400 : 413);
      }
      return;
    }

    const currentRow = liveEndpoint();
    if (!currentRow) {
      writeErrorPage(res, display_name, 'This form is no longer available. Ask for a new link.', 410);
      return;
    }
    if ((access && intakeNonceScope(currentRow, access) !== nonceScope)
      || (configHash !== undefined && attachmentConfigHash(currentRow.metadata) !== configHash)) {
      writeErrorPage(res, display_name, 'This form changed after it was opened. Please reload the page and try again.', 409);
      return;
    }
    const config = storage ? initialConfig : parseIntakeFormConfig(currentRow.metadata);
    if (!config) {
      writeErrorPage(res, display_name, 'Submission unavailable.', 503);
      return;
    }
    if (!storage && deps.attachmentStorage && intakeAttachmentField(visibleIntakeFields(config))) {
      writeErrorPage(res, display_name, 'This form changed after it was opened. Please reload the page and try again.', 409);
      return;
    }
    const honeypotNames = new Set(config.anti_spam.honeypot_fields);
    const parsed = parseFormBody(bodyRaw, draftId ? visibleIntakeFields(config) : config.form_definition.fields, honeypotNames);
    if ('error' in parsed) {
      const msg =
        parsed.error === 'unknown_field'
          ? 'Submission contained an unknown field.'
          : 'Submission could not be parsed.';
      writeErrorPage(res, display_name, msg, 400);
      return;
    }

    const regularSubmissionId = draftSubmissionId ?? (storage && parsed.form_nonce
      ? intakeSubmissionKey(endpoint_id, parsed.form_nonce) : randomUUID());
    let submission_id = access?.submission_id ?? regularSubmissionId;
    const requestHashKey = draftId ? 'draft_request_hash' : 'attachment_request_hash';
    const receiptConfig = config.allow_additional_details === true
      ? { ...config.visitor_receipt, enabled: true }
      : config.visitor_receipt;
    const issueDetails = (id: string, receipt: ReturnType<typeof resolveVisitorReceipt>) => {
      if (!receipt || config.allow_additional_details !== true) return undefined;
      // The original is already saved. Failure to issue a link leaves its receipt usable.
      try { return deps.issueIntakeDetails?.(id) ?? undefined; } catch { return undefined; }
    };
    const respondToReplay = (saved: import('../../../storage/reception-form-store.js').FormSubmissionSummary): void => {
      if (access && saved.submission_id === access.submission_id) {
        if (saved.endpoint_id !== endpoint_id || saved.metadata.booking_intake_request_id !== access.booking_request_id) {
          writeErrorPage(res, display_name, 'This intake link is unavailable.', 410);
          return;
        }
      } else if (saved.endpoint_id !== endpoint_id || deps.now() - saved.submitted_at > INTAKE_FORM_NONCE_TTL_MS
        || saved.metadata[requestHashKey] !== requestHash) {
        writeErrorPage(res, display_name, 'This form was already submitted. Open a fresh form to send a new response.', 409);
        return;
      }
      const receipt = resolveVisitorReceipt({
        store: deps.getStore(), receptionDeploymentMode: deps.receptionDeploymentMode,
        config: receiptConfig, reference_id: saved.submission_id, submitted_at: saved.submitted_at,
        endpoint_kind: 'intake_form', fields_echo: [],
      });
      writeHtmlResponse(res, renderIntakeFormSuccessHtml({
        display_name, success_message: 'We already received this submission.', receipt,
        additional_details_path: issueDetails(saved.submission_id, receipt),
      }));
    };
    if (access || draftSubmissionId || (storage && parsed.form_nonce)) {
      const saved = submissionStore.findById(submission_id);
      if (saved) {
        respondToReplay(saved);
        return;
      }
    }

    const nonceStamp = parsed.form_nonce ? nonces.peek(nonceScope, parsed.form_nonce, deps.now()) : null;
    const draftRef = draftId ? findCurrentDraft(nonceStamp, currentRow) : null;
    if ((draftId && !draftRef) || (!draftId && nonceStamp?.draft?.ref)) {
      writeErrorPage(res, display_name, DRAFT_STALE, 409);
      return;
    }
    if (nonceStamp === null || (storage && nonceStamp.attachment_config_hash !== configHash)) {
      writeErrorPage(
        res,
        display_name,
        'This form is stale. Please reload the page and try again.',
        400,
      );
      return;
    }
    const chooser = intakeFormRequestType(config.form_definition);
    const selected = chooser && parsed.fields[chooser.name];
    const requestTypeConfigHash = chooser ? attachmentConfigHash(currentRow.metadata) : undefined;
    if (chooser || nonceStamp.request_type) {
      if (!chooser || nonceStamp.request_type?.config_hash !== requestTypeConfigHash) {
        writeErrorPage(res, display_name, DRAFT_STALE, 409);
        return;
      }
      if (typeof selected !== 'string' || !chooser.values?.includes(selected)
        || nonceStamp.request_type?.value !== selected) {
        writeErrorPage(res, display_name, 'Open the questions for your selected request type before submitting.', 409);
        return;
      }
    }
    // Attachments and drafts hold their nonce until the durable insert.
    if (!storage && !draftRef) nonces.consume(nonceScope, parsed.form_nonce, deps.now());

    // The page's pair state is immutable for this submit. A pair added,
    // removed, rebound, or source-drifted after render makes the page stale;
    // never reinterpret its fields under a different recipe or silently fall
    // back to the generic intake path.
    const currentPair = resolvePairOrUnpaired(
      deps.resolveRecipePair,
      endpoint_id,
      config,
    );
    if (!nonceMatchesCurrentPair(nonceStamp, currentPair)) {
      writeErrorPage(
        res,
        display_name,
        'This form changed after it was opened. Please reload the page and try again.',
        409,
      );
      return;
    }
    if (nonceStamp.pair_binding !== null
      && deps.coordinatePairedRun === undefined) {
      writeErrorPage(
        res,
        display_name,
        'Checkout is temporarily unavailable. Please reload the page and try again.',
        503,
      );
      return;
    }

    // Codex review fold (P2 #2, 2026-05-13) — when the config says
    // `required_visitor_fields.email === 'omit'`, the renderer doesn't
    // emit a `<input name="visitor_email">` at all, so a non-empty
    // value from a real visitor is structurally impossible. A crafted
    // POST (curl / bot / dev-tools form-edit) can still inject one;
    // the validator skips email checks in omit-mode, so the value
    // would silently pass through to encryption + persistence. Zero
    // it out at parse boundary to enforce the no-collection contract
    // server-side.
    const omitEmail = config.required_visitor_fields.email === 'omit';
    const visitorEmail = omitEmail ? '' : parsed.visitor_email;

    const now = deps.now();

    // The static pre-verification limiter protects HMAC work before the token
    // is trusted. This durable, form-local check enforces the owner's actual
    // `anti_spam.rate_limit_per_ip` setting against the endpoint-scoped HMAC
    // of the source address. The required internal dispatch argument prevents
    // a partially wired caller from collapsing visitors into one shared bucket.
    const RATE_WINDOW_MS = 60 * 60 * 1000;
    const windowStartAt = now - RATE_WINDOW_MS;
    const sourceWindowUsage = submissionStore.readSourceWindowUsage({
      endpoint_id,
      source_ip_hash: sourceIpHash,
      window_start_at: windowStartAt,
      now,
    });
    const perVisitor = config.anti_spam.rate_limit_per_ip * (deps.visitorOf?.(req).many ? ROOM_FOR_MANY : 1);
    if (sourceWindowUsage.count >= perVisitor) {
      writeSourceRateLimitPage(
        res,
        display_name,
        now,
        (sourceWindowUsage.oldest_submitted_at ?? now) + RATE_WINDOW_MS,
      );
      return;
    }

    // Build the typed input the validator consumes.
    const activeFields = intakeFormFieldsForRequestType(config.form_definition, selected);
    const targetKind = intakeFormTargetForRequestType(config.submission_processing_rule, selected);
    const activeNames = new Set(activeFields.map(field => field.name));
    const activeAnswers = chooser ? Object.fromEntries(
      Object.entries(parsed.fields).filter(([name]) => activeNames.has(name)),
    ) : parsed.fields;
    const fields = coerceSubmissionFields(activeAnswers, activeFields);
    for (const [name, rawRows] of Object.entries(parsed.itemRows)) {
      if (!activeNames.has(name)) continue;
      const items = rawRows.flatMap(row => {
        const description = row.description.trim();
        const quantity = row.quantity.trim();
        if (!description && !quantity) return [];
        return [{ description, quantity: /^\d+$/.test(quantity) ? Number(quantity) : NaN }];
      });
      if (items.length) fields[name] = items;
    }
    const ids = pendingFile.upload ? intakeAttachmentIds(submission_id, pendingFile.upload, now) : undefined;
    const fileId = ids?.fileId;
    if (attachmentField && fileId && activeNames.has(attachmentField.name)) fields[attachmentField.name] = fileId;
    const input: IntakeFormSubmissionInput = {
      ...(visitorEmail.length > 0 ? { visitor_email: visitorEmail } : {}),
      fields,
    };

    // Honeypot tripped — persist the row marked spam (so Mary's abuse
    // inbox sees it) + return the success page to avoid signalling to
    // the bot. Per § A.5.3 line 704 substrate keeps the row.
    const honeypotTripped = parsed.honeypotsTripped.length > 0;

    // Domain-allowlist gate. Validator reports it as a failure;
    // substrate maps to the `'rejected_domain'` outcome below.
    const validationFailures = validateIntakeFormSubmission(input, config);

    let outcome: IntakeFormSubmissionProcessingOutcome = 'pending';
    if (honeypotTripped) outcome = 'spam';
    else if (validationFailures.some((f) => f.code === 'visitor_email_domain_rejected')) {
      outcome = 'rejected_domain';
    } else if (validationFailures.length > 0) {
      writeErrorPage(
        res,
        display_name,
        validationFailures[0]!.detail,
        400,
      );
      return;
    }
    // Record rejected submissions under their own ids so they cannot close
    // the booking's private intake request.
    if (access && outcome !== 'pending') submission_id = regularSubmissionId;
    const rule = config.submission_processing_rule;
    if (outcome === 'pending' && rule.request_type_targets?.length
      && targetKind === 'calendar' && rule.calendar_mapping) {
      const resolved = resolveIntakeCalendarSlots({
        mapping: rule.calendar_mapping,
        fields,
        fieldTypes: visibleFieldTypeMap(config),
      });
      if (!resolved.ok) {
        writeErrorPage(res, display_name, 'Enter a valid start and end or duration for the calendar event.', 400);
        return;
      }
    }

    let storedFile: StoredFileIngestInput | undefined;
    const upload = pendingFile.upload;
    if (storage && attachmentField && upload && ids) {
      if (outcome === 'pending') {
        if (!storage.files.gate.canWrite(upload.blob.size_bytes).ok) {
          writeErrorPage(res, display_name, 'There is not enough storage for this attachment. Try again later.', 503);
          return;
        }
        try {
          pendingFile.releaseLease = storage.files.attachmentLifecycle?.leaseBlob(ids.libraryId, upload.blob.content_hash);
          storedFile = await prepareIntakeAttachment(storage, submission_id, upload, now);
        } catch {
          writeErrorPage(res, display_name, 'The attachment could not be saved. Try again later.', 503);
          return;
        }
      } else {
        delete fields[attachmentField.name];
      }
    }

    // Encrypt PII. The submission_blob is JSON-serialized; the email
    // gets its own sealed ciphertext so the engine reactive path can
    // decrypt the email independently of the body.
    const key = deps.getFormSubmissionPiiKey();
    const review: IntakeFormReviewSnapshot = {
      display_name: config.display_name,
      anti_spam: { honeypot_fields: config.anti_spam.honeypot_fields },
      submission_processing_rule: {
        target_kind: targetKind,
        fields_to_include_in_target: rule.fields_to_include_in_target.filter(name => activeNames.has(name)),
        fields_to_attach_as_metadata: rule.fields_to_attach_as_metadata.filter(name => activeNames.has(name)),
        ...(targetKind === 'calendar' && rule.calendar_mapping ? { calendar_mapping: rule.calendar_mapping } : {}),
        ...(targetKind === 'contact' && rule.contact_mapping ? { contact_mapping: rule.contact_mapping } : {}),
      },
    };
    const blobJson = JSON.stringify({
      ...(visitorEmail.length > 0 ? { visitor_email: visitorEmail } : {}),
      fields,
      ...(outcome === 'pending' ? { review } : {}),
    });
    const [visitor_email_encrypted, submission_blob_encrypted] = await Promise.all([
      sealFormSubmissionField({
        key,
        endpoint_id,
        submission_id,
        field: 'visitor_email',
        plaintext: visitorEmail.length > 0 ? visitorEmail : null,
      }),
      sealFormSubmissionField({
        key,
        endpoint_id,
        submission_id,
        field: 'submission_blob',
        plaintext: blobJson,
      }),
    ]);
    if (submission_blob_encrypted === null) {
      // Should never happen — blobJson is always non-empty (we always
      // include the `fields` object). Defense in depth: surface a
      // server-side 503 rather than persisting an empty row.
      writeErrorPage(res, display_name, 'Submission unavailable.', 503);
      return;
    }

    // Encryption yields to the event loop. Re-read the endpoint config and
    // pair immediately before the synchronous insert so an owner edit/rebind
    // during validation or sealing cannot slip an obsolete render stamp into
    // a newly persisted row. No await occurs between this check and insert.
    // D-207 slice 2c — this same resolution answers a SECOND question. It already
    // reads the paired recipe (to prove the stored binding still matches its
    // current snapshot), so it also reports whether that recipe RENDERS — which
    // decides, below, whether a rejected submission on this form may still be
    // told "Submission received".
    let pairRendersResponse = false;
    let pairSells = true;
    if (deps.resolveRecipePair !== undefined) {
      const latestRow = deps.getStore().findById(endpoint_id);
      const latestConfig = latestRow === null
        ? null
        : parseIntakeFormConfig(latestRow.metadata);
      const pairBeforePersist: ReceptionIntakeRecipePairResolution = latestConfig === null
        ? { kind: 'stale' }
        : resolvePairOrUnpaired(
            deps.resolveRecipePair,
            endpoint_id,
            latestConfig,
          );
      if (!nonceMatchesCurrentPair(nonceStamp, pairBeforePersist)) {
        writeErrorPage(
          res,
          display_name,
          'This form changed after it was opened. Please reload the page and try again.',
          409,
        );
        return;
      }
      // Only a `ready` pair reports it. `stale` never gets here (the currency
      // check above returned 409) and `unpaired` renders nothing by definition,
      // so both correctly leave this false — the D-149 default, untouched.
      pairRendersResponse = pairBeforePersist.kind === 'ready'
        && pairBeforePersist.renders_response;
      pairSells = pairBeforePersist.kind !== 'ready' || pairBeforePersist.sells !== false;
    }

    // Persist. `schema_version` is set to 1 at substrate level until
    // the form_definition supports versioning (deferred to a follow-up
    // phase; the column lives in the schema today per spec § A.5.3).
    // Freeze the exact definition alongside the pending submission. The form
    // definition row is mutable, so looking it up only after owner approval
    // could reinterpret old answers using newer labels/types. This snapshot is
    // server-owned metadata and never comes from a visitor field.
    // An accepted response has the schema these answers were collected under.
    // Freeze the selected option so editing that response cannot change which
    // questions it was asked.
    const definition = config.form_definition;
    const definitionSnapshot = chooser && typeof selected === 'string' ? {
      form_definition_id: definition.form_definition_id,
      ...(definition.user_only_field_names ? { user_only_field_names: definition.user_only_field_names } : {}),
      fields: activeFields.map(({ show_for_request_type: _condition, ...field }) => field.name === chooser.name
        ? { ...field, values: [selected], value_labels: { [selected]: intakeFormChoiceText(field, selected) } }
        : field),
    } : definition;
    const metadataPayload: Record<string, unknown> = {
      definition_snapshot: definitionSnapshot,
      ...(access && outcome === 'pending' ? { booking_intake_request_id: access.booking_request_id } : {}),
      ...(requestHash !== undefined ? { [requestHashKey]: requestHash } : {}),
      ...(storedFile && attachmentField && fileId ? { intake_attachment: {
        field_name: attachmentField.name, file_id: fileId, content_hash: storedFile.content_hash,
      } } : {}),
    };
    if (honeypotTripped) metadataPayload.honeypots_tripped = parsed.honeypotsTripped;
    if (config.template_ref) metadataPayload.template_ref = config.template_ref;

    const submissionInput = {
      submission_id,
      endpoint_id,
      form_definition_id: config.form_definition.form_definition_id,
      submitted_at: now,
      source_ip_hash: sourceIpHash,
      visitor_email_encrypted,
      submission_blob_encrypted,
      schema_version: SUBMISSION_SCHEMA_VERSION,
      processing_outcome: outcome,
      pair_binding: nonceStamp.pair_binding,
      metadata: metadataPayload,
    } as const;
    // Encryption yielded above. Check both live endpoint authority and the
    // source cap under the insertion's write lock.
    const insert = (): IntakeAttachmentInsertResult => {
      const saved = access || storage || draftRef ? submissionStore.findById(submission_id) : null;
      if (saved) return { replay: saved };
      return submissionStore.insertIfSourceAvailable({
        ...submissionInput,
        max_submissions_per_window: perVisitor,
        window_start_at: windowStartAt,
        now,
      }, () => {
        const live = liveEndpoint();
        if (!live || (access && intakeNonceScope(live, access) !== nonceScope)) return false;
        if (requestTypeConfigHash !== undefined && attachmentConfigHash(live.metadata) !== requestTypeConfigHash) return false;
        if (configHash !== undefined && (attachmentConfigHash(live.metadata) !== configHash
          || nonces.peek(nonceScope, parsed.form_nonce, deps.now())?.attachment_config_hash !== configHash)) return false;
        if (!draftRef) return true;
        const stamp = nonces.peek(nonceScope, parsed.form_nonce, deps.now());
        return findCurrentDraft(stamp, live)?.revision === draftRef.revision;
      });
    };
    let inserted: IntakeAttachmentInsertResult;
    try {
      const commit = draftRef && drafts ? () => drafts.submit(draftRef, insert) : insert;
      inserted = storage ? commitIntakeAttachmentSubmission(storage, storedFile, ids, commit) : commit();
    } catch (error) {
      if (!storage && !draftRef) throw error;
      writeErrorPage(res, display_name, error instanceof IntakeAttachmentError
        ? error.message : 'The submission could not be saved. Try again later.', 503);
      return;
    }
    if ('replay' in inserted) {
      respondToReplay(inserted.replay);
      return;
    }
    if ('conflict' in inserted) {
      if (inserted.conflict === 'not_authorized') {
        const changed = draftRef !== null || requestTypeConfigHash !== undefined;
        writeErrorPage(res, display_name, changed ? DRAFT_STALE
          : 'This form is no longer available. Ask for a new link.', changed ? 409 : 410);
        return;
      }
      writeSourceRateLimitPage(res, display_name, now, inserted.retry_after_at);
      return;
    }
    if (storage || draftRef) nonces.consume(nonceScope, parsed.form_nonce, deps.now());
    if (pendingFile.upload) {
      await pendingFile.upload.blob.dispose();
      pendingFile.upload = undefined;
    }

    // D-210 audit finding 3a (2026-07-20) — THE `form_response` WRITE MOVED TO APPROVE.
    //
    // A.8 slice 2b wrote the destination row HERE, at submit, "while the plaintext
    // is still live" — inside this public visitor POST. The audit found what that
    // costs: `form_response` is a first-class `data.*` collection with
    // owner-default grants, so the row existed, and was queryable by the owner's
    // AI, BEFORE the owner had seen the submission. Approval gated nothing about
    // its existence, which contradicts A.1: "The inbox HOLDS. Approve is the only
    // door, and it is where the record becomes real."
    //
    // It now writes in `form-response-promotion.ts`, the shared pre-resume hook
    // that already owned the paid-pair write — so there is still exactly ONE
    // writer, and still no dual-write to reconcile. The cost is a decrypt this
    // path did not need; the sealed submission row is never mutated, so deferring
    // loses nothing.
    //
    // ⛔ WHAT MUST NOT COME BACK. The old comment here said "⛔ Do NOT mirror this
    // condition into `form-response-promotion.ts`", on the reasoning that gating
    // the hook on `target_kind` would starve a PAID pair with a task destination
    // of its paid record. That reasoning is intact and honoured: the hook gates on
    // the destination ONLY for `pair_binding === null`. A paid pair still writes
    // regardless of destination.
    //
    // ⚠ Still true, and still not closed by this move: a D-207 door-paired intake
    // reaches neither writer (`rowOwesDefaultDispatch` returns false for it, so it
    // never reaches the hook). That was already the case; closing it needs the
    // D-207-vs-D-200 discriminator that a form binding still does not carry.

    // The paired row is now durable. Only this exact post-insert position may run the
    // paired recipe, and only a server-derived pending outcome is eligible. Generic, spam,
    // and rejected-domain rows retain the ordinary D-149 path.
    //
    // D-207 slice 3c — there is NO redirect disposition any more. The only thing that ever
    // 303'd was D-200's coordinator, and it is gone. Under ruling (C) the product is a
    // `link_button` rendered into the page, so nothing needs a 303 — and a recipe-produced
    // one would let anonymous input steer where the owner's form sends people. The guard
    // that checked those targets went with it: an unreachable guard that looks like
    // protection is worse than no guard at all.
    let pairedRunDisposition: IntakeFormPairedRunDisposition = null;
    let pairedRunRefusal: ReceptionSaleRefusal | undefined;
    // D-207 slice 2 — the paired run's `output.render` blocks, when it completed.
    let pairedRunRender: ReadonlyArray<ReceptionOutputBlock> | null = null;
    if (nonceStamp.pair_binding !== null && outcome === 'pending') {
      if (deps.coordinatePairedRun === undefined) {
        pairedRunDisposition = 'unavailable';
      } else {
        try {
          const checkout = await deps.coordinatePairedRun({
            submission_id,
            form_config: config,
          });
          if (checkout.kind === 'completed') {
            // D-207 slice 1c — the paired recipe ran to completion through the Gateway.
            // Nothing outstanding; the success page is true. NOTE this branch must stay
            // ABOVE the trailing `else`, which means REFUSED: a `completed` falling through
            // to it would 503 a run that actually succeeded.
            pairedRunDisposition = 'completed';
            // D-207 slice 2 — and its blocks become the page.
            pairedRunRender = checkout.render;
          } else if (checkout.kind === 'held') {
            pairedRunDisposition = 'held';
          } else {
            pairedRunDisposition = 'refused';
            pairedRunRefusal = checkout.refusal;
          }
        } catch {
          // The intake itself is already durable and must not be duplicated by
          // inviting a second form POST. Record the unavailable disposition in
          // the signed receipt audit; a later source-driven recovery may replay
          // this same submission id.
          pairedRunDisposition = 'unavailable';
        }
      }
    }

    // Signed `form_submission.received` audit row per § A.5.3 line 50
    // + § N.3 (one per submission). Spam / rejected_domain submissions
    // still emit — Mary's abuse inbox UX reads from the audit feed.
    try {
      await deps.auditLog.logActivity({
        activity_id: `form_submission.received-${now}-${submission_id}`,
        timestamp: now,
        action: 'form_submission.received',
        target: endpoint_id,
        detail: JSON.stringify({
          submission_id,
          form_definition_id: config.form_definition.form_definition_id,
          processing_outcome: outcome,
          // `paired_run` — rows written before D-207 3d·6d carry this
          // disposition under the legacy `direct_checkout` key. The log is
          // append-only history; only new emissions use the general name.
          ...(pairedRunDisposition === null
            ? {}
            : { paired_run: pairedRunDisposition }),
        }),
        reserve: true,
      });
    } catch {
      // Audit failure must not block the success page — the row is
      // already persisted. Operators see the failure in stderr; the
      // visitor sees a confirmed submission.
    }

    // ── D-207 slice 1c — DO NOT LIE TO THE VISITOR ──────────────────────────────────
    //
    // This is the silent-success-page bug. A visitor filled in a form that was bound to a
    // paired recipe, submitted, and — when the recipe could not produce the redirect it
    // promised — fell straight through to `renderIntakeFormSuccessHtml`. They were told
    // "thank you, we got your submission" and were NEVER ASKED TO PAY. The `catch` branch
    // did the same, so a provider outage produced the identical lie.
    //
    // `held` is the ONE non-redirect outcome that may still say thank-you: the run is
    // parked at the D-157 gate, the submission is durable, and the owner will review it in
    // the D-173 Inbox. "We got it, we'll be in touch" is TRUE there.
    //
    // `refused` / `unavailable` are not. The submission is durable (so the owner still
    // sees it), but the visitor was promised a checkout and is not getting one, and only
    // they can act on that. Tell them.
    const submitResponse = intakeFormSubmitResponse({
      disposition: pairedRunDisposition,
      processing_outcome: outcome,
      pair_renders_response: pairRendersResponse,
    });
    if (submitResponse.kind === 'error') {
      // The visitor is told it did not work, so the owner is told too: they can fix the
      // offer or the form, and the page below promises the visitor a reply.
      try {
        deps.noticeTurnedAway?.({
          endpoint_id,
          submission_id,
          form_name: config.display_name,
          at: now,
          ...(pairedRunRefusal === undefined ? {} : { refusal: pairedRunRefusal }),
        });
      } catch {
        // Telling the owner must never cost the visitor their page.
      }
      writeHtmlResponse(
        res,
        renderIntakeFormErrorHtml({
          display_name: config.display_name,
          message: pairSells
            ? 'We recorded your details, but could not start the payment. Nothing has been charged. Please try again shortly, or contact us and we will pick it up from here.'
            : 'We recorded your details, but could not finish your request. Please try again shortly, or contact us and we will pick it up from here.',
        }),
        submitResponse.status,
      );
      return;
    }

    // ── D-207 slice 2c — DON'T LIE TO THE VISITOR, PART TWO ─────────────────────────
    //
    // Spam or a domain rejection, on a form whose recipe RENDERS. D-149 answers both
    // with the success page so a bot cannot fingerprint the honeypot by comparing
    // two submissions. On this form it can anyway — the checkout button it did not
    // get IS the fingerprint — so the silence protects nothing and the only person
    // still being lied to is a human: the visitor whose email domain was bounced, or
    // the one whose password manager filled a hidden field. The row stays durable
    // either way, so the owner still sees it.
    if (submitResponse.kind === 'rejected') {
      writeHtmlResponse(
        res,
        renderIntakeFormErrorHtml({
          display_name: config.display_name,
          message: submitResponse.message,
        }),
        submitResponse.status,
      );
      return;
    }

    // Success page. Honeypot-tripped + rejected_domain BOTH return 200
    // success to the visitor (bot doesn't get a signal; the real
    // visitor whose email failed allowlist still gets a "received"
    // page so the substrate doesn't fingerprint the allowlist).
    const successMessage = config.success_message ?? INTAKE_FORM_DEFAULT_SUCCESS_MESSAGE;

    // D-149 § A.20.3 — Visitor Receipt. Echoes the visitor-submitted
    // form fields (in form_definition order; honeypot + user-only
    // fields excluded) + the self-reported email. Built unconditionally
    // on every outcome (pending / spam / rejected_domain) so the
    // success page stays byte-shaped the same — receipt presence must
    // not fingerprint honeypot / domain-allowlist detection. `null`
    // when the endpoint's `visitor_receipt` config is absent / disabled.
    const fieldsEcho: VisitorReceiptFieldEcho[] = [];
    if (visitorEmail.length > 0) fieldsEcho.push({ label: 'Email', value: visitorEmail });
    for (const f of activeFields) {
      if (config.anti_spam.honeypot_fields.includes(f.name)) continue;
      if (config.form_definition.user_only_field_names?.includes(f.name)) continue;
      if (f.type === 'requested_items') {
        const value = intakeRequestedItemLabels(fields[f.name]).join(', ');
        if (value) fieldsEcho.push({ label: f.label, value });
        continue;
      }
      const raw = f.name === attachmentField?.name ? upload?.filename : activeAnswers[f.name];
      if (raw === undefined) continue;
      const value = Array.isArray(raw)
        ? raw.join(', ')
        : f.type === 'boolean'
          ? raw === 'true'
            ? 'Yes'
            : 'No'
          : f.type === 'enum'
            ? intakeFormChoiceText(f, String(raw))
            : String(raw);
      if (value.length === 0) continue;
      fieldsEcho.push({ label: f.label, value });
    }
    // D-240 slice 2 — mint the submitter's viewback credential.
    //
    // ⚠ MINTED ON EVERY OUTCOME, exactly as the receipt above is BUILT on every
    // outcome, and for the same reason stated there: "receipt presence must not
    // fingerprint honeypot / domain-allowlist detection". Minting only for a
    // clean submission would put the link on one page and not the other, which
    // hands a bot the oracle the unconditional receipt exists to deny. A spam
    // submission's link resolves to that submission's own state and discloses
    // nothing the submitter did not send.
    //
    // ⛔ BEST-EFFORT, AND IT MUST BE. The durable submission row is already
    // committed at this point; a credential-store failure must not turn a
    // recorded submission into an error page for the visitor. They lose the
    // link, not the submission — and the reference id still identifies it.
    const lookupPath = mintVisitorLookupPath({
      config: config.visitor_lookup,
      store: deps.getCredentialStore?.(),
      endpoint_id,
      record_id: submission_id,
      now,
      // Only answers admitted for the selected request type can supply a
      // receipt's expiry anchor. The resolver still checks the visitor's value.
      field_values: activeAnswers,
    });

    const receipt = resolveVisitorReceipt({
      store: deps.getStore(),
      receptionDeploymentMode: deps.receptionDeploymentMode,
      config: receiptConfig,
      reference_id: submission_id,
      submitted_at: now,
      endpoint_kind: 'intake_form',
      fields_echo: fieldsEcho,
      lookup_path: lookupPath,
    });

    writeHtmlResponse(
      res,
      renderIntakeFormSuccessHtml({
        display_name: config.display_name,
        success_message: successMessage,
        receipt,
        additional_details_path: issueDetails(submission_id, receipt),
        // D-207 slice 2 — `render` mode. Non-empty ONLY when a paired recipe ran
        // to completion; every other path (no pair, no door, held, spam,
        // rejected_domain) leaves this empty and the page byte-identical to what
        // D-149 shipped. `held` renders nothing on purpose: the run is parked at
        // the D-157 gate and has produced no output yet, so there is nothing
        // truthful to show — the thank-you it gets is the honest answer.
        render: pairedRunRender,
        ...(pairedRunRender?.length ? { timeZone: deps.timeZone?.() } : {}),
      }),
      200,
    );
  };
  return async (req, res, endpoint, sourceIpHash, access) => {
    const pendingFile: { upload?: IntakeAttachmentUpload; releaseLease?: () => void } = {};
    try {
      await submit(req, res, endpoint, sourceIpHash, pendingFile, access);
    } finally {
      await pendingFile.upload?.blob.dispose();
      pendingFile.releaseLease?.();
    }
  };
};

/** Substrate-compatible default handler — registered in
 *  `handlers/index.ts`. The dispatcher in `handler.ts` re-binds the
 *  handler with deps at boot; this default is the deps-absent fallback
 *  + preserves the substrate-wide 503 JSON contract the P2 stub ships. */
export const handleIntakeFormPacket: ReceptionKindHandler = async (
  _req,
  res,
  _endpoint,
) => {
  res.statusCode = 503;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: { code: 'not_implemented' } }));
};

// Internal helper exposed for tests — provides a parsed config from a
// raw metadata blob without re-importing the transformation module.
export { parseIntakeFormConfig };
