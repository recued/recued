import type {
  ApprovedDocumentReview, DocumentUploadChange, DocumentUploadChangeResult, DocumentUploadTarget, DocumentUploadView,
  DocumentValidity, ExpiringDocumentsPage, ExpiringDocumentsRequest, FileAttachmentSelection, PendingDocumentUpload, RequestedUpload,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { openExistingFilePicker } from '../chat/existing-file-picker.js';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { SECRET_STATE_ATTR, paintSecretLink, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';
import type { SavedFileListCaller } from './saved-file-browser.js';

export const DOCUMENT_UPLOAD_ACTION = 'records-document-upload';
export const DOCUMENT_EXPIRING_ACTION = 'records-document-expiring';

export interface DocumentUploadCallers {
  get: (target: DocumentUploadTarget) => Promise<DocumentUploadView>;
  change: (change: DocumentUploadChange) => Promise<DocumentUploadChangeResult>;
  expiring?: (input: ExpiringDocumentsRequest) => Promise<ExpiringDocumentsPage>;
}

export interface DocumentUploadVisit {
  target: DocumentUploadTarget;
  current(): boolean;
  returnToList(): void;
  requestReplacement?: ApprovedDocumentReview;
}

interface RequestDialog {
  dialog: HTMLDialogElement;
  target: DocumentUploadTarget;
  abort: AbortController;
  view?: DocumentUploadView;
  selected?: FileAttachmentSelection;
  url?: string;
  /** The one-time link paints its server's address and a mask until Show
   *  (`../shell/secret-on-screen.ts`); a new link starts hidden. */
  urlShown?: boolean;
  validThrough: string;
  visit?: DocumentUploadVisit;
  busy: boolean;
  error?: string;
}

const button = (action: string, label: string, disabled = false) =>
  `<button type="button" data-upload-action="${action}"${disabled ? ' disabled' : ''}>${label}</button>`;

const savedPreview = (file: FileAttachmentSelection, canPreview: boolean, busy: boolean, label = 'Preview file'): string =>
  `<p><strong>${e(file.filename)}</strong></p>${canPreview ? button('preview-saved', label, busy) : ''}`;

const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
export const documentValidityText = (validity: DocumentValidity): string => {
  const day = dayFormat.format(new Date(validity.valid_through + 'T00:00:00Z'));
  return validity.status === 'expired' ? `Expired · Valid through ${day}`
    : validity.status === 'expiring' ? `Expiring · Valid through ${day}` : `Valid through ${day}`;
};

const dateInput = (state: RequestDialog, required = false) =>
  `<label>Valid through <input type="date" data-valid-through value="${e(state.validThrough)}"${required ? ' required' : ''}${state.busy ? ' disabled' : ''}></label>`;
const pendingUpload = (view?: DocumentUploadView) => view?.state === 'received' ? view.replacement : view;

const uploadBody = (view: PendingDocumentUpload, state: RequestDialog, canPreview: boolean): string => {
  switch (view.state) {
    case 'waiting':
      return `<p>${view.enabled ? 'Waiting for an upload.' : 'This upload link is paused.'}
        Expires ${e(formatClientDateTime(view.expires_at))}.</p>
        ${state.url ? `<label>One-time upload link <input data-upload-url type="text" readonly value="${e(secretLinkText(state.url, state.urlShown === true))}" ${SECRET_STATE_ATTR}="${secretState(state.urlShown === true)}"></label>
          <div class="document-upload-actions">${button('copy', 'Copy link', state.busy)}${button('show-link', secretToggleLabel(state.urlShown === true, 'the link'))}</div>`
        : '<p>If you need a fresh link, revoke this one and create another.</p>'}
        <p role="status" data-upload-copy-status></p>`;
    case 'processing':
      return '<p>The file arrived and is being prepared for review.</p>';
    case 'unavailable':
      return '<p>The uploaded file is unavailable. Decline it to request another upload.</p>';
    case 'ready': {
      const { file } = view;
      const verdict = {
        clean: 'Scan complete', unscanned: 'Unscanned', pending: 'Scan in progress', flagged: 'Scan flagged this file',
      }[file.scan_status];
      return `<p><strong>${e(file.filename)}</strong><br>
        ${e(file.size_bytes.toLocaleString())} bytes · ${e(formatClientDateTime(file.uploaded_at))} · ${verdict}</p>
        ${canPreview && file.scan_status !== 'flagged' && file.scan_status !== 'pending'
          ? button('preview', state.view?.state === 'received' ? 'Preview replacement' : 'Preview file', state.busy) : ''}`;
    }
  }
};

const body = (state: RequestDialog, canPreview: boolean): string => {
  const view = state.view;
  if (!view) return '';
  if (state.selected) return savedPreview(state.selected, canPreview, state.busy) + (view.supports_validity ? dateInput(state) : '');
  switch (view.state) {
    case 'missing':
      return '<p>Create a link you can share with this client. It accepts one file and expires in seven days.</p>';
    case 'shared':
      return '<p>Waiting for a file from the shared checklist. Manage the link on the document request.</p>';
    case 'proposed':
      return '<p>This checklist item already has a suggested file. Review it before requesting another upload.</p>';
    case 'received': {
      const replacement = view.replacement;
      const approved = view.received_file
        ? savedPreview(view.received_file, canPreview, state.busy, replacement ? 'Preview approved file' : 'Preview file')
        : '<p>The approved file version is unavailable for preview.</p>';
      const validity = view.validity ? `<p>${e(documentValidityText(view.validity))}</p>` : '';
      if (replacement) {
        return `<section aria-label="Approved document"><h3>Approved document</h3>${approved}${validity}</section>
          <section aria-label="Replacement upload"><h3>Replacement upload</h3>${uploadBody(replacement, state, canPreview)}
            ${replacement.state === 'ready' ? dateInput(state, true) : ''}</section>`;
      }
      return approved + validity + (view.approved_review
        ? `<div class="document-validity-editor">${dateInput(state)}${button('save-validity', 'Save date', state.busy)}</div>` : '');
    }
    case 'closed':
      return '<p>This request is closed.</p>';
    default:
      return uploadBody(view, state, canPreview) + (view.state === 'ready' && view.supports_validity ? dateInput(state) : '');
  }
};

export const createDocumentUploadDialog = (opts: {
  document: Document;
  callers?: DocumentUploadCallers;
  files?: FilePreviewCallers;
  savedFiles?: SavedFileListCaller;
  current: () => DocumentUploadTarget | null;
  restoreFocus: () => void;
  received: (target: DocumentUploadTarget) => void;
}) => {
  let active: RequestDialog | undefined;
  const isCurrent = (state: RequestDialog) => {
    if (state.visit) return active === state && state.visit.current();
    const row = opts.current();
    return active === state && row?.id === state.target.id && row.incarnation === state.target.incarnation;
  };
  const close = (restore = false) => {
    const prior = active;
    active = undefined;
    prior?.abort.abort();
    prior?.dialog.remove();
    if (prior && restore) (prior.visit?.returnToList ?? opts.restoreFocus)();
  };

  const paint = (state: RequestDialog, focus?: string) => {
    if (!isCurrent(state)) return;
    const { busy, view, dialog, selected } = state;
    const canChoose = view?.saved_file_review && opts.savedFiles && opts.files;
    const pending = pendingUpload(view);
    const scroll = dialog.querySelector('.document-upload-body')?.scrollTop ?? 0;
    dialog.innerHTML = `<header><h2 id="document-upload-title" tabindex="-1">Checklist upload</h2></header>
      <div class="document-upload-body">
        ${view ? `<p><strong>${e(view.label)}</strong><br>${e(view.client_name)}</p>` : ''}
        ${state.error ? `<p role="alert">${e(state.error)}</p>` : ''}
        ${busy ? '<p role="status">Checking checklist upload…</p>' : ''}
        ${body(state, opts.files !== undefined)}
      </div>
      <footer>
        ${button('close', 'Close', busy)}
        ${state.error || (pending && ['waiting', 'processing', 'ready', 'unavailable'].includes(pending.state))
          ? button('refresh', 'Refresh', busy) : ''}
        ${!selected && view?.state === 'missing' ? button('create', 'Create upload link', busy) : ''}
        ${!selected && pending?.state === 'waiting' ? button('revoke', 'Revoke link', busy) : ''}
        ${view?.state === 'received' && view.validity && !view.replacement ? button('request_replacement', 'Request replacement', busy) : ''}
        ${canChoose ? button('choose-saved', selected ? 'Change file' : 'Use saved file', busy) : ''}
        ${canChoose && selected ? button('confirm-saved', 'Mark received', busy) : ''}
        ${pending?.state === 'ready' || pending?.state === 'unavailable' ? button('decline', 'Decline upload', busy) : ''}
        ${pending?.state === 'ready' ? button('confirm', view?.state === 'received' ? 'Accept replacement' : 'Mark received', busy
          || pending.file.scan_status === 'pending' || pending.file.scan_status === 'flagged') : ''}
      </footer>`;
    const linkField = dialog.querySelector<HTMLInputElement>('[data-upload-url]');
    if (linkField && state.url) paintSecretLink(linkField, state.url, state.urlShown === true);
    const scrollBody = dialog.querySelector('.document-upload-body');
    if (scrollBody) scrollBody.scrollTop = scroll;
    if (focus) (dialog.querySelector<HTMLElement>(focus) ?? dialog.querySelector<HTMLElement>('h2'))?.focus();
  };

  const run = async (state: RequestDialog, operation: () => Promise<void>, focus: string) => {
    if (!isCurrent(state) || state.busy) return;
    state.busy = true;
    state.error = undefined;
    paint(state, 'h2');
    try { await operation(); }
    catch (error) { state.error = humanizeRpcError(error); }
    finally {
      state.busy = false;
      paint(state, focus);
    }
  };

  const preview = (file: RequestedUpload, state: RequestDialog) => {
    const files = opts.files;
    if (!files) return;
    void openFilePreview(opts.document, { record_id: file.record_id, filename: file.filename }, {
      ...files,
      preview: async args => {
        const result = await files.preview(args);
        if (result.content_hash !== file.content_hash) throw new Error('This uploaded file changed. Refresh the checklist upload.');
        return result;
      },
      read: args => files.read({ ...args, expected_hash: file.content_hash }),
    }, state.abort.signal);
  };

  return {
    open(visit?: DocumentUploadVisit) {
      const callers = opts.callers;
      const target = visit?.target ?? opts.current();
      if (!callers || !target) return;
      close();
      const dialog = opts.document.createElement('dialog');
      dialog.className = 'document-upload-dialog';
      dialog.setAttribute('aria-labelledby', 'document-upload-title');
      const state: RequestDialog = { dialog, target, busy: false, validThrough: '', abort: new AbortController(), visit };
      active = state;
      const acceptView = (view: DocumentUploadView) => {
        const before = pendingUpload(state.view);
        const after = pendingUpload(view);
        state.selected = undefined;
        state.view = view;
        if (view.state === 'received' && !view.replacement) state.validThrough = view.validity?.valid_through ?? '';
        else if (before?.state !== 'ready' || after?.state !== 'ready' || before.file.record_id !== after.file.record_id) state.validThrough = '';
        if (after?.state !== 'waiting' || before?.state !== 'waiting' || after.endpoint_id !== before.endpoint_id) state.url = undefined;
      };
      const refresh = (start?: ApprovedDocumentReview) => run(state, async () => {
        const view = await callers.get(target);
        if (!isCurrent(state)) return;
        acceptView(view);
        if (start) {
          const result = await callers.change({ action: 'request_replacement', target, ...start });
          if (!isCurrent(state)) return;
          acceptView(result.view);
          state.url = result.share_url_once;
          state.urlShown = false;
        }
      }, start ? '[data-upload-action="copy"]' : '[data-upload-action="refresh"]');
      const change = (input: DocumentUploadChange, focus: string) => run(state, async () => {
        const result = await callers.change(input);
        if (!isCurrent(state)) return;
        acceptView(result.view);
        state.url = result.share_url_once;
        state.urlShown = false;
        if ((input.action === 'confirm' || input.action === 'confirm_saved_file') && result.view.state === 'received') {
          close(true);
          if (!visit) opts.received(target);
        }
      }, focus);
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (!state.busy) close(true); });
      dialog.addEventListener('input', event => {
        const input = event.target as HTMLInputElement;
        if (input.hasAttribute('data-valid-through')) state.validThrough = input.value;
      });
      dialog.addEventListener('click', async event => {
        if (!isCurrent(state)) return;
        const clicked = (event.target as Element).closest<HTMLButtonElement>('[data-upload-action]');
        const action = clicked?.dataset.uploadAction;
        if (action === 'close') { close(true); return; }
        // Showing or hiding the link changes nothing saved, so it works while the dialog is busy.
        if (action === 'show-link' && state.url) {
          state.urlShown = !state.urlShown;
          paint(state, '[data-upload-action="show-link"]');
          return;
        }
        if (state.busy || clicked?.disabled) return;
        const view = state.view;
        const pending = pendingUpload(view);
        if (action === 'confirm' || action === 'confirm-saved' || action === 'save-validity') {
          const input = dialog.querySelector<HTMLInputElement>('[data-valid-through]');
          if (input && !input.reportValidity()) return;
          if (input) state.validThrough = input.value;
        }
        if (action === 'refresh') void refresh();
        if (action === 'choose-saved' && view?.saved_file_review && opts.savedFiles && opts.files) {
          const files = await openExistingFilePicker(opts.document, opts.savedFiles, [], state.abort.signal, undefined, opts.files,
            { single: true, title: 'Choose a saved file' });
          const file = files?.[0];
          if (file && isCurrent(state) && state.view === view) {
            state.selected = file;
            state.error = undefined;
            paint(state, '[data-upload-action="preview-saved"]');
          }
        }
        if (action === 'preview-saved' && opts.files) {
          const file = state.selected ?? (view?.state === 'received' ? view.received_file : undefined);
          if (file) void openFilePreview(opts.document, {
            record_id: file.file_id, filename: file.filename, selection_revision: file.selection_revision,
          }, opts.files, state.abort.signal);
        }
        if (action === 'confirm-saved' && view?.saved_file_review && state.selected) {
          void change({ target, action: 'confirm_saved_file', ...view.saved_file_review,
            file_id: state.selected.file_id, selection_revision: state.selected.selection_revision,
            ...(state.validThrough ? { valid_through: state.validThrough } : {}) }, '[data-upload-action="confirm-saved"]');
        }
        if (action === 'create' && view?.state === 'missing') {
          void change({ target, action }, '[data-upload-action="copy"]');
        }
        if (action === 'save-validity' && view?.state === 'received' && view.approved_review) {
          void change({ target, action: 'set_valid_through', ...view.approved_review, valid_through: state.validThrough || null },
            '[data-upload-action="request_replacement"]');
        }
        if (action === 'request_replacement' && view?.state === 'received' && view.approved_review && view.validity) {
          void change({ target, action, ...view.approved_review }, '[data-upload-action="copy"]');
        }
        if (action === 'revoke' && pending?.state === 'waiting') {
          void change({ target, action, endpoint_id: pending.endpoint_id }, '[data-upload-action="create"]');
        }
        if (action === 'decline' && (pending?.state === 'ready' || pending?.state === 'unavailable')) {
          void change({ target, action, endpoint_id: pending.endpoint_id }, '[data-upload-action="create"]');
        }
        if (action === 'preview' && pending?.state === 'ready') preview(pending.file, state);
        if (action === 'confirm' && pending?.state === 'ready') {
          void change({ target, action, endpoint_id: pending.endpoint_id, file_id: pending.file.record_id,
            content_hash: pending.file.content_hash, expected_version: pending.expected_version,
            expected_revision: pending.expected_revision, ...(state.validThrough ? { valid_through: state.validThrough } : {}) },
          '[data-upload-action="confirm"]');
        }
        if (action === 'copy' && state.url) {
          const status = dialog.querySelector('[data-upload-copy-status]');
          try {
            await opts.document.defaultView!.navigator.clipboard.writeText(state.url);
            if (status) status.textContent = 'Upload link copied.';
          } catch {
            const input = dialog.querySelector<HTMLInputElement>('[data-upload-url]');
            input?.focus();
            input?.select();
            if (status) status.textContent = 'Copy the selected link.';
          }
        }
      });
      opts.document.body.append(dialog);
      paint(state);
      dialog.showModal();
      void refresh(visit?.requestReplacement);
    },
    sync() { if (active && !isCurrent(active)) close(); },
    dispose() { close(); },
  };
};

