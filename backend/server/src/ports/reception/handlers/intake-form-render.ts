/** D-149 P6 § A.5.3 — `intake_form` HTML renderer.
 *
 *  The visitor fills out a server-rendered form and submits it to the
 *  same server via POST. An optional fixed script adds and removes item
 *  rows on forms that use them. Per spec § A.5.3 line 753-758 only the closed-list field
 *  types are emitted; `password` / `signature` / `trusted_html` /
 *  `ref<T>` are structurally absent from the visitor-side type enum.
 *
 *  Visitor-facing privacy contract (§ A.5.3 lines 760-762):
 *
 *    The renderer's INPUT is the redacted-packet payload built by
 *    `buildReceptionPacket('intake_form_packet', ...)` + the
 *    closed-shape `IntakeFormConfigField` array. Both feeds drop
 *    user-only metadata (per `user_only_field_names`) at the
 *    transformation boundary; the renderer receives only visitor-
 *    visible fields by construction.
 *
 *  The renderer's only job is to HTML-escape interpolations + emit the
 *  page shell. No additional fields beyond the closed-list inputs ever
 *  reach the HTML.
 *
 *  Honeypot fields: rendered with `aria-hidden="true"` + `tabindex="-1"`
 *  + the substrate CSS positions them off-screen. Bots fill every field;
 *  humans don't (the field is invisible). When the POST handler sees a
 *  non-empty honeypot value the submission is tagged `'spam'` per § A.5.3
 *  line 704.
 *
 *  Spec: D-149 § A.5.3 + § A.11 TR-2 + TR-14 + § A.5.3
 *  line 753-758 (public-mode field-type closed list). */

import {
  RECEPTION_PAGE_STATIC_PATH_PREFIX,
  INTAKE_FORM_VISITOR_TEXT_MAX,
  INTAKE_FORM_VISITOR_TEXTAREA_MAX,
  INTAKE_FORM_VISITOR_EMAIL_MAX,
  DROP_LINK_ALLOWED_MIME_TYPES,
  DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
  intakeFormChoiceText,
  type IntakeFormConfigField,
  type IntakeFormVisitorFieldRequirement,
  type VisitorReceipt,
} from '@recued/contracts';
import type { IntakeDraftAnswers } from '../../../storage/reception-intake-drafts.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import {
  htmlEscape,
  renderReceptionOutputBlocks,
  type ReceptionOutputBlock,
} from './reception-page-render.js';
import { renderVisitorReceiptBlock } from './visitor-receipt.js';
import {
  renderRequestedItemsField, REQUESTED_ITEMS_SCRIPT, REQUESTED_ITEMS_SCRIPT_SOURCE,
} from './intake-requested-items.js';

export const INTAKE_DRAFT_PARAM = 'intake_draft';
export const SAVE_INTAKE_DRAFT_PARAM = 'save_draft';
export const CHOOSE_INTAKE_REQUEST_TYPE_PARAM = 'choose_request_type';

const intakeFormUrl = (endpointId: string, bearer: string, draftToken?: string, privatePath?: string): string => {
  const query = new URLSearchParams(privatePath ? undefined : { t: bearer });
  if (draftToken) query.set(INTAKE_DRAFT_PARAM, draftToken);
  const path = privatePath ?? `/reception/intake/${encodeURIComponent(endpointId)}`;
  return query.size ? `${path}?${query}` : path;
};

// ────────────────────────────────────────────────────────────────
// Inputs
// ────────────────────────────────────────────────────────────────

