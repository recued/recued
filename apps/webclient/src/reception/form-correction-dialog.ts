import { formatClientDateTime } from '@recued/ui-shared';
import {
  FORM_CORRECTION_MESSAGE_MAX,
  type Conn, type FormCorrectionCreateRequest, type FormCorrectionDetail, type FormCorrectionFile, type FormCorrectionList,
  type FormCorrectionRpcMethod, type FormCorrectionState, type FormResponse, type ServerRpcRegistry,
} from '@recued/contracts';
import { copyText } from '../shell/copy-text.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { SECRET_STATE_ATTR, paintSecretLink, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';

const label: Record<FormCorrectionState, string> = {
  awaiting: 'Waiting for answers',
  received: 'Ready to review',
  applied: 'Applied',
  cancelled: 'Cancelled',
  expired: 'Expired',
};
const e = (s: string): string => s.replace(/[&<>"']/gu, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]!);
const date = (at: number): string => formatClientDateTime(at);
const answer = (value: string | null): string => value === null ? 'No answer' : value === '' ? 'Blank' : e(value);

export const createFormCorrectionDialog = (
  doc: Document, conn: Conn<Pick<ServerRpcRegistry, FormCorrectionRpcMethod>>, preview: FilePreviewCallers,
) => {
  let active: { current(): boolean; close(restore: boolean): void } | undefined;
  return {
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(opts: {
      submissionId: string;
      current(): boolean;
      restoreFocus(): void;
      onApplied(response: FormResponse, attachment?: FormCorrectionFile): void;
    }) {
      if (active) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'reception-correction-dialog';
      dialog.setAttribute('aria-labelledby', 'reception-correction-heading');
      const address = { submission_id: opts.submissionId };
      let mode: 'list' | 'compose' | 'detail' = 'list';
      let list: FormCorrectionList | undefined;
      let detail: FormCorrectionDetail | undefined;
      /** The correction link the owner pressed Show on. A link paints its server's address and a mask
       *  until then (`../shell/secret-on-screen.ts`), so another request's link starts hidden. */
      let shownLink: string | undefined;
      let selectedFields = new Set<string>();
      let note = '';
      let error = '';
      let status = '';
      let busy = false;
      let mutating = false;
      let needsRefresh = false;
      let draft: FormCorrectionCreateRequest | undefined;
      let copyVersion = 0;
      const lifetime = new AbortController();
      const owner = {
        current: opts.current,
        close(restore: boolean) {
          if (active !== owner) return;
          active = undefined;
          lifetime.abort();
          dialog.close();
          dialog.remove();
          if (restore && opts.current()) opts.restoreFocus();
        },
      };
      const alive = () => active === owner && opts.current();
      const focus = (selector: string) => dialog.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      const action = (name: string, text: string, disabled = busy) =>
        `<button type="button" data-correction-action="${name}"${disabled ? ' disabled' : ''}>${text}</button>`;
      const fileAnswer = (file: FormCorrectionFile | null, description: string) => file
        ? `<button type="button" data-correction-action="preview" data-correction-file="${e(file.file_id)}"
            aria-label="Preview ${description} attachment" ${busy ? 'disabled' : ''}>${e(file.filename)}</button>
            <small>Scan status ${e(file.scan_status)}</small>`
        : 'File unavailable';
      const hasWorkingAnswer = (field: FormCorrectionDetail['fields'][number], view: FormCorrectionDetail) =>
        view.request.state !== 'applied' && field.current !== field.original;
      const version = (key: 'original' | 'working' | 'proposed', title: string, value: string) =>
        `<div data-correction-version="${key}"><dt>${title}</dt><dd>${value}</dd></div>`;
      const renderField = (field: FormCorrectionDetail['fields'][number], view: FormCorrectionDetail) => {
        const working = hasWorkingAnswer(field, view);
        return `<li data-correction-answer="${e(field.name)}"><h3>${e(field.label)}</h3>
          <dl${working ? ' data-correction-has-working' : ''}>
            ${version('original', field.files ? 'Original attachment' : 'Original answer', field.files
              ? fileAnswer(field.files.original, 'original') : view.original_available ? answer(field.original) : 'Unavailable')}
            ${working ? version('working', field.files ? 'Current attachment' : 'Working answer',
              field.files ? fileAnswer(field.files.current, 'current') : answer(field.current)) : ''}
            ${view.request.received_at !== undefined ? version('proposed',
              field.files ? 'Replacement attachment' : view.request.state === 'applied' ? 'Applied correction' : 'Proposed correction',
              field.files ? fileAnswer(field.files.proposed, 'replacement') : answer(field.proposed)) : ''}
          </dl></li>`;
      };
      const renderDetail = (view: FormCorrectionDetail): string => `
        <p>${view.request.state === 'awaiting' && view.fields.some(field => field.files) ? 'Waiting for correction' : label[view.request.state]}${view.request.state === 'awaiting' ? ` · Expires ${e(date(view.request.expires_at))}` : ''}</p>
        ${view.message ? `<p class="reception-correction-value">${e(view.message)}</p>` : ''}
        ${view.share_url ? `
          <label>Correction link <input data-correction-link type="text" readonly value="${e(secretLinkText(view.share_url, shownLink === view.share_url))}" ${SECRET_STATE_ATTR}="${secretState(shownLink === view.share_url)}"></label>
          ${action('copy', 'Copy correction link')}${action('show-link', secretToggleLabel(shownLink === view.share_url, 'the link'), false)}`
          : view.request.state === 'awaiting' ? '<p>Reception sharing is currently unavailable.</p>' : ''}
        <ul class="reception-correction-comparisons" role="list"${view.fields.some(field => hasWorkingAnswer(field, view)) ? ' data-correction-show-working' : ''}>
          ${view.fields.map(field => renderField(field, view)).join('')}
        </ul>
        ${view.request.state === 'awaiting' ? action('cancel-request', 'Cancel request') : ''}
      `;
      const renderList = () => list ? `
        ${list.fields.length ? action('compose', 'Request a correction') : '<p>This response has no answers or attachments available to correct.</p>'}
        ${list.requests.length ? `<ul class="reception-correction-requests">
          ${list.requests.map(row => `<li>
            <button type="button" data-correction-action="open" data-correction-id="${e(row.correction_id)}"${busy ? ' disabled' : ''}>
              <strong>${label[row.state]}</strong> · ${e(date(row.created_at))}
            </button></li>`).join('')}
        </ul>${list.next_offset !== undefined ? action('more', 'Load more requests') : ''}`
          : '<p>There are no correction requests for this response.</p>'}
      ` : '';
      const renderCompose = () => `
        <form id="reception-correction-form">
          <fieldset${busy || draft ? ' disabled' : ''}>
            <legend>Answers to correct</legend>
            ${(list?.fields ?? []).map(field => `<label class="reception-correction-choice">
              <input type="checkbox" data-correction-field value="${e(field.name)}"${selectedFields.has(field.name) ? ' checked' : ''}>
              ${e(field.label)}${field.attachment ? ' (request a replacement file)' : ''}
            </label>`).join('')}
            <label>Instructions for the recipient (optional)
              <textarea data-correction-message maxlength="${FORM_CORRECTION_MESSAGE_MAX}" rows="3">${e(note)}</textarea>
            </label>
          </fieldset>
        </form>
      `;
      const render = (focusTarget?: string) => {
        const view = mode === 'detail' ? detail : undefined;
        const previous = dialog.querySelector<HTMLElement>('.reception-correction-body');
        const scrollTop = view && previous?.dataset.correctionRequest === view.request.correction_id ? previous.scrollTop : 0;
        const viewport = scrollTop && previous ? previous.getBoundingClientRect() : undefined;
        const visibleFields = viewport && previous
          ? Array.from(previous.querySelectorAll<HTMLElement>('[data-correction-answer]'), row => ({
            name: row.dataset.correctionAnswer, bounds: row.getBoundingClientRect(),
          })).filter(row => row.bounds.bottom > viewport.top && row.bounds.top < viewport.bottom) : [];
        const anchor = viewport && (visibleFields.find(row => row.bounds.top >= viewport.top) ?? visibleFields[0]);
        const offset = anchor && viewport ? anchor.bounds.top - viewport.top : 0;
        const heading = mode === 'compose' ? 'Request a correction' : mode === 'detail' ? 'Correction request' : 'Form corrections';
        const content = mode === 'compose' ? renderCompose() : view ? renderDetail(view) : renderList();
        const apply = view?.request.state === 'received'
          ? action('apply', 'Apply correction', busy || needsRefresh || !view.review_revision) : '';
        dialog.toggleAttribute('data-correction-review', view?.request.received_at !== undefined);
        dialog.innerHTML = `
          <style>${STYLES}</style>
          <header><h2 id="reception-correction-heading" tabindex="-1">${heading}</h2></header>
          <div class="reception-correction-body"${view ? ` data-correction-request="${e(view.request.correction_id)}"` : ''}>
            ${content}
          </div>
          <footer>
            ${error ? `<p role="alert" tabindex="-1">${e(error)}</p>` : ''}
            <p data-correction-status role="status">${e(busy ? 'Working…' : status)}</p>
            <div class="reception-correction-actions">
              ${mode === 'list' ? action('refresh', 'Refresh') : action('back', 'Back to requests')}
              ${mode === 'detail' ? action('refresh', needsRefresh ? 'Refresh comparison' : 'Refresh') : ''}
              ${action('close', 'Close', mutating)}
              ${mode === 'compose' ? `<button type="submit" form="reception-correction-form"${busy || !selectedFields.size ? ' disabled' : ''}>
                ${draft ? 'Retry creating link' : 'Create correction link'}</button>` : apply}
            </div>
          </footer>`;
        if (scrollTop) {
          const body = dialog.querySelector<HTMLElement>('.reception-correction-body')!;
          const field = anchor && Array.from(body.querySelectorAll<HTMLElement>('[data-correction-answer]'))
            .find(row => row.dataset.correctionAnswer === anchor.name);
          body.scrollTop = field ? field.getBoundingClientRect().top - body.getBoundingClientRect().top - offset : scrollTop;
        }
        const linkField = dialog.querySelector<HTMLInputElement>('[data-correction-link]');
        if (linkField && view?.share_url) paintSecretLink(linkField, view.share_url, shownLink === view.share_url);
        if (focusTarget) focus(focusTarget);
      };
      const run = async (work: () => Promise<void>, write = false) => {
        if (busy || !alive()) return;
        busy = true;
        mutating = write;
        copyVersion++;
        error = '';
        status = '';
        render();
        try { await work(); }
        catch (err) { if (alive()) error = classifyRpcError(err).copy; }
        finally {
          busy = false;
          mutating = false;
          if (alive()) render(error ? '[role="alert"]' : 'h2');
        }
      };
      const readList = (append = false) => {
        const offset = append ? list?.next_offset : undefined;
        if (append && offset === undefined) return;
        void run(async () => {
          const read = await conn('reception.form_correction.list', { ...address, offset });
          if (!alive()) return;
          if (!append || !list) list = read;
          else {
            const known = new Set(list.requests.map(row => row.correction_id));
            list = { ...list, requests: [...list.requests, ...read.requests.filter(row => !known.has(row.correction_id))], next_offset: read.next_offset };
          }
          mode = 'list';
        });
      };
      const readDetail = (id: string) => {
        void run(async () => {
          const result = await conn('reception.form_correction.get', { ...address, correction_id: id });
          if (!alive()) return;
          detail = result;
          mode = 'detail';
          needsRefresh = false;
        });
      };
      const create = () => {
        if (mode !== 'compose' || !selectedFields.size || busy) return;
        const submitted = draft ?? { ...address, correction_id: crypto.randomUUID(), field_names: [...selectedFields], message: note };
        draft = submitted;
        void run(async () => {
          try {
            const result = await conn('reception.form_correction.create', submitted, { replay: false });
            if (!alive()) return;
            detail = result;
            draft = undefined;
            mode = 'detail';
            needsRefresh = false;
          } catch (err) {
            const failure = classifyRpcError(err);
            if (failure.code && !failure.connectionCaused) draft = undefined;
            throw err;
          }
        }, true);
      };
      const apply = () => {
        const view = detail;
        if (needsRefresh || !view?.review_revision || view.request.state !== 'received') return;
        void run(async () => {
          let result;
          try {
            result = await conn('reception.form_correction.apply', {
              ...address, correction_id: view.request.correction_id, review_revision: view.review_revision!,
            }, { replay: false });
          } catch (err) {
            if (classifyRpcError(err).code === 'resource_changed') needsRefresh = true;
            throw err;
          }
          if (!alive()) return;
          detail = { ...view, request: result.request, review_revision: undefined };
          const attachment = view.fields.find(field => field.files)?.files?.proposed;
          opts.onApplied(result.response, attachment ?? undefined);
          status = 'Correction applied to the working response.';
        }, true);
      };
      const cancelRequest = () => {
        const view = detail;
        if (!view || view.request.state !== 'awaiting') return;
        void run(async () => {
          const args = { ...address, correction_id: view.request.correction_id };
          await conn('reception.form_correction.cancel', args, { replay: false });
          const result = await conn('reception.form_correction.get', args);
          if (alive()) detail = result;
        }, true);
      };
      const copy = async () => {
        const value = detail?.share_url;
        if (!value || busy) return;
        const version = ++copyVersion;
        const copied = await copyText(doc, value);
        if (!alive() || version !== copyVersion || detail?.share_url !== value) return;
        const feedback = dialog.querySelector<HTMLElement>('[data-correction-status]');
        if (feedback) feedback.textContent = copied ? 'Correction link copied.' : 'Select the link to copy it.';
        if (!copied) {
          const input = dialog.querySelector<HTMLInputElement>('[data-correction-link]');
          input?.focus();
          input?.select();
        }
      };
      dialog.addEventListener('click', event => {
        const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-correction-action]');
        if (!target || target.disabled) return;
        switch (target.dataset.correctionAction) {
          case 'close': owner.close(true); break;
          case 'show-link':
            if (!detail?.share_url) break;
            shownLink = shownLink === detail.share_url ? undefined : detail.share_url;
            render('[data-correction-action="show-link"]');
            break;
          case 'compose':
            mode = 'compose'; selectedFields = new Set(); note = ''; error = ''; status = ''; draft = undefined;
            render('h2');
            break;
          case 'back': readList(); break;
          case 'more': readList(true); break;
          case 'refresh': if (mode === 'detail' && detail) readDetail(detail.request.correction_id); else readList(); break;
          case 'open': if (target.dataset.correctionId) readDetail(target.dataset.correctionId); break;
          case 'copy': void copy(); break;
          case 'preview': {
            const files = detail?.fields.find(field => field.files)?.files;
            const file = files && [files.original, files.current, files.proposed].find(entry => entry?.file_id === target.dataset.correctionFile);
            if (file) {
              target.focus({ preventScroll: true });
              void openFilePreview(doc, { record_id: file.file_id, filename: file.filename, selection_revision: file.selection_revision }, preview, lifetime.signal);
            }
            break;
          }
          case 'apply': apply(); break;
          case 'cancel-request': cancelRequest(); break;
        }
      });
      dialog.addEventListener('input', event => {
        const input = event.target as HTMLInputElement | HTMLTextAreaElement | null;
        if (!input || busy || draft || mode !== 'compose') return;
        if (input.hasAttribute('data-correction-message')) note = input.value;
        if (input.hasAttribute('data-correction-field')) {
          const checkbox = input as HTMLInputElement;
          if (checkbox.checked) selectedFields.add(checkbox.value);
          else selectedFields.delete(checkbox.value);
          dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = !selectedFields.size;
        }
      });
      dialog.addEventListener('submit', event => { event.preventDefault(); create(); });
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (!mutating) owner.close(true); });
      active = owner;
      render();
      doc.body.appendChild(dialog);
      dialog.showModal();
      readList();
      focus('h2');
    },
  };
};

