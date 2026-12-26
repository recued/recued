/** D-210 §4c slice 2 — read lens over accepted `form_response` records.
 *
 *  This lens remains non-mutating, but the canonical destination it reads is
 *  an owner-editable working record. The sealed `reception_form_submission`
 *  stays the immutable evidence twin; editing happens through the paired Data
 *  RPCs, not through this renderer.
 *
 *  ## ⚠ Why this is a SEPARATE lens and not a fourth record `kind`
 *
 *  ⛔ **The two layers have opposite disclosure postures, and blending them would be a surprise.**
 *  `reception.record.list` is *"redacted by construction — neither the visitor's values NOR the
 *  ciphertext to recover them"* (D-149 § N.6 / D-173 I-3). A `FormResponse` carries `values` (the
 *  visitor's actual answers) and `visitor` in PLAINTEXT — deliberately, because approval is the
 *  point at which the owner has taken the content into a working record. One list mixing redacted rows with full answers would teach the owner the
 *  wrong thing about both. Two lenses, each honest about what it shows.
 *
 *  ## What moved and what did not
 *
 *  Ported verbatim: the field projection (frozen snapshot order + labels), the visitor / source
 *  labels, value + time rendering, the detail meta block, the "Automate this form" Kitchen CTA,
 *  and the manual-run automation picker.
 *
 *  ⚠ **`fileRefSearch` in the run modal is not carried.** It needs `mirrorSearchCaller`, which is
 *  a `#data`-route caller; the original already treats it as optional
 *  (`...(opts.mirrorSearchCaller !== undefined ? { fileRefSearch } : {})`), so this degrades along
 *  a path the surface already models rather than inventing one. Build trigger: the first time a
 *  form-response automation needs a file ref picked at run time. */

import {
  type Conn,
  type FormCorrectionFile,
  type FormResponse,
  type FormResponseFormChoice,
  FORM_RESPONSE_LIFECYCLE_STATES,
  type FormResponseListCursor,
  type FormResponseListItem,
  type ServerRecipeListEntry,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { RunModal, escapeHtml as e, renderActionIcon, renderActionLabel, clientTimeHtml } from '@recued/ui-shared';
import { wireRunModal } from '../shell/run-modal.js';

import {
  buildFormResponseManualRunContext,
  findFormResponseAutomationsForResponse,
  type FormResponseAutomationRunMatch,
} from '../data/form-response-automation-run.js';
import { WEBCLIENT_RUN_RPC_TIMEOUT_MS } from '../realtime/rpc-conn.js';
import { listAllRecipes } from '../shell/paged-lists.js';
import { serializeShellRoute } from '../shell/route.js';
import { BATCH_HISTORY, createFormResponseBatchPanel, type FormResponseBatchMethods } from './form-response-batch-panel.js';
import { createFormCorrectionDialog } from './form-correction-dialog.js';
import { formResponseFields, renderFormResponseValue, renderFormResponseVisitorDetails } from './form-response-values.js';
import type { FormCorrectionRpcMethod } from '@recued/contracts';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';

import {
  formResponseSourceLabel, hasResponseFilters, initialResponsePosition, renderResponseFilters,
  responseListQuery, responseStatus, type ResponseListPosition,
} from './form-response-directory.js';

export { formResponseSourceLabel } from './form-response-directory.js';
export { formResponseFields } from './form-response-values.js';

/** ⛔ `execute` is taken from the CONN, not plumbed as a caller from
 *  `webclient-bootstrap.ts`. The host injects a full `Conn<ServerRpcRegistry>`, so the wider
 *  registry satisfies this Pick by contravariance — the whole lens costs no bootstrap edit. */
export type ReceptionFormResponseConn = Conn<
  Pick<
    ServerRpcRegistry,
    // D-320 — `packs.connections.recipe`: the Run tab's Connection lines.
    'form_response.list' | 'form_response.get' | 'recipe.list' | 'execute' | 'packs.connections.recipe'
      | 'data.file.attachments.get' | 'data.file.attachments.preview' | 'data.file.read' | FormResponseBatchMethods | FormCorrectionRpcMethod
  >
>;

export const FR_LENS_ROOT_ATTR = 'data-recued-reception-responses';
export const FR_LENS_ROW_ATTR = 'data-recued-reception-response-row';
export const FR_LENS_DETAIL_ATTR = 'data-recued-reception-response-detail';
export const FR_LENS_ACTION_ATTR = 'data-recued-reception-response-action';
export const FR_LENS_RECIPE_ATTR = 'data-recued-reception-response-recipe';
export const FR_LENS_PICKER_ATTR = 'data-recued-reception-response-picker';
export const FR_LENS_EMPTY_ATTR = 'data-recued-reception-response-empty';
export const FR_LENS_ERROR_ATTR = 'data-recued-reception-response-error';
export const FR_LENS_RETRY_ATTR = 'data-recued-reception-response-retry';
export const FR_LENS_DETAIL_RETRY_ATTR =
  'data-recued-reception-response-detail-retry';

/** ⛔ Ported verbatim from the `#data` surface — the sentence an owner reads when nothing has
 *  been accepted yet. It names WHERE the missing thing actually is, which is the only useful
 *  thing an empty state can say here. */
export const FR_LENS_EMPTY_COPY =
  'You have not accepted any answers yet. New ones wait in your Reception inbox until you say yes.';

// ════════════════════════════════════════════════════════════════
// Pure projection (ported)
// ════════════════════════════════════════════════════════════════

type PickerState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly matches: ReadonlyArray<FormResponseAutomationRunMatch> };

export const formResponseVisitorLabel = (
  response: Pick<FormResponseListItem, 'visitor'>,
): string =>
  typeof response.visitor.email === 'string' && response.visitor.email.length > 0
    ? response.visitor.email
    : 'Anonymous visitor';

const renderTime = (timestamp: number): string => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return e(String(timestamp));
  return clientTimeHtml(date);
};

// ════════════════════════════════════════════════════════════════
// Render
// ════════════════════════════════════════════════════════════════