export interface IntakeFormRenderInput {
  readonly attachment_field?: string;
  readonly draft?: { token?: string };
  readonly answers?: IntakeDraftAnswers;
  readonly request_type?: { field: IntakeFormConfigField; value?: string };
  /** Visitor-facing display name (typically Mary's first name or
   *  handle). Length-bounded at config-validate time. */
  readonly display_name: string;
  /** Optional instructions paragraph (htmlEscape'd). */
  readonly instructions?: string;
  /** Visitor-visible fields. user_only fields stripped at the
   *  transformation boundary. */
  readonly fields: ReadonlyArray<IntakeFormConfigField>;
  /** Closed-list of honeypot field names — rendered as hidden inputs
   *  inside the same form so bots see + fill them. */
  readonly honeypot_fields: ReadonlyArray<string>;
  /** Email-field requirement per § A.5.3. When `'omit'` no email field
   *  is emitted at all. */
  readonly visitor_email_requirement: IntakeFormVisitorFieldRequirement;
  /** Submit-button label (per config; defaults to `'Submit'`). */
  readonly submit_button_label: string;
  /** Endpoint id (URL: `/reception/intake/<endpoint_id>` POST). */
  readonly endpoint_id: string;
  /** Per-request bearer secret — surfaces as a hidden form field so the
   *  POST request carries the token (renderer pulls this from the
   *  request URL query string). */
  readonly bearer_secret: string;
  readonly private_path?: string;
  /** Per-request form nonce — bound to the rendered page; POST
   *  validator requires it back verbatim. */
  readonly form_nonce: string;
  /** Optional per-field placeholder + descriptive text (server-side
   *  only, never reflected from visitor input). Reserved — P6 ships
   *  with empty placeholders by default. */
  readonly field_descriptions?: Readonly<Record<string, string>>;
  /** D-149 P12 § A.20.7 — pre-built Public Trust Footer string from
   *  `resolveReceptionTrustFooter` (`null` ⇒ per-server toggle off, no
   *  footer block). Already HTML-safe — `buildTrustFooter` escapes the
   *  interpolated display name — so the renderer emits it verbatim. */
  readonly trust_footer?: string | null;
  /** Does the recipe bound to this form run AI on what the visitor submits?
   *  `true` renders the AI notice with the submit button.
   *
   *  🔑 THE NOTICE SITS ON THE FORM, AT ENTRANCE, AND THAT PLACEMENT IS THE
   *  POINT. It is the earliest moment in the flow, so it also covers what the
   *  visitor meets later — the rendered response, and any mail the submission
   *  triggers — without needing a second notice on either.
   *
   *  ⛔ NOT PART OF THE TRUST FOOTER, deliberately. That footer is a per-server
   *  block with a substrate-fixed body and an operator toggle that switches it
   *  off; this is per-door, driven by what this form's own recipe actually does,
   *  and an unrelated toggle must not be able to suppress it. */
  readonly uses_ai?: boolean;
}

// ────────────────────────────────────────────────────────────────
// Common shell
// ────────────────────────────────────────────────────────────────

const renderHead = (
  title: string,
  stylesheet = `${RECEPTION_PAGE_STATIC_PATH_PREFIX}style.css`,
  scriptSource = "'none'",
): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' http: https: data:; style-src 'self'; script-src ${scriptSource}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'">
<meta name="robots" content="noindex,nofollow">
<title>${htmlEscape(title)}</title>
<link rel="icon" href="${RECEPTION_PAGE_STATIC_PATH_PREFIX}favicon.ico">
<link rel="stylesheet" href="${htmlEscape(stylesheet)}">
</head>`;

/** D-149 P12 § A.20.7 — `trust_footer` comes from `buildTrustFooter`
 *  (contracts), which html-escapes the interpolated display name. It is
 *  already HTML-safe; interpolate VERBATIM and do NOT re-escape. `null`
 *  / absent ⇒ no trust block. */
const renderFooter = (trust_footer?: string | null): string => {
  const trustLine =
    typeof trust_footer === 'string' && trust_footer.length > 0
      ? `<p class="rcp-trust-footer">${trust_footer}</p>\n`
      : '';
  return `<div class="rcp-footer">${trustLine}Powered by Recued</div>`;
};

/** The visitor-facing AI notice, rendered when this form's bound recipe runs AI.
 *
 *  ⛔ THE BODY IS A FIXED LITERAL AND TAKES NO INPUT — no display name, no
 *  endpoint, no config, nothing per-visitor. So there is nothing to escape and
 *  no injection surface, which is the same discipline `buildTrustFooter` states
 *  for its own substrate-fixed body.
 *
 *  ⚠ WORDING IS DELIBERATELY NARROW: it says what the form DOES, and claims
 *  nothing about who reads the result, how long anything is kept, or which model
 *  runs. A notice that over-claims is a statement the owner may not be able to
 *  stand behind, and one an operator will want to suppress — which is exactly
 *  how a disclosure surface ends up switched off. */
const renderAiNotice = (uses_ai?: boolean): string =>
  uses_ai === true
    ? '<p class="rcp-ai-notice" id="rcp-intake-ai-notice">This form uses AI to process what you send.</p>\n'
    : '';

// ────────────────────────────────────────────────────────────────
// Field renderers (closed list mirroring IntakeFormVisitorFieldType)
// ────────────────────────────────────────────────────────────────

const requireMark = (required: boolean): string =>
  required ? ' <span class="rcp-required">*</span>' : '';

const valueAttr = (value?: string): string =>
  value === undefined ? '' : ` value="${htmlEscape(value)}"`;
// The HTML parser strips the first newline after a textarea's opening tag.
const textareaValue = (value?: string): string =>
  value ? `\n${htmlEscape(value)}` : '';

const renderTextField = (field: IntakeFormConfigField, description: string, value?: string): string => {
  const requiredAttr = field.required ? ' required' : '';
  const ph = description.length > 0 ? ` placeholder="${htmlEscape(description)}"` : '';
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<input id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" type="text" maxlength="${INTAKE_FORM_VISITOR_TEXT_MAX}"${requiredAttr}${ph}${valueAttr(value)}>
</div>`;
};

