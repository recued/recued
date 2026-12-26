/** D-149 P7 § A.5.4 — drop_link HTML renderer.
 *
 *  Renders the upload form (multipart/form-data) + success / error /
 *  placeholder pages mirroring the intake-form renderer's shell so the
 *  visitor experience stays consistent across reception kinds. The native
 *  form also supports an optional same-origin resumable uploader.
 *
 *  Per Must Hold I-1: a degraded endpoint renders an identical shell
 *  with a placeholder copy — the visitor can't distinguish "rate-
 *  limited" from "config missing" from "vault locked" from the rendered
 *  HTML alone.
 *
 *  Spec: D-149 § A.5.4. */

import {
  DROP_LINK_VISITOR_DESCRIPTION_MAX,
  DROP_LINK_VISITOR_EMAIL_MAX,
  DROP_LINK_VISITOR_NAME_MAX,
  RECEPTION_PAGE_STATIC_PATH_PREFIX,
  type DropLinkAllowedMimeType,
  type DropLinkVisitorFieldRequirement,
  type VisitorReceipt,
} from '@recued/contracts';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { htmlEscape } from './reception-page-render.js';
import { renderVisitorReceiptBlock } from './visitor-receipt.js';

// ────────────────────────────────────────────────────────────────
// Inputs
// ────────────────────────────────────────────────────────────────

export interface DropLinkRenderInput {
  readonly display_name: string;
  readonly document_request?: boolean;
  readonly instructions?: string;
  /** Visitor-side field requirements per § A.5.4 line 783-787. */
  readonly visitor_name_requirement: DropLinkVisitorFieldRequirement;
  readonly visitor_email_requirement: DropLinkVisitorFieldRequirement;
  readonly visitor_description_requirement: DropLinkVisitorFieldRequirement;
  readonly submit_button_label: string;
  readonly size_cap_bytes: number;
  readonly allowed_mime_types: ReadonlyArray<DropLinkAllowedMimeType>;
  readonly endpoint_id: string;
  readonly bearer_secret: string;
  readonly form_nonce: string;
  /** D-149 P12 § A.20.7 — pre-built Public Trust Footer string from
   *  `resolveReceptionTrustFooter` (`null` ⇒ per-server toggle off, no
   *  footer block). Already HTML-safe — `buildTrustFooter` escapes the
   *  interpolated display name — so the renderer emits it verbatim. */
  readonly trust_footer?: string | null;
  /** D-172 step 5b/5c — the SRI-pinned resumable uploader `<script>`. When
   *  present the renderer emits ONE `<script nonce integrity src>` (progressive
   *  enhancement over the JS-free `<form>`); the same `nonce` MUST be set in the
   *  response `Content-Security-Policy` header's `script-src`. Absent ⇒ no
   *  script (the form stays single-POST-only). */
  readonly uploader_script?: {
    readonly nonce: string;
    readonly src: string;
    readonly integrity: string;
  };
}

// ────────────────────────────────────────────────────────────────
// Common shell
// ────────────────────────────────────────────────────────────────

// D-172 step 5c — the Content-Security-Policy is delivered via the HTTP RESPONSE
// HEADER (per-render nonce'd; set in drop-link.ts `writeHtmlResponse`), NOT a
// `<meta>` tag: CSP nonces are robust in the header but spotty in meta. The
// header carries `script-src 'nonce-<per-render>'` for the one uploader
// `<script>` ('none' on the JS-free pages) + the rest of the strict policy.
const renderHead = (title: string, stylesheet = `${RECEPTION_PAGE_STATIC_PATH_PREFIX}style.css`): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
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

const requireMark = (required: boolean): string =>
  required ? ' <span class="rcp-required">*</span>' : '';

// ────────────────────────────────────────────────────────────────
// Visitor-PII fields
// ────────────────────────────────────────────────────────────────

const renderVisitorNameField = (req: DropLinkVisitorFieldRequirement): string => {
  if (req === 'omit') return '';
  const required = req === 'required';
  const requiredAttr = required ? ' required' : '';
  return `<div class="rcp-field">
<label for="rcp-visitor-name">Name${requireMark(required)}</label>
<input id="rcp-visitor-name" name="visitor_name" type="text" maxlength="${DROP_LINK_VISITOR_NAME_MAX}"${requiredAttr}>
</div>`;
};

const renderVisitorEmailField = (req: DropLinkVisitorFieldRequirement): string => {
  if (req === 'omit') return '';
  const required = req === 'required';
  const requiredAttr = required ? ' required' : '';
  return `<div class="rcp-field">
<label for="rcp-visitor-email">Email${requireMark(required)}</label>
<input id="rcp-visitor-email" name="visitor_email" type="email" maxlength="${DROP_LINK_VISITOR_EMAIL_MAX}"${requiredAttr}>
</div>`;
};