const renderPicker = (state: PickerState): string => {
  if (state.status === 'idle') return '';
  if (state.status === 'loading') {
    return `<section ${FR_LENS_PICKER_ATTR}="loading"><p>Finding saved automations…</p></section>`;
  }
  if (state.status === 'error') {
    return `<section ${FR_LENS_PICKER_ATTR}="error">
      <p role="alert">${e(state.message)}</p>
      <button type="button" ${FR_LENS_ACTION_ATTR}="discover">${renderActionLabel('refresh', 'Try again')}</button>
    </section>`;
  }
  return `<section ${FR_LENS_PICKER_ATTR}="ready">
    <h3 tabindex="-1">Run this response now</h3>
    <p>This is an explicit manual run. Review the prefilled routing context and recipe configuration before confirming; the acceptance event is not re-emitted.</p>
    ${state.matches.length === 0
      ? '<p>No saved automation matches this response yet. Create one in Kitchen first.</p>'
      : `<ul role="list">${state.matches.map((match) => {
          const storedName: unknown = match.entry.recipe?.metadata?.name;
          const name = typeof storedName === 'string' && storedName.trim().length > 0
            ? storedName.trim()
            : match.entry.recipe_id;
          const scope = match.scope === 'this_form'
            ? 'This form'
            : match.scope === 'all_forms'
              ? 'All forms'
              : 'Filtered match';
          return `<li>
            <div><strong>${e(name)}</strong> <code>${e(match.entry.recipe_id)}</code></div>
            <span class="reception-responses-pill">${e(scope)}</span>
            <button type="button"
              aria-label="${e(`Look at it and run ${name} (${match.entry.recipe_id})`)}"
              ${FR_LENS_ACTION_ATTR}="review"
              ${FR_LENS_RECIPE_ATTR}="${e(match.entry.recipe_id)}">${renderActionLabel('play', 'Review and run')}</button>
          </li>`;
        }).join('')}</ul>`}
  </section>`;
};

type AttachmentView = Pick<FormCorrectionFile, 'file_id' | 'filename' | 'selection_revision'>;

const attachmentAnswer = (response: FormResponse): { name: string; fileId: string } | null => {
  const stamp = response.metadata.intake_attachment;
  if (!stamp || typeof stamp !== 'object' || !('field_name' in stamp) || typeof stamp.field_name !== 'string') return null;
  const fileId = response.values[stamp.field_name];
  return typeof fileId === 'string' && /^file:[a-f0-9]{32}$/u.test(fileId) ? { name: stamp.field_name, fileId } : null;
};

const renderDetail = (
  response: FormResponse,
  picker: PickerState,
  canRun: boolean,
  attachment: AttachmentView | null,
): string => {
  const fields = formResponseFields(response);
  const fileField = attachmentAnswer(response)?.name;
  const discovering = picker.status === 'loading';
  return `
    <section ${FR_LENS_DETAIL_ATTR}="${e(response.submission_id)}">
      <div class="reception-response-actions">
        <button type="button" ${FR_LENS_ACTION_ATTR}="close">← Back to form responses</button>
        <button type="button" ${FR_LENS_ACTION_ATTR}="corrections">Corrections</button>
      </div>
      <div class="reception-responses-header">
        <h2 tabindex="-1">${e(formResponseVisitorLabel(response))}</h2>
        <div class="reception-response-source">
          <strong>${e(formResponseSourceLabel(response))}</strong>
          ${response.lifecycle_state ? `<span>Status · ${e(responseStatus(response.lifecycle_state))}</span>` : ''}
        </div>
        <div class="reception-response-time">
          <span class="reception-responses-pill">Accepted</span> ${renderTime(response.accepted_at)}
        </div>
      </div>
      <h3>Answers</h3>
      ${fields.length === 0
        ? '<p>This response contains no submitted values.</p>'
        : `<dl class="reception-responses-fields">${fields.map((field) => `
            <div data-form-response-field="${e(field.name)}">
              <dt>${e(field.label)}</dt>
              <dd>${field.name === fileField
                ? attachment
                  ? `<span>${e(attachment.filename)}</span> <button type="button" ${FR_LENS_ACTION_ATTR}="preview-attachment">Preview attachment</button>`
                  : 'Attachment unavailable'
                : renderFormResponseValue(field)}</dd>
            </div>`).join('')}</dl>`}
      ${renderFormResponseVisitorDetails(response.visitor_details)}
      <details class="reception-response-reference">
        <summary>Submission details</summary>
        <dl class="reception-responses-meta">
          <div><dt>Form definition</dt><dd>${e(response.form_definition_id)}</dd></div>
          <div><dt>Endpoint</dt><dd>${e(response.endpoint_id)}</dd></div>
          <div><dt>Submitted</dt><dd>${renderTime(response.submitted_at)}</dd></div>
          <div><dt>Reference</dt><dd>${e(response.submission_id)}</dd></div>
        </dl>
      </details>
      <div class="reception-responses-automation">
        <div>
          <strong>Automations</strong>
          <span>Create a recipe for future responses${canRun ? ' or review a run for this one' : ''}.</span>
        </div>
        <div class="reception-responses-automation-actions">
          <a href="${e(serializeShellRoute('kitchen', 'new', 'form-response', response.form_definition_id))}">Automate this form</a>
          ${canRun
            ? `<button type="button" ${FR_LENS_ACTION_ATTR}="discover"${discovering
              ? ' aria-disabled="true" aria-busy="true"'
              : ''}>${renderActionLabel('play', discovering ? 'Looking for things that can run…' : 'Run this response')}</button>`
            : ''}
        </div>
      </div>
      ${renderPicker(picker)}
    </section>
  `;
};