const renderTextareaField = (field: IntakeFormConfigField, description: string, value?: string): string => {
  const requiredAttr = field.required ? ' required' : '';
  const ph = description.length > 0 ? ` placeholder="${htmlEscape(description)}"` : '';
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<textarea id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" maxlength="${INTAKE_FORM_VISITOR_TEXTAREA_MAX}" rows="4"${requiredAttr}${ph}>${textareaValue(value)}</textarea>
</div>`;
};

const renderNumberField = (field: IntakeFormConfigField, description: string, value?: string): string => {
  const requiredAttr = field.required ? ' required' : '';
  const ph = description.length > 0 ? ` placeholder="${htmlEscape(description)}"` : '';
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<input id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" type="number" step="any"${requiredAttr}${ph}${valueAttr(value)}>
</div>`;
};

const renderBooleanField = (field: IntakeFormConfigField, value?: string): string => {
  // No native HTML "required" for a checkbox that must be checked when
  // the spec says required; render the label with the mark so the
  // visitor sees the intent. Browser-side validation tagged required.
  const requiredAttr = field.required ? ' required' : '';
  return `<div class="rcp-field rcp-field-check">
<input id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" type="checkbox" value="true"${requiredAttr}${value === 'true' ? ' checked' : ''}>
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
</div>`;
};

const renderDateField = (field: IntakeFormConfigField, value?: string): string => {
  const requiredAttr = field.required ? ' required' : '';
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<input id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" type="date"${requiredAttr}${valueAttr(value)}>
</div>`;
};

/** D-210 WS3 — `datetime` is `date` plus a time-of-day. Rendered as the native
 *  `datetime-local` control: the visitor picks a wall-clock instant in their own
 *  reading of the form, and the calendar mapping's `timezone` says which zone
 *  that instant is interpreted in. Deliberately NOT `datetime` (no such input
 *  type) and NOT a UTC-offset control — asking a visitor to reason about zones
 *  is how a 7pm dinner booking becomes a 7pm-UTC one. */
const renderDateTimeField = (field: IntakeFormConfigField, value?: string): string => {
  const requiredAttr = field.required ? ' required' : '';
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<input id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" type="datetime-local"${requiredAttr}${valueAttr(value)}>
</div>`;
};

const renderEnumField = (field: IntakeFormConfigField, value?: string): string => {
  const requiredAttr = field.required ? ' required' : '';
  const hasSelection = value !== undefined && field.values?.includes(value);
  const placeholder = field.required
    ? `<option value="" disabled${hasSelection ? '' : ' selected'}>Select…</option>`
    : '<option value="">—</option>';
  // The visitor reads a choice's label ("Under 10k"); the form sends its value.
  const opts = (field.values ?? [])
    .map((v) => `<option value="${htmlEscape(v)}"${v === value ? ' selected' : ''}>${htmlEscape(intakeFormChoiceText(field, v))}</option>`)
    .join('');
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<select id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}"${requiredAttr}>${placeholder}${opts}</select>
</div>`;
};

const renderArrayField = (field: IntakeFormConfigField, value?: string): string => {
  // Render as a textarea with one-entry-per-line semantics. The
  // handler splits on newline + filters empties at parse time. Bound
  // the textarea size to the substrate cap so the input doesn't bloat
  // beyond the per-field allowance.
  const requiredAttr = field.required ? ' required' : '';
  return `<div class="rcp-field">