export const DOCUMENT_UPLOAD_STYLES = `
.document-upload-dialog { width:min(36rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px);
  overflow:hidden; box-sizing:border-box; border:1px solid var(--border); border-radius:10px;
  padding:0; background:var(--surface); color:var(--fg); }
.document-upload-dialog[open] { display:flex; flex-direction:column; }
.document-upload-dialog::backdrop { background:#0006; }
.document-upload-dialog header, .document-upload-dialog footer { padding:12px 16px; flex-shrink:0; }
.document-upload-dialog h2 { margin:0; }
.document-upload-dialog footer, .document-upload-actions { display:flex; flex-wrap:wrap; gap:8px; }
.document-upload-dialog footer { justify-content:flex-end; border-top:1px solid var(--border); }
.document-upload-body { min-height:0; overflow:auto; overscroll-behavior:contain;
  padding:0 16px 16px; border-top:1px solid var(--border); overflow-wrap:anywhere; }
.document-upload-dialog input, .document-upload-dialog button { box-sizing:border-box; min-height:44px;
  max-width:100%; font:inherit; padding:6px 10px; background:var(--surface); color:var(--fg);
  border:1px solid var(--border); border-radius:6px; }
.document-upload-body label { display:grid; gap:4px; margin-bottom:8px; }
.document-validity-editor { display:flex; gap:8px; flex-wrap:wrap; align-items:end; }
.document-validity-editor label { margin:0; }
`;