const renderRows = (
  responses: readonly FormResponseListItem[],
  batches: ReturnType<typeof createFormResponseBatchPanel>,
  selected: string | null = null,
): string => `<ul class="reception-responses-list" role="list" aria-label="Form responses">${responses.map(response => `
    <li ${FR_LENS_ROW_ATTR}="${e(response.submission_id)}">
      ${selected === null ? batches.row(response) : ''}
      <button type="button" ${FR_LENS_ACTION_ATTR}="open"
        ${FR_LENS_RECIPE_ATTR}="${e(response.submission_id)}"${selected === response.submission_id ? ' aria-current="true"' : ''}>
        <strong>${e(formResponseVisitorLabel(response))}</strong>
        <span class="reception-response-info">
          <span class="reception-response-form">${e(formResponseSourceLabel(response))}</span>
          ${renderTime(response.accepted_at)}
        </span>
        ${response.lifecycle_state ? `<span class="reception-response-state">${e(responseStatus(response.lifecycle_state))}</span>` : ''}
        ${renderActionIcon('chevron-right')}
      </button>
    </li>`).join('')}</ul>`;

const renderList = (
  responses: readonly FormResponseListItem[],
  hasMore: boolean,
  loadingMore: boolean,
  batches: ReturnType<typeof createFormResponseBatchPanel>,
  filtered: boolean,
  pageError: string | null,
): string => `
  <section>
    <h2 tabindex="-1">Form responses <span class="reception-responses-pill">read-only</span></h2>
    <div class="reception-response-count">
      <span role="status">${responses.length} ${hasMore ? 'loaded' : responses.length === 1 ? 'response' : 'responses'}</span>
      ${filtered && !batches.selecting() ? `<button type="button" ${FR_LENS_ACTION_ATTR}="clear">Clear filters</button>` : ''}
      ${batches.toolbar(responses.length > 0)}
    </div>
    <div ${BATCH_HISTORY}>${batches.history()}</div>
    ${responses.length === 0
      ? `<p ${FR_LENS_EMPTY_ATTR}>${filtered ? 'No responses match these filters.' : e(FR_LENS_EMPTY_COPY)}</p>`
      : renderRows(responses, batches)}
    ${pageError ? `<p role="alert" ${FR_LENS_ERROR_ATTR}>${e(pageError)}</p>` : ''}
    ${hasMore
      ? `<button type="button" ${FR_LENS_ACTION_ATTR}="load-more" aria-disabled="${loadingMore ? 'true' : 'false'}">${
          loadingMore ? 'Loading…' : pageError ? 'Retry loading more' : 'Load more'
        }</button>`
      : ''}
  </section>
`;