const renderVisitorDescriptionField = (
  req: DropLinkVisitorFieldRequirement,
): string => {
  if (req === 'omit') return '';
  const required = req === 'required';
  const requiredAttr = required ? ' required' : '';
  return `<div class="rcp-field rcp-drop-description">
<label for="rcp-visitor-description">Description${requireMark(required)}</label>
<textarea id="rcp-visitor-description" name="visitor_description" maxlength="${DROP_LINK_VISITOR_DESCRIPTION_MAX}" rows="3"${requiredAttr}></textarea>
</div>`;
};

// ────────────────────────────────────────────────────────────────
// File-input field
// ────────────────────────────────────────────────────────────────

const formatBytes = (n: number): string => {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(0)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
};

const FILE_NAMES: Record<DropLinkAllowedMimeType, string> = {
  'application/pdf': 'a PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/gif': 'GIF', 'text/plain': 'a text file',
};
const either = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;

const REQUIREMENTS_ID = 'rcp-file-requirements';
/** Which files the page takes, as a person names them: "a PDF, a picture (JPG, PNG, WebP or GIF) or a text file". */
const renderFileRequirements = (size_cap_bytes: number, allowed_mime_types: ReadonlyArray<DropLinkAllowedMimeType>): string => {
  const pictures = allowed_mime_types.filter((type) => type.startsWith('image/')).map((type) => FILE_NAMES[type]);
  const kinds = [
    ...(allowed_mime_types.includes('application/pdf') ? [FILE_NAMES['application/pdf']] : []),
    ...(pictures.length > 0 ? [`a picture (${either(pictures)})`] : []),
    ...(allowed_mime_types.includes('text/plain') ? [FILE_NAMES['text/plain']] : []),
  ];
  return `<p class="rcp-meta" id="${REQUIREMENTS_ID}">You can upload ${either(kinds)}, up to ${formatBytes(size_cap_bytes)}.</p>`;
};

const renderFileField = (
  allowed_mime_types: ReadonlyArray<DropLinkAllowedMimeType>,
  id = 'rcp-blob',
  label = 'File',
  requirements = '',
): string => {
  const accept = allowed_mime_types.map((m) => htmlEscape(m)).join(',');
  return `<div class="rcp-field rcp-drop-file">
<label for="${htmlEscape(id)}">${htmlEscape(label)} <span class="rcp-required">*</span></label>
<input id="${htmlEscape(id)}" name="blob" type="file" accept="${accept}" aria-describedby="${REQUIREMENTS_ID}" required>
${requirements}</div>`;
};

export const renderDocumentChecklistHtml = (input: {
  display_name?: string;
  /** Who asks for the documents, so the client sees where they go. */
  sender_name?: string;
  items: Array<{
    label: string;
    status: string;
    upload?: { action: string; nonce: string };
  }>;
  size_cap_bytes: number;
  allowed_mime_types: ReadonlyArray<DropLinkAllowedMimeType>;
}): string => `${renderHead(input.display_name ?? 'Document checklist', RECEPTION_PAGE_STYLE_SRC)}
<body><main class="rcp-shell"><div class="rcp-card">
<div class="rcp-header"><div>
<h1 class="rcp-name">${htmlEscape(input.display_name ?? 'Document checklist')}</h1>
${input.sender_name ? `<p class="rcp-tagline">These documents are for ${htmlEscape(input.sender_name)}.</p>` : ''}
${input.items.some(({ upload }) => upload) ? renderFileRequirements(input.size_cap_bytes, input.allowed_mime_types) : ''}
</div></div>
${input.items.map(({ label, status, upload }, index) => `
<section class="rcp-reschedule-current" aria-labelledby="checklist-item-${index}">
<h2 id="checklist-item-${index}">${htmlEscape(label)}</h2>
<p>${htmlEscape(status)}</p>
${upload ? `<form class="rcp-form" method="POST" enctype="multipart/form-data" action="${htmlEscape(upload.action)}">
<input type="hidden" name="form_nonce" value="${htmlEscape(upload.nonce)}">
${renderFileField(input.allowed_mime_types, `checklist-file-${index}`, `File for ${label}`)}
<button type="submit" class="rcp-button rcp-button-primary">Upload</button>
</form>` : ''}
</section>`).join('')}
${renderFooter()}
</div></main></body></html>`;