const STYLES = `
.reception-correction-dialog { width:min(42rem,calc(100% - 24px)); max-height:calc(100dvh - 24px); padding:0; overflow:hidden;
  color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:12px; }
.reception-correction-dialog[open] { display:flex; flex-direction:column; }
.reception-correction-dialog::backdrop { background:#0006; }
.reception-correction-dialog header,.reception-correction-dialog footer { flex:none; padding:12px 16px; }
.reception-correction-dialog header { border-bottom:1px solid var(--border); }
.reception-correction-dialog footer { border-top:1px solid var(--border); }
.reception-correction-dialog h2,.reception-correction-dialog h3,.reception-correction-dialog p { margin:0 0 4px; overflow-wrap:anywhere; }
.reception-correction-body { padding:12px 16px; min-height:0; overflow:auto; overscroll-behavior:contain; }
.reception-correction-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
.reception-correction-dialog button,.reception-correction-dialog textarea,.reception-correction-dialog input[type=text] { min-height:44px; padding:6px 10px;
  box-sizing:border-box; border:1px solid var(--border); border-radius:6px; color:inherit; background:var(--surface); font:inherit; }
.reception-correction-dialog button:disabled { opacity:.56; }
.reception-correction-dialog label { display:block; margin:4px 0; }
.reception-correction-dialog textarea,.reception-correction-dialog input[type=text] { display:block; width:100%; }
.reception-correction-dialog fieldset { border:1px solid var(--border); border-radius:6px; }
.reception-correction-dialog .reception-correction-choice { display:flex; gap:8px; align-items:center; min-height:36px; }
.reception-correction-value { white-space:pre-wrap; }
.reception-correction-comparisons,.reception-correction-requests { list-style:none; padding:0; margin:8px 0; }
.reception-correction-requests li,.reception-correction-comparisons li { padding:8px 0; border-bottom:1px solid var(--border); }
.reception-correction-comparisons dl { margin:0; }
.reception-correction-comparisons dt { color:var(--muted); font-size:.875rem; }
.reception-correction-comparisons dd { margin:0 0 6px; white-space:pre-wrap; overflow-wrap:anywhere; }
.reception-correction-comparisons dd button { max-width:100%; overflow-wrap:anywhere; text-align:start; }
.reception-correction-comparisons dd small { display:block; margin-block-start:4px; color:var(--fg-muted); }
.reception-correction-dialog button[data-correction-action="apply"] {
  color:var(--on-accent); background:var(--accent); border-color:var(--accent);
}
.reception-correction-dialog [data-correction-status]:empty { display:none; }
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
  .reception-correction-dialog[data-correction-review] { width:min(64rem,calc(100vw - 48px)); }
  [data-correction-review] .reception-correction-comparisons li {
    display:grid; grid-template-columns:minmax(8rem,10rem) minmax(0,1fr); gap:12px; padding:10px 0;
  }
  [data-correction-review] .reception-correction-comparisons h3 { margin-top:8px; font-size:1rem; }
  [data-correction-review] .reception-correction-comparisons dl { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
  [data-correction-review] .reception-correction-comparisons[data-correction-show-working] dl {
    grid-template-columns:repeat(3,minmax(0,1fr));
  }
  [data-correction-review] .reception-correction-comparisons dl>div { min-width:0; padding:8px 10px; }
  [data-correction-review] .reception-correction-comparisons dt { margin-bottom:4px; }
  [data-correction-review] .reception-correction-comparisons dd { margin:0; }
  [data-correction-review] .reception-correction-comparisons [data-correction-version="proposed"] {
    grid-column:-2; border-radius:8px; background:var(--surface-sunk);
  }
  [data-correction-review] [data-correction-show-working] dl:not([data-correction-has-working]) [data-correction-version="original"] {
    grid-column:span 2;
  }
}
`;
