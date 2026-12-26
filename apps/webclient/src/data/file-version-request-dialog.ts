import { DROP_LINK_DISPLAY_NAME_MAX, type FileVersionRequestChange, type FileVersionRequestResult, type FileVersionRequestView } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';
import { copyText } from '../shell/copy-text.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { SECRET_STATE_ATTR, paintSecretLink, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';

export const FILE_VERSION_REQUEST_ACTION = 'file-update-request-version';

export interface FileVersionRequestCallers {
  get: (args: { record_id: string }) => Promise<FileVersionRequestView>;
  change: (args: FileVersionRequestChange) => Promise<FileVersionRequestResult>;
}

type DialogAction = 'create' | 'revoke' | 'accept' | 'decline' | 'close' | 'refresh' | 'copy' | 'show-link' | 'preview-current' | 'preview-upload';
interface DialogState {
  dialog: HTMLDialogElement;
  abort: AbortController;
  view?: FileVersionRequestView;
  url?: string;
  /** The one-time link paints its server's address and a mask until Show
   *  (`../shell/secret-on-screen.ts`); a new link starts hidden. */
  urlShown?: boolean;
  /** Who asks, as typed here; until then the name the server knows. */
  sender?: string;
  busy: boolean;
  error?: string;
}

const date = (at: number) => formatClientDateTime(at);
const scanBlocksReview = (scan: string): boolean => scan === 'pending' || scan === 'flagged';