<label for="rcp-${htmlEscape(field.name)}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<textarea id="rcp-${htmlEscape(field.name)}" name="${htmlEscape(field.name)}" rows="3" placeholder="One per line"${requiredAttr}>${textareaValue(value)}</textarea>
<p class="rcp-meta">One value per line.</p>
</div>`;
};

const renderFileField = (field: IntakeFormConfigField): string => {
  // P6 ships the substrate hook only — the file field is intentionally
  // rendered as a disabled placeholder. Users opt in to file via a
  // companion drop_link endpoint per spec § A.5.3 line 756.
  return `<div class="rcp-field rcp-field-disabled">
<label>${htmlEscape(field.label)}${requireMark(field.required)}</label>
<p class="rcp-meta">File uploads require a companion drop link. Contact the recipient for instructions.</p>
<input type="hidden" name="${htmlEscape(field.name)}" value="">
</div>`;
};

const renderAttachmentField = (field: IntakeFormConfigField, description: string, resumed: boolean): string => {
  const name = htmlEscape(field.name);
  const hintId = `intake-${name}-file-hint`;
  const maxMiB = DROP_LINK_SIZE_CAP_DEFAULT_BYTES / (1024 * 1024);
  const resumeHint = resumed
    ? (field.required ? ' Choose the required file before sending.' : ' Attach a file again if you want to include one.')
    : '';
  return `<div class="rcp-field">
<label for="field-${name}">${htmlEscape(field.label)}${requireMark(field.required)}</label>
<input id="field-${name}" name="${name}" type="file" accept="${DROP_LINK_ALLOWED_MIME_TYPES.join(',')}" aria-describedby="${hintId}"${field.required ? ' required' : ''}>
<p id="${hintId}" class="rcp-meta">PDF, image or text file up to ${maxMiB} MB.${description ? ` ${htmlEscape(description)}` : ''}${resumeHint}</p>
</div>`;
};

const renderField = (
  field: IntakeFormConfigField,
  description: string,
  input: IntakeFormRenderInput,
): string => {
  const saved = input.answers?.fields[field.name];
  const value = typeof saved === 'string' ? saved : undefined;
  switch (field.type) {
    case 'text':
      return renderTextField(field, description, value);
    case 'textarea':
      return renderTextareaField(field, description, value);
    case 'number':
      return renderNumberField(field, description, value);
    case 'boolean':
      return renderBooleanField(field, value);
    case 'date':
      return renderDateField(field, value);
    case 'datetime':
      return renderDateTimeField(field, value);
    case 'enum':
      return renderEnumField(field, value);
    case 'array<text>':
      return renderArrayField(field, value);
    case 'requested_items':
      return renderRequestedItemsField(field, description, input.answers?.item_rows?.[field.name]);
    case 'file':
      return field.name === input.attachment_field
        ? renderAttachmentField(field, description, input.draft?.token !== undefined)
        : renderFileField(field);
  }
};

// ────────────────────────────────────────────────────────────────
// Visitor-email field
// ────────────────────────────────────────────────────────────────

const renderEmailField = (req: IntakeFormVisitorFieldRequirement, value?: string): string => {
  if (req === 'omit') return '';
  const required = req === 'required';
  const requiredAttr = required ? ' required' : '';
  return `<div class="rcp-field">
<label for="rcp-visitor-email">Email${required ? ' <span class="rcp-required">*</span>' : ''}</label>
<input id="rcp-visitor-email" name="visitor_email" type="email" maxlength="${INTAKE_FORM_VISITOR_EMAIL_MAX}"${requiredAttr}${valueAttr(value)}>
</div>`;
};

// ────────────────────────────────────────────────────────────────
// Honeypot fields
// ────────────────────────────────────────────────────────────────

const renderHoneypotFields = (names: ReadonlyArray<string>): string => {
  // Off-screen positioning via the existing reception style sheet's
  // `.rcp-honeypot` class. Bots fill every input; humans don't see it.
  return names
    .map(
      (n) => `<div class="rcp-honeypot" aria-hidden="true">