// ────────────────────────────────────────────────────────────────
// Main render
// ────────────────────────────────────────────────────────────────

/** Substrate-defined placeholder body — emitted when the endpoint is
 *  in a degraded / locked state. Indistinguishable from the configured
 *  shell per Must Hold I-1. */
export const renderDropLinkPlaceholderHtml = (): string => {
  return `${renderHead('Drop link')}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<p class="rcp-placeholder">This drop link is not currently accepting uploads.</p>
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};

export const renderDropLinkHtml = (input: DropLinkRenderInput): string => {
  const instructionsBlock =
    input.instructions && input.instructions.length > 0
      ? `<p class="rcp-tagline">${htmlEscape(input.instructions)}</p>`
      : '';
  const visitorFields = input.document_request ? '' : [
    renderVisitorNameField(input.visitor_name_requirement),
    renderVisitorEmailField(input.visitor_email_requirement),
    renderVisitorDescriptionField(input.visitor_description_requirement),
  ].filter(Boolean).join('\n');
  const visitorDetails = visitorFields ? `<div class="rcp-drop-details">${visitorFields}</div>` : '';
  // D-172 step 5b/5c — the ONE resumable-uploader script: same-origin (NO
  // `crossorigin`, so SRI stays a same-origin no-cors check, not a CORS fetch),
  // nonce-gated by the response CSP, SRI-pinned. Progressive enhancement: the
  // native multipart form stays the upload path when this is absent / blocked.
  const us = input.uploader_script;
  const uploaderScriptBlock = us
    ? `<script nonce="${htmlEscape(us.nonce)}" integrity="${htmlEscape(us.integrity)}" src="${htmlEscape(us.src)}"></script>`
    : '';
  const heading = input.document_request ? `Upload ${input.display_name}` : `Send a file to ${input.display_name}`;
  return `${renderHead(heading, RECEPTION_PAGE_STYLE_SRC)}
<body>
<div class="rcp-shell${visitorDetails ? ' rcp-drop-shell' : ''}">
<div class="rcp-card">
<div class="rcp-header">
<div>
<h1 class="rcp-name">${htmlEscape(heading)}</h1>
${instructionsBlock}
</div>
</div>
<form class="rcp-form rcp-drop-form" method="POST" enctype="multipart/form-data" action="/reception/drop/${htmlEscape(input.endpoint_id)}?t=${encodeURIComponent(input.bearer_secret)}">
<input type="hidden" name="form_nonce" value="${htmlEscape(input.form_nonce)}">
<div class="rcp-drop-fields">
${renderFileField(input.allowed_mime_types, undefined, undefined, renderFileRequirements(input.size_cap_bytes, input.allowed_mime_types))}
${visitorDetails}
</div>
<div class="rcp-drop-actions">
<button type="submit" class="rcp-button rcp-button-primary">${htmlEscape(input.submit_button_label)}</button>
</div>
</form>
${renderFooter(input.trust_footer ?? null)}
</div>
</div>
${uploaderScriptBlock}
</body>
</html>
`;
};

// ────────────────────────────────────────────────────────────────
// Success page
// ────────────────────────────────────────────────────────────────

export const renderDropLinkSuccessHtml = (input: {
  display_name: string;
  success_message: string;
  /** D-149 § A.20.3 — pre-built Visitor Receipt from
   *  `resolveVisitorReceipt` (`null` ⇒ per-endpoint receipts disabled,
   *  no receipt block). */
  receipt?: VisitorReceipt | null;
}): string => {
  return `${renderHead(`Upload received — ${input.display_name}`, RECEPTION_PAGE_STYLE_SRC)}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<div class="rcp-header">
<div>
<h1 class="rcp-name">Upload received</h1>
<p class="rcp-tagline">${htmlEscape(input.success_message)}</p>
</div>
</div>
${renderVisitorReceiptBlock(input.receipt)}
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};

// ────────────────────────────────────────────────────────────────
// Error page
// ────────────────────────────────────────────────────────────────

export const renderDropLinkErrorHtml = (input: {
  display_name: string;
  message: string;
  return_href?: string;
}): string => {
  return `${renderHead(`Couldn’t upload — ${input.display_name}`)}
<body>
<div class="rcp-shell">
<div class="rcp-card">
<div class="rcp-header">
<div>
<h1 class="rcp-name">Couldn’t upload</h1>
<p class="rcp-tagline">${htmlEscape(input.message)}</p>
</div>
</div>
${input.return_href ? `<p><a href="${htmlEscape(input.return_href)}">Back to checklist</a></p>` : ''}
${renderFooter()}
</div>
</div>
</body>
</html>
`;
};
