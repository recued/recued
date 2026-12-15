import {
  DOCUMENT_EXPIRY_LOOKAHEAD_DAYS, type DocumentExpiryCursor, type ExpiringDocument,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { documentValidityText, type DocumentUploadCallers, type DocumentUploadVisit } from './document-upload-request.js';

export const createDocumentExpiryDialog = (opts: {
  document: Document;
  list?: DocumentUploadCallers['expiring'];
  current(): boolean;
  openDocument(visit: DocumentUploadVisit): void;
  restoreFocus(): void;
}) => {
  let active: { close(): void } | undefined;
  const close = () => {
    const visit = active;
    active = undefined;
    visit?.close();
  };
  return {
    open() {
      const list = opts.list;
      if (active || !list || !opts.current()) return;
      const ui = createFilePickerDialog<void>(opts.document, 'Expiring documents');
      const visit = { close: () => ui.close() };
      active = visit;
      ui.cancel.textContent = 'Close';
      const controls = opts.document.createElement('div');
      controls.style.display = 'contents';
      ui.actions.prepend(controls);
      const current = () => active === visit && ui.alive() && opts.current();
      const documents = new Map<string, ExpiringDocument>();
      let next: DocumentExpiryCursor | undefined;
      let busy = false;
      let error = '';
      const paint = (focus?: string) => {
        if (!current()) return;
        const scroll = ui.body.scrollTop;
        ui.body.innerHTML = `
          <p>Expired or expiring within ${DOCUMENT_EXPIRY_LOOKAHEAD_DAYS} days.</p>
          ${busy ? '<p role="status">Checking expiring documents…</p>' : ''}
          ${error ? `<p role="alert">${e(error)}</p>` : ''}
          ${documents.size ? `<ul class="document-expiry-items">
            ${[...documents.values()].map(item => `<li>
              <strong>${e(item.label)}</strong> · ${e(item.client_name)}
              <p>${e(documentValidityText(item.validity))}</p>
              <button type="button" data-expiry-document="${e(item.target.incarnation)}"${busy ? ' disabled' : ''}>
                ${item.replacement_pending ? 'Review replacement' : 'Request replacement'}
              </button>
            </li>`).join('')}
          </ul>` : !busy && !error && !next ? '<p>No expired or expiring documents.</p>' : ''}`;
        controls.innerHTML = `<button type="button" data-expiry-refresh${busy ? ' disabled' : ''}>Refresh</button>
          ${next ? `<button type="button" data-expiry-more${busy ? ' disabled' : ''}>Load more</button>` : ''}`;
        ui.body.scrollTop = scroll;
        if (focus) (ui.body.querySelector<HTMLElement>(focus) ?? controls.querySelector<HTMLElement>(focus) ?? ui.cancel).focus();
      };
      const load = async (after?: DocumentExpiryCursor, focus?: string) => {
        if (!current() || busy) return;
        busy = true;
        error = '';
        paint();
        try {
          const page = await list(after ? { after } : {});
          if (!current()) return;
          if (!after) documents.clear();
          for (const item of page.documents) documents.set(item.target.incarnation, item);
          next = page.next;
        } catch (cause) { if (current()) error = humanizeRpcError(cause); }
        finally { busy = false; paint(error ? '[data-expiry-refresh]' : focus); }
      };
      ui.body.addEventListener('click', event => {
        const key = (event.target as Element).closest<HTMLElement>('[data-expiry-document]')?.dataset.expiryDocument;
        const item = key && documents.get(key);
        if (!item || !current() || busy) return;
        const focus = `[data-expiry-document="${CSS.escape(item.target.incarnation)}"]`;
        opts.openDocument({
          target: item.target, current,
          returnToList: () => { void load(undefined, focus); },
          ...(!item.replacement_pending ? { requestReplacement: item.approved_review } : {}),
        });
      });
      controls.addEventListener('click', event => {
        const target = (event.target as Element).closest('button');
        if (target?.hasAttribute('data-expiry-refresh')) void load(undefined, '[data-expiry-refresh]');
        if (target?.hasAttribute('data-expiry-more') && next) void load(next, '[data-expiry-more]');
      });
      void ui.result.then(() => {
        if (active !== visit) return;
        active = undefined;
        if (opts.current()) opts.restoreFocus();
      });
      ui.show();
      void load();
    },
    sync() { if (active && !opts.current()) close(); },
    dispose: close,
  };
};