<label for="rcp-hp-${htmlEscape(n)}">Leave blank</label>
<input id="rcp-hp-${htmlEscape(n)}" name="${htmlEscape(n)}" type="text" tabindex="-1" autocomplete="off">
</div>`,
    )
    .join('\n');
};

const singleLineFieldTypes = new Set<IntakeFormConfigField['type']>(['text', 'number', 'date', 'datetime', 'enum']);

const renderFieldRows = (input: IntakeFormRenderInput): string => {
  const fields = input.fields
    .filter(field => !input.honeypot_fields.includes(field.name) && field.name !== input.request_type?.field.name)
    .map(field => ({
      singleLine: singleLineFieldTypes.has(field.type),
      html: renderField(field, input.field_descriptions?.[field.name] ?? '', input),
    }));
  if (input.visitor_email_requirement !== 'omit') {
    fields.unshift({ singleLine: true, html: renderEmailField(input.visitor_email_requirement, input.answers?.visitor_email) });
  }

  // Pair adjacent fields in source order. A long field ends the run.
  const rows: string[] = [];
  for (let index = 0; index < fields.length; index++) {
    const current = fields[index]!;
    const next = fields[index + 1];
    if (current.singleLine && next?.singleLine) {
      rows.push(`<div class="rcp-intake-field-pair">\n${current.html}\n${next.html}\n</div>`);
      index++;
    } else {
      rows.push(current.html);
    }
  }
  return rows.join('\n');
};

// ────────────────────────────────────────────────────────────────
// Main render
// ────────────────────────────────────────────────────────────────

/** Substrate-defined placeholder body — emitted when the endpoint is
 *  in a degraded / locked state. Indistinguishable from the configured
 *  shell per Must Hold I-1. */
export const renderIntakeFormPlaceholderHtml = (): string => {
  return `${renderHead('Intake form')}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<p class="rcp-placeholder">This intake form is not currently accepting submissions.</p>
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};

export const renderIntakeFormHtml = (input: IntakeFormRenderInput): string => {
  const instructionsBlock =
    input.instructions && input.instructions.length > 0
      ? `<p class="rcp-tagline">${htmlEscape(input.instructions)}</p>`
      : '';
  const aiNotice = renderAiNotice(input.uses_ai);
  const submitDescription = aiNotice ? ' aria-describedby="rcp-intake-ai-notice"' : '';
  const url = intakeFormUrl(input.endpoint_id, input.bearer_secret, input.draft?.token, input.private_path);
  const action = htmlEscape(url);
  const actionWith = (param: string) => htmlEscape(`${url}${url.includes('?') ? '&' : '?'}${param}=1`);
  const chooseAction = actionWith(CHOOSE_INTAKE_REQUEST_TYPE_PARAM);
  const choosing = input.request_type !== undefined && input.request_type.value === undefined;
  const items = !choosing && input.fields.some(field => field.type === 'requested_items'
    && !input.honeypot_fields.includes(field.name));
  const typeQuestion = input.request_type ? renderEnumField(input.request_type.field, input.request_type.value) : '';
  const updateQuestions = input.request_type && !choosing
    ? `<button type="submit" class="rcp-button" formnovalidate formenctype="application/x-www-form-urlencoded" formaction="${chooseAction}">Update questions</button>`
    : '';
  const saveDraft = input.draft
    ? `<button type="submit" class="rcp-button rcp-intake-save" formnovalidate formenctype="application/x-www-form-urlencoded" formaction="${actionWith(SAVE_INTAKE_DRAFT_PARAM)}">Save for later</button>`
    : '';
  return `${renderHead(`Send ${input.display_name} a message`, RECEPTION_PAGE_STYLE_SRC, items ? REQUESTED_ITEMS_SCRIPT_SOURCE : undefined)}
<body>
<div class="rcp-shell rcp-intake-shell">
<div class="rcp-card">
<div class="rcp-header">
<div>
<h1 class="rcp-name">Send ${htmlEscape(input.display_name)} a message</h1>
${instructionsBlock}
</div>
</div>
<form class="rcp-form rcp-intake-form" method="POST"${!choosing && input.attachment_field ? ' enctype="multipart/form-data"' : ''} action="${choosing ? chooseAction : action}">
<input type="hidden" name="form_nonce" value="${htmlEscape(input.form_nonce)}">
${renderHoneypotFields(input.honeypot_fields)}
${typeQuestion}
${choosing ? '' : renderFieldRows(input)}
<div class="rcp-intake-actions">
${aiNotice}<button type="submit" class="rcp-button rcp-button-primary"${submitDescription}>${choosing ? 'Continue' : htmlEscape(input.submit_button_label)}</button>${choosing ? '' : saveDraft + updateQuestions}
</div>
</form>
${renderFooter(input.trust_footer ?? null)}
</div>
</div>
${items ? `<script>${REQUESTED_ITEMS_SCRIPT}</script>` : ''}
</body>
</html>
`;
};