export const RECEPTION_RESPONSES_STYLES = `
[${FR_LENS_ROOT_ATTR}] {
  box-sizing: border-box;
  display: grid;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  gap: 10px;
  container: responses / inline-size;
  color: var(--fg);
  overflow-wrap: anywhere;
}
[${FR_LENS_ROOT_ATTR}] *,
[${FR_LENS_ROOT_ATTR}] *::before,
[${FR_LENS_ROOT_ATTR}] *::after {
  box-sizing: border-box;
  min-width: 0;
}
[${FR_LENS_ROOT_ATTR}] h2 { font-size: 15px; font-weight: 680; margin: 0; }
[${FR_LENS_ROOT_ATTR}] h3 { font-size: 14px; font-weight: 660; margin: 0; }
[${FR_LENS_ROOT_ATTR}] [${FR_LENS_ACTION_ATTR}]:not([${FR_LENS_ACTION_ATTR}="open"]),
[${FR_LENS_ROOT_ATTR}] .reception-responses-automation-actions a {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
}
[${FR_LENS_ROOT_ATTR}] [${FR_LENS_ACTION_ATTR}]:not([${FR_LENS_ACTION_ATTR}="open"]):hover,
[${FR_LENS_ROOT_ATTR}] .reception-responses-automation-actions a:hover {
  background: var(--surface-sunk);
  text-decoration: none;
}
[${FR_LENS_ROOT_ATTR}] [${FR_LENS_ACTION_ATTR}="load-more"] { margin-top: 10px; }
[${FR_LENS_ROOT_ATTR}] [${FR_LENS_ACTION_ATTR}] > svg { flex-shrink: 0; }
[${FR_LENS_ROOT_ATTR}] [${FR_LENS_ACTION_ATTR}][hidden] { display: none; }
.reception-responses-pill { display: inline-block; max-width: 100%; flex: 0 0 auto; padding: 2px 8px; border-radius: 999px; background: var(--surface-sunk); color: var(--fg-muted); font-size: 11px; font-weight: 640; white-space: nowrap; }
.reception-response-filters {
  display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(9rem, .8fr);
  gap: 8px; margin: 0; padding: 0; border: 0;
}
.reception-response-filters label { position: relative; display: flex; align-items: center; }
.reception-response-filters label svg { position: absolute; left: 10px; pointer-events: none; color: var(--fg-muted); }
.reception-response-filters :is(input,select), .reception-batch-controls button, .reception-batch-panel button {
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--fg);
  min-height: var(--records-height,40px); padding: 6px 10px; font: inherit;
}
.reception-response-filters :is(input,select) { width: 100%; }
[data-recued-webclient-content] [${FR_LENS_ROOT_ATTR}] .reception-response-filters input[type=search][data-response-filter] { padding-inline-start: 36px; }
.reception-response-count, .reception-response-actions, .reception-response-source, .reception-response-time {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px;
}
.reception-response-results > section { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.reception-response-results :is(.reception-responses-list, [${FR_LENS_EMPTY_ATTR}], [${FR_LENS_ERROR_ATTR}], [${BATCH_HISTORY}]) { width: 100%; }
.reception-response-results [${BATCH_HISTORY}]:empty { display: none; }
.reception-response-count { flex: 1 1 auto; }
.reception-response-count > span, .reception-response-time, .reception-response-source span { color: var(--fg-muted); font-size: 12px; }
.reception-response-count .reception-batch-controls { margin-inline-start: auto; }
.reception-response-actions { justify-content: space-between; }
.reception-responses-list {
  width: 100%; margin: 0; padding: 0; list-style: none; border-radius: 11px;
  border: 1px solid var(--border); background: var(--surface); container: answers / inline-size;
}
.reception-responses-list li + li { border-top: 1px solid var(--border); }
.reception-responses-list button {
  display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) 6rem 11rem 16px;
  gap: 4px 12px; align-items: center; width: 100%; max-width: 100%; padding: 13px 14px;
  border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere;
}
.reception-responses-list button:is(:focus,[aria-current]) { background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent); }
.reception-responses-list button:hover:not(:focus,[aria-current]) { background: var(--surface-sunk); }
.reception-responses-list button:is(:hover,[aria-current]) strong { color: var(--accent); }
.reception-responses-list :is(span,time,svg) { color: var(--fg-muted); font-size: 12px; }
.reception-response-info { display: contents; }
.reception-responses-list time { grid-area: 1 / 4; text-align: end; }
.reception-responses-list svg { grid-column: 5; }
.reception-response-state {
  justify-self: start; padding: 2px 8px; border-radius: 20px; background: var(--surface-sunk); font-weight: 600;
}
.reception-response-review { min-height: calc(100dvh - 130px); display: grid; grid-template-columns: minmax(0,1fr); gap: 16px; align-items: start; }
.reception-response-review > .reception-responses-list { display: none; }
[${FR_LENS_DETAIL_ATTR}] { display: grid; gap: 10px; }
.reception-responses-header { display: flex; width: 100%; min-width: 0; max-width: 100%; align-items: center; flex-wrap: wrap; gap: 5px 12px; }
[${FR_LENS_ROOT_ATTR}] .reception-responses-header h2 { flex-basis: 100%; font-size: 18px; overflow-wrap: anywhere; }
.reception-responses-meta, .reception-responses-fields {
  display: grid; gap: 12px; margin: 0; padding: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface);
}
.reception-responses-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.reception-responses-fields > div { display: grid; grid-template-columns: minmax(0, 30%) minmax(0, 1fr); gap: 4px 12px; }
.reception-responses-meta dt, .reception-responses-fields dt { color: var(--fg-muted); font-size: 12px; font-weight: 600; }
.reception-responses-meta dd, .reception-responses-fields dd { margin: 0; font-size: 13px; white-space: pre-wrap; }
.reception-response-reference summary { padding-block: 10px; color: var(--fg-muted); font-weight: 600; cursor: pointer; }
@container responses (min-width: 720px) {
  .reception-response-review:has(> ul) { grid-template-columns: minmax(0, 38%) minmax(0, 1fr); }
  .reception-response-review > .reception-responses-list {
    display: block; overflow: auto; max-height: max(15rem, 100dvh - 152px); position: sticky; top: calc(var(--records-height) + 12px);
  }
}
@container responses (max-width: 600px) {
  .reception-response-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .reception-response-filters label { grid-column: 1 / -1; }
  .reception-responses-fields > div, .reception-responses-meta { grid-template-columns: minmax(0, 1fr); }
  [${FR_LENS_ROOT_ATTR}] .reception-response-actions [${FR_LENS_ACTION_ATTR}] { font-size: 12px; padding-inline: 8px; }
}
@container answers (max-width: 680px) {
  .reception-responses-list button { grid-template-columns: minmax(0, 1fr) auto 16px; gap: 3px 8px; padding: 10px 12px; }
  .reception-responses-list strong { grid-column: 1; }
  .reception-response-state { grid-area: 1 / 2; }
  .reception-response-info { display: flex; grid-area: 2 / 1 / 3 / 3; flex-wrap: wrap; gap: 0 12px; justify-content: space-between; }
  .reception-responses-list svg { grid-area: 1 / 3 / span 2; }
}
@container answers (max-width: 300px) {
  .reception-responses-list strong { grid-column: 1 / 3; }
  .reception-response-state { grid-area: 2 / 2; }
  .reception-response-info { grid-area: 2 / 1; }
}
.reception-responses-automation { display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; padding: 12px 14px; border: 1px solid var(--border); border-radius: 11px; background: var(--surface-sunk); }
.reception-responses-automation span { display: block; color: var(--fg-muted); font-size: 12px; }
.reception-responses-automation-actions { display: flex; max-width: 100%; flex-wrap: wrap; gap: 8px; align-items: center; }
.reception-batch-controls { display: flex; flex-wrap: wrap; gap: 8px; }
.reception-batch-panel { display: grid; min-width: 0; gap: 8px; margin-block: 12px; padding: 12px; border: 1px solid var(--border); border-radius: 11px; }
.reception-batch-panel h3, .reception-batch-panel p { margin: 0; }
.reception-batch-panel label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.reception-batch-panel select { max-width: 100%; min-width: 0; }
.reception-batch-controls button, .reception-batch-panel button { cursor: pointer; font-weight: 600; }
.reception-batch-controls button[aria-disabled="true"], .reception-batch-panel button[aria-disabled="true"] { opacity: .6; }
.reception-responses-list li:has(> input[data-response-batch-action]) { display: flex; align-items: center; gap: 4px; }
.reception-responses-list input[data-response-batch-action] { flex-shrink: 0; margin-inline-start: 12px; }
.reception-batch-results { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.reception-batch-results li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding-block: 8px; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
.reception-batch-results small { flex-basis: 100%; color: var(--fg-muted); }
[${FR_LENS_ROOT_ATTR}] pre { margin: 0; white-space: pre-wrap; word-break: break-word; }
`;

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export interface ReceptionFormResponseLensOptions {
  position?: ResponseListPosition;
  /** D-269 step 1 — the server's resolved IANA zone, forwarded to the run
   *  modal's scheduled-activation stamp. Absent ⇒ this browser's, as before. */
  serverTimeZone?: () => string | undefined;
  host: HTMLElement;
  conn: ReceptionFormResponseConn;
  document?: Document;
  /** Absent ⇒ the manual-run picker is not offered (the original's `canRunAutomation`). */
  enableManualRun?: boolean;
}