export const createFileVersionRequestDialog = (doc: Document, callers?: FileVersionRequestCallers, files?: FilePreviewCallers) => {
  let active: DialogState | undefined;
  const close = () => {
    const state = active;
    active = undefined;
    state?.abort.abort();
    state?.dialog.remove();
  };
  return {
    open(recordId: string, options: { current(): boolean; restoreFocus(): void; accepted(revision: string): void;
      /** A version that waited for a look was declined here. */
      declined(): void }) {
      if (!callers) return;
      close();
      const dialog = doc.createElement('dialog');
      dialog.className = 'document-upload-dialog';
      dialog.setAttribute('aria-labelledby', 'file-version-request-title');
      const state: DialogState = { dialog, abort: new AbortController(), busy: false };
      active = state;
      const live = () => active === state && options.current();
      const dismiss = () => {
        if (!live()) return;
        close();
        options.restoreFocus();
      };
      const button = (action: DialogAction, label: string, disabled = state.busy) =>
        `<button type="button" data-version-request-action="${action}"${disabled ? ' disabled' : ''}>${label}</button>`;
      const paint = (focus?: DialogAction) => {
        if (!live()) return;
        const { current, request } = state.view ?? {};
        const scroll = dialog.querySelector('.document-upload-body')?.scrollTop ?? 0;
        const canCreate = !!current && (!request || request.state === 'accepted' || request.state === 'declined');
        let details = '';
        switch (request?.state) {
          case 'waiting':
            details = `<p>${request.enabled ? 'Waiting for an upload.' : 'This upload link is paused.'}
              Expires ${e(date(request.expires_at))}.</p>
              ${state.url ? `<label>One-time upload link <input data-version-request-url readonly value="${e(secretLinkText(state.url, state.urlShown === true))}" ${SECRET_STATE_ATTR}="${secretState(state.urlShown === true)}"></label>
                ${button('copy', 'Copy link')} ${button('show-link', secretToggleLabel(state.urlShown === true, 'the link'), false)} <span role="status" data-version-request-copy-status></span>`
                : '<p>Revoke this link to create a fresh one.</p>'}`;
            break;
          case 'processing': details = '<p>The upload arrived and is being prepared for review.</p>'; break;
          case 'unavailable': details = '<p>The uploaded file is unavailable. Decline it to request another upload.</p>'; break;
          case 'accepted': details = '<p>The upload was added to this file’s version history.</p>'; break;
          case 'declined': details = '<p>The upload was declined.</p>'; break;
          case 'ready':
            details = `${request.base_changed ? `<p role="status">The library file changed since you requested the upload.
              The request was for ${e(request.base.filename)}, saved ${e(date(request.base.saved_at))}. Review the current version before accepting.</p>` : ''}
              <p><strong>${e(request.upload.filename)}</strong> · ${e(request.upload.size.toLocaleString())} bytes</p>
              ${request.upload.scan_status === 'flagged' ? '<p role="alert">The scan flagged this upload.</p>'
                : request.upload.scan_status === 'pending' ? '<p>Scan in progress.</p>'
                  : files ? button('preview-upload', 'Preview upload') : ''}`;
            break;
          default:
            if (current) details = '<p>Create a one-time upload link for this file. It expires in seven days.</p>';
        }
        // The page behind the link asks somebody for a file, so it always says who wants it.
        if (canCreate) details += `<label>Your name or business, as the person you ask reads it
          <input type="text" data-version-request-sender required pattern=".*\\S.*" maxlength="${DROP_LINK_DISPLAY_NAME_MAX}"
            value="${e(state.sender ?? state.view?.sender_name ?? '')}"${state.busy ? ' disabled' : ''}></label>`;
        dialog.innerHTML = `<header><h2 id="file-version-request-title" tabindex="-1">${request?.state === 'ready'
          ? 'A new version has arrived' : 'Request a new version'}</h2></header>
          <div class="document-upload-body">
            ${current ? `<p><strong>${e(current.filename)}</strong> · Current version saved ${e(date(current.saved_at))}</p>
              ${request?.state === 'ready' && files ? button('preview-current', 'Preview current version') : ''}`
              : state.view ? '<p>The target file is unavailable for version updates.</p>' : ''}
            ${state.error ? `<p role="alert">${e(state.error)}</p>` : ''}
            ${state.busy ? '<p role="status">Checking version request…</p>' : ''}${details}
          </div>
          <footer>
            ${button('close', 'Close', false)}${state.view || state.error ? button('refresh', 'Refresh') : ''}
            ${canCreate ? button('create', 'Create upload link') : ''}
            ${request?.state === 'waiting' ? button('revoke', 'Revoke link') : ''}
            ${request?.state === 'ready' || request?.state === 'unavailable' ? button('decline', 'Decline upload') : ''}
            ${request?.state === 'ready' && current ? button('accept', 'Add as new version', state.busy || scanBlocksReview(request.upload.scan_status)) : ''}
          </footer>`;
        const linkField = dialog.querySelector<HTMLInputElement>('[data-version-request-url]');
        if (linkField && state.url) paintSecretLink(linkField, state.url, state.urlShown === true);
        const body = dialog.querySelector('.document-upload-body');
        if (body) body.scrollTop = scroll;
        if (focus || state.busy) (dialog.querySelector<HTMLElement>(`[data-version-request-action="${focus}"]:not(:disabled)`)
          ?? dialog.querySelector('h2'))?.focus();
      };
      const run = async (operation: () => Promise<FileVersionRequestResult>, focus: DialogAction, accepting = false, declining = false) => {
        if (state.busy || !live()) return;
        state.busy = true;
        state.error = undefined;
        paint();
        try {
          const { view, share_url_once } = await operation();
          if (!live()) return;
          if (view.request?.endpoint_id !== state.view?.request?.endpoint_id || view.request?.state !== 'waiting') state.url = undefined;
          state.view = view;
          if (share_url_once) { state.url = share_url_once; state.urlShown = false; }
          if (declining) options.declined();
          if (accepting && view.request?.state === 'accepted' && view.current) {
            dismiss();
            options.accepted(view.current.version_key);
          }
        } catch (error) { state.error = humanizeRpcError(error); }
        finally { state.busy = false; paint(focus); }
      };
      const refresh = () => run(async () => ({ view: await callers.get({ record_id: recordId }) }), 'refresh');
      const change = (args: FileVersionRequestChange, focus: DialogAction) =>
        run(() => callers.change(args), focus, args.action === 'accept', args.action === 'decline');
      dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
      dialog.addEventListener('input', event => {
        const name = event.target as HTMLInputElement;
        if (name.matches('[data-version-request-sender]')) state.sender = name.value;
      });
      dialog.addEventListener('click', async event => {
        const action = (event.target as Element).closest<HTMLButtonElement>('[data-version-request-action]')?.dataset.versionRequestAction;
        if (!live()) return;
        if (action === 'close') { dismiss(); return; }
        // Showing or hiding the link changes nothing saved, so it works while the dialog is busy.
        if (action === 'show-link' && state.url) { state.urlShown = !state.urlShown; paint('show-link'); return; }
        if (state.busy) return;
        const { current, request } = state.view ?? {};
        if (action === 'refresh') void refresh();
        else if (action === 'create' && current) {
          const name = dialog.querySelector<HTMLInputElement>('[data-version-request-sender]');
          if (!name?.reportValidity()) return;
          state.sender = name.value;
          void change({ record_id: recordId, action, revision: current.revision, sender_name: name.value }, 'copy');
        }
        else if (action === 'copy' && state.url) {
          const copied = await copyText(doc, state.url);
          const status = dialog.querySelector('[data-version-request-copy-status]');
          if (status) status.textContent = copied ? 'Upload link copied.' : 'Copy the selected link.';
          if (!copied) {
            const input = dialog.querySelector<HTMLInputElement>('[data-version-request-url]');
            input?.focus(); input?.select();
          }
        } else if (action === 'revoke' || action === 'decline') {
          if (request) void change({ record_id: recordId, action, endpoint_id: request.endpoint_id }, 'create');
        } else if (action === 'preview-current' && current && files) {
          void openFilePreview(doc, { record_id: recordId, filename: current.filename, selection_revision: current.selection_revision },
            { preview: files.preview, read: files.read }, state.abort.signal);
        } else if (request?.state === 'ready' && !scanBlocksReview(request.upload.scan_status)) {
          const { file_id, selection_revision, filename } = request.upload;
          if (action === 'preview-upload' && files) {
            void openFilePreview(doc, { record_id: file_id, selection_revision, filename },
              { preview: files.preview, read: files.read }, state.abort.signal);
          } else if (action === 'accept' && current) {
            void change({ record_id: recordId, action, endpoint_id: request.endpoint_id, revision: current.revision,
              file_id, selection_revision }, 'accept');
          }
        }
      });
      doc.body.append(dialog);
      paint();
      dialog.showModal();
      void refresh();
    },
    dispose: close,
  };
};