// ────────────────────────────────────────────────────────────────
// Success page
// ────────────────────────────────────────────────────────────────

export const renderIntakeDraftSavedHtml = (input: {
  endpoint_id: string;
  bearer_secret: string;
  private_path?: string;
  token: string;
  expires_at: number;
  has_attachment: boolean;
}): string => {
  const url = htmlEscape(intakeFormUrl(input.endpoint_id, input.bearer_secret, input.token, input.private_path));
  const expires = new Date(input.expires_at).toISOString();
  const time = `${expires.slice(0, 10)} at ${expires.slice(11, 16)} UTC`;
  return `${renderHead('Draft saved', RECEPTION_PAGE_STYLE_SRC)}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<h1 class="rcp-name">Draft saved</h1>
<p>Keep this private link to continue your request. It expires <time datetime="${expires}">${time}</time>.</p>
${input.has_attachment ? '<p>Choose any files you want to send when you return.</p>' : ''}
<a class="rcp-button rcp-button-primary" href="${url}">Resume your form</a>
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};

export const renderIntakeFormSuccessHtml = (input: {
  display_name: string;
  success_message: string;
  /** D-149 § A.20.3 — pre-built Visitor Receipt from
   *  `resolveVisitorReceipt` (`null` ⇒ per-endpoint receipts disabled,
   *  no receipt block). Rendered identically on spam / rejected_domain
   *  outcomes — the success page must stay byte-shaped the same across
   *  outcomes so the substrate does not fingerprint honeypot / domain
   *  detection. */
  receipt?: VisitorReceipt | null;
  additional_details_path?: string;
  /** D-207 slice 2 — the `render` response mode. Resolved `output.render`
   *  blocks from a paired recipe's run, rendered by the ONE shared block
   *  renderer through `RECEPTION_RENDER_CONTEXT` (public audience, no JS).
   *
   *  Placed ABOVE the receipt deliberately: when a recipe returns something the
   *  visitor must ACT on — "Proceed to payment → [Checkout]" — that action is
   *  the point of the page, and burying it under a receipt of what they just
   *  typed would be a page that technically contains the button and practically
   *  hides it.
   *
   *  ⚠ THE ANTI-FINGERPRINT INVARIANT ABOVE. These blocks exist only when the
   *  paired recipe RAN, and it runs only on a `pending` outcome — so a spam or
   *  rejected-domain submission produces a page WITHOUT them while a clean one
   *  produces a page WITH them. That is a signal a bot can binary-search the
   *  honeypot with, and it is the same signal D-200 already emits on this path
   *  (spam → 200 success page, clean → 303 to the provider; pinned green in
   *  `d-200-slice6g2`). Absent (or empty) blocks leave the page byte-identical
   *  to before, so an UNPAIRED form — the D-149 default — is unaffected. */
  render?: ReadonlyArray<ReceptionOutputBlock> | null;
  timeZone?: string;
}): string => {
  const renderedBlocks = renderReceptionOutputBlocks(input.render, input.timeZone);
  const blocksSection = renderedBlocks.length > 0
    ? `<div class="rcp-section">
${renderedBlocks}
</div>`
    : '';
  return `${renderHead(`Submission received — ${input.display_name}`, RECEPTION_PAGE_STYLE_SRC)}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<div class="rcp-header">
<div>
<h1 class="rcp-name">Submission received</h1>
<p class="rcp-tagline">${htmlEscape(input.success_message)}</p>
</div>
</div>
${blocksSection}
${renderVisitorReceiptBlock(input.receipt, input.additional_details_path)}
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};

// ────────────────────────────────────────────────────────────────
// Error page (validator failure / rate-limit / etc.)
// ────────────────────────────────────────────────────────────────

export const renderIntakeFormErrorHtml = (input: {
  display_name: string;
  message: string;
  heading?: string;
}): string => {
  return `${renderHead(`${input.heading ?? 'Couldn’t submit'} — ${input.display_name}`)}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<div class="rcp-header">
<div>
<h1 class="rcp-name">${htmlEscape(input.heading ?? 'Couldn’t submit form')}</h1>
<p class="rcp-tagline">${htmlEscape(input.message)}</p>
</div>
</div>
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};