export interface ReceptionFormResponseLensMount {
  getState(): {
    responses: readonly FormResponseListItem[];
    detailId: string | null;
    loading: boolean;
    error: string | null;
  };
  refresh(): Promise<void>;
  open(submissionId: string): Promise<void>;
  dispose(): void;
}

const errMessage = (err: unknown): string =>
  err instanceof Error && err.message.length > 0
    ? err.message
    : 'Recued could not load the answers.';

export const mountReceptionFormResponseLens = (
  opts: ReceptionFormResponseLensOptions,
): ReceptionFormResponseLensMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountReceptionFormResponseLens: no document available - pass opts.document for non-browser environments',
    );
  }
  const canRun = opts.enableManualRun ?? true;
  const root = doc.createElement('div');
  root.setAttribute(FR_LENS_ROOT_ATTR, '');
  opts.host.appendChild(root);

  const scroller = () => root.closest?.<HTMLElement>('[data-recued-webclient-content]');
  const position = opts.position ?? initialResponsePosition();
  let choices: readonly FormResponseFormChoice[] | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let returnTop = 0;
  let pageError: string | null = null;
  let responses: readonly FormResponseListItem[] = [];
  let cursor: FormResponseListCursor | null = null;
  let loadingMore = false;
  let detailId: string | null = null;
  let detail: FormResponse | null = null;
  let attachment: AttachmentView | null = null;
  let attachmentPreview: AbortController | undefined;
  let detailRead = 0;
  let loadingDetail = false;
  let retryingDetail = false;
  let picker: PickerState = { status: 'idle' };
  let loading = true;
  let retryingList = false;
  let error: string | null = null;
  let disposed = false;
  let generation = 0;
  let runModal: RunModal.RunModalHandle | null = null;
  const filePreview: FilePreviewCallers = {
    preview: args => opts.conn('data.file.attachments.preview', args),
    read: args => opts.conn('data.file.read', args),
  };
  const readAttachment = async (response: FormResponse | null): Promise<AttachmentView | null> => {
    const fileId = response && attachmentAnswer(response)?.fileId;
    if (!fileId) return null;
    const file = await opts.conn('data.file.attachments.get', { record_id: fileId }).catch(() => null);
    return file?.file_id === fileId ? file : null;
  };
  const corrections = createFormCorrectionDialog(doc, opts.conn, filePreview);
  const batches = createFormResponseBatchPanel({
    conn: opts.conn, window: doc.defaultView, currentRows: () => responses, responseLabel: formResponseVisitorLabel,
    openResponse: id => { void open(id, true); },
    repaint(scope, focus) {
      if (disposed || loading || detailId !== null) return;
      const key = focus ?? batches.captureFocus(root);
      if (scope === 'all') render(activePaginationFocus());
      else {
        const host = queryOne(`[${BATCH_HISTORY}]`);
        if (host) host.innerHTML = batches.history();
      }
      batches.restoreFocus(root, key);
    },
  });

  type ResponseFocusTarget =
    | { kind: 'discover' }
    | { kind: 'detail-back' }
    | { kind: 'detail-heading' }
    | { kind: 'detail-retry' }
    | { kind: 'list-heading' }
    | { kind: 'list-retry' }
    | { kind: 'load-more' }
    | { kind: 'picker-heading' }
    | { kind: 'picker-retry' }
    | { kind: 'row'; submissionId: string };

  const queryOne = (selector: string): HTMLElement | null => {
    // The compact unit-test DOM stores `innerHTML` without parsing it. Browsers provide this
    // query API; keeping it optional preserves those string-rendering tests.
    const querySelector = (
      root as HTMLElement & {
        querySelector?: (selectors: string) => Element | null;
      }
    ).querySelector;
    return typeof querySelector === 'function'
      ? querySelector.call(root, selector) as HTMLElement | null
      : null;
  };

  const responseFocusElement = (target: ResponseFocusTarget): HTMLElement | null => {
    if (target.kind === 'discover') {
      return queryOne(
        `.reception-responses-automation-actions [${FR_LENS_ACTION_ATTR}="discover"]`,
      );
    }
    if (target.kind === 'detail-back') {
      return queryOne(`[${FR_LENS_ACTION_ATTR}="close"]`);
    }
    if (target.kind === 'detail-heading') {
      return queryOne(`[${FR_LENS_DETAIL_ATTR}] h2`);
    }
    if (target.kind === 'detail-retry') {
      return queryOne(`[${FR_LENS_DETAIL_RETRY_ATTR}]`);
    }
    if (target.kind === 'list-heading') {
      return queryOne('section > h2');
    }
    if (target.kind === 'list-retry') {
      return queryOne(`[${FR_LENS_RETRY_ATTR}]`);
    }
    if (target.kind === 'load-more') {
      return queryOne(`[${FR_LENS_ACTION_ATTR}="load-more"]`);
    }
    if (target.kind === 'picker-heading') {
      return queryOne(`[${FR_LENS_PICKER_ATTR}="ready"] h3`);
    }
    if (target.kind === 'picker-retry') {
      return queryOne(
        `[${FR_LENS_PICKER_ATTR}="error"] [${FR_LENS_ACTION_ATTR}="discover"]`,
      );
    }
    const querySelectorAll = (
      root as HTMLElement & {
        querySelectorAll?: (selectors: string) => NodeListOf<Element>;
      }
    ).querySelectorAll;
    const rows = typeof querySelectorAll === 'function'
      ? Array.from(querySelectorAll.call(root, `[${FR_LENS_ACTION_ATTR}="open"]`))
      : [];
    const exact = rows.find(
      (row) => row.getAttribute(FR_LENS_RECIPE_ATTR) === target.submissionId,
    );
    return (exact as HTMLElement | undefined) ?? queryOne('section > h2');
  };

  const ownsResponseFocus = (target: ResponseFocusTarget): boolean => {
    const activeElement = (doc as Document & { activeElement?: Element | null }).activeElement;
    return activeElement != null && activeElement === responseFocusElement(target);
  };

  const restoreResponseFocus = (target: ResponseFocusTarget | null): void => {
    if (target === null) return;
    const control = responseFocusElement(target);
    control?.focus?.({ preventScroll: true });
    if (target.kind === 'detail-back' || target.kind === 'detail-heading') {
      queryOne('.reception-response-review')?.scrollIntoView({ block: 'start' });
    } else {
      control?.scrollIntoView?.({ block: 'nearest' });
    }
  };

  const activePaginationFocus = (): ResponseFocusTarget | null => {
    const activeElement = (doc as Document & { activeElement?: Element | null }).activeElement;
    if (activeElement == null) return null;
    const contains = (
      root as HTMLElement & { contains?: (other: Node | null) => boolean }
    ).contains;
    if (typeof contains === 'function' && !contains.call(root, activeElement)) return null;
    const action = activeElement.getAttribute(FR_LENS_ACTION_ATTR);
    if (action === 'load-more') return { kind: 'load-more' };
    if (action !== 'open') return null;
    const submissionId = activeElement.getAttribute(FR_LENS_RECIPE_ATTR);
    return submissionId === null ? null : { kind: 'row', submissionId };
  };

  const render = (focus: ResponseFocusTarget | null = null): void => {
    corrections.sync();
    if (disposed) return;
    const listLoadFailed = error !== null
      && detailId === null
      && responses.length === 0;
    const retryStateAttrs = retryingList
      ? ' aria-disabled="true" aria-busy="true"'
      : '';
    const retryLabel = retryingList ? 'Retrying…' : 'Retry';
    const clear = hasResponseFilters(position) ? `<button type="button" ${FR_LENS_ACTION_ATTR}="clear">Clear filters</button>` : '';
    const listRetry = `<button type="button" ${FR_LENS_ACTION_ATTR}="retry-list" ${FR_LENS_RETRY_ATTR}${retryStateAttrs}>${renderActionLabel('refresh', retryLabel)}</button>`;
    const detailRetryStateAttrs = retryingDetail
      ? ' aria-disabled="true" aria-busy="true"'
      : '';
    const detailRetryLabel = retryingDetail ? 'Retrying…' : 'Retry';
    const detailRetry = `<button type="button" ${FR_LENS_ACTION_ATTR}="retry-detail" ${FR_LENS_DETAIL_RETRY_ATTR}${detailRetryStateAttrs}>${renderActionLabel('refresh', detailRetryLabel)}</button>`;
    const errorBlock = error === null
      ? ''
      : listLoadFailed
        ? `<div ${FR_LENS_ERROR_ATTR} role="${retryingList ? 'status' : 'alert'}">${e(error)} ${listRetry} ${clear}</div>`
        : `<p ${FR_LENS_ERROR_ATTR} role="${retryingDetail ? 'status' : 'alert'}">${e(error)}</p>`;
    let body: string;
    if (loading) {
      body = '<p role="status">Loading form responses…</p>';
    } else if (detailId !== null) {
      body = loadingDetail && !retryingDetail
        ? `<section ${FR_LENS_DETAIL_ATTR}="${e(detailId)}">
             <button type="button" ${FR_LENS_ACTION_ATTR}="close">← Back to form responses</button>
             <p>Loading response…</p>
           </section>`
        : detail === null
          ? `<section ${FR_LENS_DETAIL_ATTR}="${e(detailId)}">
               <button type="button" ${FR_LENS_ACTION_ATTR}="close">← Back to form responses</button>
               <p>${error === null
                 ? 'Recued could not find this answer.'
                 : 'Recued could not open this answer. Try again, or go back to the list.'}</p>
               ${error === null ? '' : detailRetry}
             </section>`
          : renderDetail(detail, picker, canRun, attachment);
    } else if (error !== null && responses.length === 0) {
      // ⛔ Never the empty copy on a failed load — "no responses yet" and "I could not ask" are
      // opposite claims (the same defect the records panel's test forbids).
      body = '';
    } else {
      body = renderList(responses, cursor !== null, loadingMore, batches, hasResponseFilters(position), pageError);
    }
    const batchFocus = batches.captureFocus(root);
    if (detailId !== null && !loading) {
      const offset = queryOne('.reception-responses-list')?.scrollTop ?? 0;
      const expanded = queryOne('.reception-response-reference[open]') && detail !== null;
      root.innerHTML = `<style>${RECEPTION_RESPONSES_STYLES}</style>
        <div class="reception-response-review">
          ${responses.length ? renderRows(responses, batches, detailId) : ''}
          <div class="reception-response-reader">${errorBlock}${body}</div>
        </div>`;
      if (expanded) queryOne('.reception-response-reference')?.setAttribute('open', '');
      const list = queryOne('.reception-responses-list');
      const current = queryOne('[aria-current="true"]');
      if (list && current && list.clientHeight) {
        list.scrollTop = offset;
        const top = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (top < 0 || top + current.offsetHeight > list.clientHeight) {
          list.scrollTop += top - (list.clientHeight - current.offsetHeight) / 2;
        }
      }
    } else {
      // Leave the actual input and selects mounted through filtering and batch
      // refreshes, including the caret, composition and on-screen keyboard.
      const results = queryOne('.reception-response-results');
      const controls = queryOne('.reception-response-filters') as HTMLFieldSetElement | null;
      const content = errorBlock + body;
      if (results && controls) {
        controls.disabled = batches.selecting();
        results.innerHTML = content;
      } else {
        root.innerHTML = `<style>${RECEPTION_RESPONSES_STYLES}</style>
          ${choices ? renderResponseFilters(position, choices) : ''}
          <div class="reception-response-results">${content}</div>`;
        if (batches.selecting()) queryOne('.reception-response-filters')?.setAttribute('disabled', '');
      }
    }
    restoreResponseFocus(focus);
    if (!focus) batches.restoreFocus(root, batchFocus);
  };

  const load = async (retryFocus = false): Promise<void> => {
    const mine = ++generation;
    const pendingFocus: ResponseFocusTarget | null = retryFocus
      && ownsResponseFocus({ kind: 'list-retry' })
        ? { kind: 'list-retry' }
        : null;
    loading = true;
    loadingMore = false;
    pageError = null;
    retryingList = retryFocus;
    if (!retryFocus) error = null;
    render(pendingFocus);
    const query = responseListQuery(position);
    try {
      // Choices cover the entire collection. Their presence also confirms
      // that this server supports email search, including beyond page one.
      const result = await opts.conn('form_response.list', {
        ...query, ...(choices === null ? { include_form_choices: true } : {}),
      });
      if (disposed || mine !== generation) return;
      choices = result.form_choices ?? choices;
      if (!choices && hasResponseFilters(position)) {
        throw new Error('This server cannot filter responses. Clear the filters to show all responses.');
      }
      responses = result.responses;
      cursor = result.next_cursor ?? null;
      // Rebuild the requested depth from fresh cursors. The other tab never
      // retains private results, and a newly accepted row can shift every page.
      let pages = 1;
      while (cursor && pages < position.pages) {
        const next = await opts.conn('form_response.list', { ...query, before: cursor });
        if (disposed || mine !== generation) return;
        responses = [...responses, ...next.responses];
        cursor = next.next_cursor ?? null;
        pages++;
      }
      position.pages = pages;
      error = null;
    } catch (err) {
      if (disposed || mine !== generation) return;
      responses = [];
      cursor = null;
      error = errMessage(err);
    }
    const owned = pendingFocus !== null && ownsResponseFocus(pendingFocus);
    loading = false;
    retryingList = false;
    render(owned && !error ? { kind: 'list-heading' } : owned ? pendingFocus : null);
    const pane = scroller();
    if (!error && position.scrollTop && pane && !owned) pane.scrollTop = position.scrollTop;
  };

  const filter = (delay = false): void => {
    clearTimeout(searchTimer);
    position.pages = 1;
    position.scrollTop = 0;
    responses = [];
    cursor = null;
    if (delay) {
      // Invalidate pagination as soon as text changes, before debouncing
      // the next server read. A late page belongs to the previous query.
      generation++;
      loading = true;
      retryingList = false;
      error = null;
      render();
      searchTimer = setTimeout(() => void load(), 200);
    } else {
      void load();
    }
  };

  const loadMore = async (): Promise<void> => {
    if (cursor === null || loadingMore || loading) return;
    const mine = generation;
    loadingMore = true;
    pageError = null;
    let firstAppendedId: string | undefined;
    let advance = false;
    render({ kind: 'load-more' });
    try {
      const result = await opts.conn('form_response.list', { ...responseListQuery(position), before: cursor });
      if (disposed || mine !== generation) return;
      firstAppendedId = result.responses[0]?.submission_id;
      // Never jump over a full page of new rows just to keep Load more focused.
      advance = result.responses.length > 1 || !result.next_cursor;
      responses = [...responses, ...result.responses];
      cursor = result.next_cursor ?? null;
      position.pages++;
    } catch (err) {
      if (disposed || mine !== generation) return;
      pageError = errMessage(err);
    }
    loadingMore = false;
    if (detailId !== null) return;
    const focus = activePaginationFocus();
    render(focus?.kind === 'load-more' && advance
      ? { kind: 'row', submissionId: firstAppendedId ?? responses.at(-1)?.submission_id ?? '' }
      : focus);
  };

  const open = async (
    submissionId: string,
    focusDetail = false,
    retryFocus = false,
  ): Promise<void> => {
    if (disposed) return;
    if (detailId === null) returnTop = scroller()?.scrollTop ?? 0;
    const pendingFocus: ResponseFocusTarget | null = retryFocus
      ? ownsResponseFocus({ kind: 'detail-retry' })
        ? { kind: 'detail-retry' }
        : null
      : focusDetail
        ? { kind: 'detail-back' }
        : null;
    attachmentPreview?.abort();
    const request = ++detailRead;
    const current = () => !disposed && detailId === submissionId && detailRead === request;
    detailId = submissionId;
    detail = null;
    attachment = null;
    picker = { status: 'idle' };
    loadingDetail = true;
    retryingDetail = retryFocus;
    if (!retryFocus) error = null;
    render(pendingFocus);
    try {
      const result = await opts.conn('form_response.get', { submission_id: submissionId });
      if (!current()) return;
      const file = await readAttachment(result.response);
      if (!current()) return;
      detail = result.response ?? null;
      attachment = file;
      error = null;
    } catch (err) {
      if (!current()) return;
      error = errMessage(err);
    } finally {
      if (current()) {
        const shouldAdvanceFocus = pendingFocus !== null
          && ownsResponseFocus(pendingFocus);
        loadingDetail = false;
        retryingDetail = false;
        render(
          shouldAdvanceFocus
            ? detail === null
              ? error === null
                ? { kind: 'detail-back' }
                : pendingFocus
              : { kind: 'detail-heading' }
            : null,
        );
      }
    }
  };

  const close = (): void => {
    const returnId = detailId;
    attachmentPreview?.abort();
    detailId = null;
    detail = null;
    attachment = null;
    loadingDetail = false;
    retryingDetail = false;
    picker = { status: 'idle' };
    error = null;
    render();
    const pane = scroller();
    if (pane) pane.scrollTop = returnTop;
    if (returnId !== null) restoreResponseFocus({ kind: 'row', submissionId: returnId });
  };

  const discover = async (): Promise<void> => {
    if (detail === null || picker.status === 'loading') return;
    const anchor = detail;
    picker = { status: 'loading' };
    const pendingFocus: ResponseFocusTarget = { kind: 'discover' };
    render(pendingFocus);
    try {
      const result = await listAllRecipes((request) => opts.conn('recipe.list', request));
      if (disposed || detail !== anchor) return;
      const entries: ReadonlyArray<ServerRecipeListEntry> = result.recipes;
      // ⚠ Arg order is (recipes, response) — I had it backwards first, and BOTH params are
      // object-ish so a swap would have typechecked in a looser signature.
      picker = {
        status: 'ready',
        matches: findFormResponseAutomationsForResponse(entries, anchor),
      };
    } catch (err) {
      if (disposed || detail !== anchor) return;
      picker = { status: 'error', message: errMessage(err) };
    } finally {
      if (!disposed && detail === anchor) {
        const shouldAdvanceFocus = ownsResponseFocus(pendingFocus);
        render(
          shouldAdvanceFocus
            ? picker.status === 'ready'
              ? { kind: 'picker-heading' }
              : picker.status === 'error'
                ? { kind: 'picker-retry' }
                : pendingFocus
            : null,
        );
      }
    }
  };

  const review = (recipeId: string): void => {
    if (runModal !== null || detail === null || picker.status !== 'ready') return;
    const match = picker.matches.find((candidate) => candidate.entry.recipe_id === recipeId);
    if (match === undefined) return;
    try {
      const handle = wireRunModal({
      ...(opts.serverTimeZone ? { serverTimeZone: opts.serverTimeZone } : {}),
        recipe: match.entry,
        document: doc,
        initialTab: 'run',
        // Sourced from the conn — see the header: no bootstrap caller is plumbed for this lens.
        execute: (args) =>
          opts.conn('execute', { ...args, trigger_source: 'manual' }, { timeout: WEBCLIENT_RUN_RPC_TIMEOUT_MS }) as never,
        // D-320 — the Run tab's Connection lines, from the recipe's slots.
        connectionSlots: () => opts.conn('packs.connections.recipe', { recipe_id: match.entry.recipe_id }) as never,
        onClose: () => {
          if (runModal === handle) runModal = null;
        },
      });
      handle.setContextValues(buildFormResponseManualRunContext(detail));
      runModal = handle;
      const portal = (doc as { body?: HTMLElement }).body ?? opts.host;
      portal.appendChild(handle.element);
    } catch (err) {
      picker = { status: 'error', message: errMessage(err) };
      render();
    }
  };

  const onClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (target === null || typeof target.getAttribute !== 'function') return;
    if (batches.click(target)) return;
    const actionTarget = target.getAttribute(FR_LENS_ACTION_ATTR) !== null
      ? target
      : typeof target.closest === 'function'
        ? target.closest(`[${FR_LENS_ACTION_ATTR}]`) as HTMLElement | null
        : null;
    if (actionTarget === null) return;
    const action = actionTarget.getAttribute(FR_LENS_ACTION_ATTR);
    if (action === null) return;
    if (action === 'clear' && !batches.selecting()) {
      Object.assign(position, initialResponsePosition());
      queryOne('.reception-response-filters')?.remove();
      filter();
      queryOne('[data-response-filter="email"]')?.focus();
      return;
    }
    if (action === 'open') {
      const id = actionTarget.getAttribute(FR_LENS_RECIPE_ATTR);
      if (id !== null) void open(id, true);
      return;
    }
    if (action === 'close') return close();
    if (action === 'preview-attachment' && attachment) {
      attachmentPreview?.abort();
      attachmentPreview = new AbortController();
      actionTarget.focus({ preventScroll: true });
      void openFilePreview(doc, {
        record_id: attachment.file_id, filename: attachment.filename, selection_revision: attachment.selection_revision,
      }, filePreview, attachmentPreview.signal);
      return;
    }
    if (action === 'corrections' && detail && detailId === detail.submission_id) {
      const id = detail.submission_id;
      const current = () => !disposed && detailId === id && detail?.submission_id === id;
      corrections.open({
        submissionId: id,
        current,
        restoreFocus: () => queryOne(`[${FR_LENS_ACTION_ATTR}="corrections"]`)?.focus(),
        onApplied(response, replacement) {
          if (!current() || response.submission_id !== id) return;
          detail = response;
          const fileId = attachmentAnswer(response)?.fileId;
          if (replacement && replacement.file_id === fileId) attachment = replacement;
          else if (attachment?.file_id !== fileId) {
            attachment = null;
            void readAttachment(response).then(file => {
              if (!file || !current() || detail !== response) return;
              attachment = file;
              render();
            });
          }
          render();
        },
      });
      return;
    }
    if (action === 'retry-detail') {
      if (loadingDetail || detailId === null) return;
      return void open(detailId, false, true);
    }
    if (action === 'retry-list') {
      if (loading) return;
      return void load(true);
    }
    if (action === 'load-more') return void loadMore();
    if (action === 'discover') return void discover();
    if (action === 'review') {
      const recipeId = actionTarget.getAttribute(FR_LENS_RECIPE_ATTR);
      if (recipeId !== null) review(recipeId);
    }
  };
  const onInput = (ev: Event): void => {
    const target = ev.target as HTMLInputElement;
    if (target.getAttribute('data-response-filter') !== 'email' || batches.selecting()) return;
    position.email = target.value;
    filter(true);
  };

  const onChange = (ev: Event): void => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target || typeof target.getAttribute !== 'function') return;
    const field = target.getAttribute('data-response-filter');
    if (!field) return batches.change(target);
    if (batches.selecting()) return;
    const value = target.value;
    if (field === 'form' && (!value || choices?.some(form => form.form_definition_id === value))) {
      position.formId = value;
      filter();
    } else if (field === 'status') {
      const status = FORM_RESPONSE_LIFECYCLE_STATES.find(state => state === value);
      if (value && !status) return;
      position.status = status ?? '';
      filter();
    }
  };

  root.addEventListener('input', onInput);
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  if (canRun) batches.mount();
  void load();

  return {
    getState: () => ({ responses, detailId, loading, error }),
    refresh: () => load(),
    open,
    dispose: () => {
      if (disposed) return;
      if (!loading && !error) position.scrollTop = detailId === null ? scroller()?.scrollTop ?? 0 : returnTop;
      disposed = true;
      clearTimeout(searchTimer);
      root.removeEventListener('input', onInput);
      attachmentPreview?.abort();
      root.removeEventListener('click', onClick);
      root.removeEventListener('change', onChange);
      batches.dispose();
      corrections.dispose();
      runModal?.destroy();
      root.remove();
    },
  };
};
