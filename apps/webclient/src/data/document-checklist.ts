import {
  DOCUMENT_CHECKLIST_ITEM_MAX, DROP_LINK_DISPLAY_NAME_MAX, type DocumentChecklistChange, type DocumentChecklistChangeResult,
  type DocumentChecklistRead, type DocumentChecklistSelection, type DocumentUploadTarget, type SharedDocumentChecklist,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { SECRET_STATE_ATTR, paintSecretLink, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';

export const DOCUMENT_CHECKLIST_ACTION = 'records-share-checklist';
export interface DocumentChecklistCallers {
  get: (input: DocumentChecklistRead) => Promise<SharedDocumentChecklist>;
  change: (input: DocumentChecklistChange) => Promise<DocumentChecklistChangeResult>;
}

/** What else to know of a link before closing it: a reminder brought it to the client, or an older one works beside it. */
export const checklistLinkNotes = ({ from_reminder, older_links = 0 }: Pick<NonNullable<SharedDocumentChecklist['active']>, 'from_reminder' | 'older_links'>): string[] => [
  ...(from_reminder ? ['Your client got this link in a reminder email.'] : []),
  ...(older_links === 1 ? ['An older link still works too. “Revoke link” ends both.']
    : older_links > 1 ? [`${older_links} older links still work too. “Revoke link” ends them all.`] : []),
];

const labels = { needed: 'Needed', under_review: 'Under review', received: 'Received', unavailable: 'Unavailable' } as const;
const button = (action: string, label: string, disabled = false) =>
  `<button type="button" data-checklist-action="${action}"${disabled ? ' disabled' : ''}>${label}</button>`;

export const createDocumentChecklistDialog = (opts: {
  document: Document;
  callers?: DocumentChecklistCallers;
  current: () => DocumentUploadTarget | null;
  restoreFocus: () => void;
}) => {
  let live: { target: DocumentUploadTarget; close: () => void } | undefined;
  const isCurrent = (target: DocumentUploadTarget) => {
    const current = opts.current();
    return current?.id === target.id && current.incarnation === target.incarnation;
  };
  const close = () => {
    const dialog = live;
    live = undefined;
    dialog?.close();
  };
  return {
    open() {
      if (live) return;
      const target = opts.current();
      const callers = opts.callers;
      if (!target || !callers) return;
      const ui = createFilePickerDialog<void>(opts.document, 'Share checklist');
      const controls = opts.document.createElement('div');
      controls.style.display = 'contents';
      ui.actions.append(controls);
      ui.cancel.textContent = 'Close';
      const instance = { target, close: () => ui.close() };
      live = instance;
      const selected = new Set<string>();
      const candidates = new Map<string, DocumentChecklistSelection>();
      let view: SharedDocumentChecklist | undefined;
      let shareUrl: string | undefined;
      // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
      let shareUrlShown = false;
      // What the owner typed here; until then the name the server knows.
      let sender: string | undefined;
      let busy = false;
      let error = '';
      const current = () => ui.alive() && live === instance && isCurrent(target);

      const updateSelection = () => {
        const full = selected.size >= DOCUMENT_CHECKLIST_ITEM_MAX;
        for (const input of ui.body.querySelectorAll<HTMLInputElement>('input[data-checklist-item]')) {
          input.disabled = busy || full && !input.checked;
        }
        const create = controls.querySelector<HTMLButtonElement>('[data-checklist-action="create"]');
        if (create) create.disabled = busy || selected.size === 0;
      };
      const paint = (focus?: string) => {
        if (!current()) return;
        const scroll = ui.body.scrollTop;
        const active = view?.active;
        ui.body.innerHTML = `
          ${view ? `<p><strong>${e(view.client_name)}</strong></p>` : ''}
          ${error ? `<p role="alert">${e(error)}</p>` : ''}
          ${busy ? '<p role="status">Checking checklist…</p>' : ''}
          ${active ? `<p>${active.enabled ? 'Link active' : 'Link paused'} · Expires ${e(formatClientDateTime(active.expires_at))}.</p>
            ${checklistLinkNotes(active).map(note => `<p>${e(note)}</p>`).join('')}
            <ul>${active.items.map(item => `<li>${e(item.label)} · ${labels[item.state]}</li>`).join('')}</ul>
            ${shareUrl ? `<label>Share link <input data-checklist-url type="text" readonly value="${e(secretLinkText(shareUrl, shareUrlShown))}" ${SECRET_STATE_ATTR}="${secretState(shareUrlShown)}"></label>
              ${button('copy', 'Copy link', busy)}${button('show-link', secretToggleLabel(shareUrlShown, 'the link'))}<p role="status" data-checklist-copy></p>`
              : '<p>Revoke this link to create a new one.</p>'}`
           : view?.open ? `${candidates.size ? `<p>Choose up to ${DOCUMENT_CHECKLIST_ITEM_MAX} items. The link expires in seven days.</p>
               <fieldset><legend>Items to share</legend>
               ${[...candidates.values()].map((item, index) => `<label><input type="checkbox" data-checklist-item="${index}"${selected.has(item.id) ? ' checked' : ''}> ${e(item.label)}</label>`).join('')}
               </fieldset>
               <label style="flex-wrap:wrap;margin-top:16px">Your name or business, as the client reads it
                 <input type="text" data-checklist-sender required pattern=".*\\S.*" maxlength="${DROP_LINK_DISPLAY_NAME_MAX}"
                   value="${e(sender ?? view.sender_name ?? '')}" style="flex:1 1 100%;min-width:0;box-sizing:border-box;padding:8px;font:inherit"></label>` : !view.next_cursor ? '<p>No items are ready to share.</p>' : ''}
             ${view.next_cursor ? button('more', 'Load more items', busy) : ''}`
           : view ? '<p>This request is closed.</p>' : ''}`;
        controls.innerHTML = `${button('refresh', 'Refresh', busy)}
          ${active ? button('revoke', 'Revoke link', busy) : view?.open && candidates.size ? button('create', 'Create share link') : ''}`;
        updateSelection();
        const linkField = ui.body.querySelector<HTMLInputElement>('[data-checklist-url]');
        if (linkField && shareUrl) paintSecretLink(linkField, shareUrl, shareUrlShown);
        ui.body.scrollTop = scroll;
        if (focus) (ui.body.querySelector<HTMLElement>(focus) ?? controls.querySelector<HTMLElement>(focus) ?? ui.cancel).focus();
      };

      const run = async (fn: () => Promise<void>, focus?: string) => {
        if (!current() || busy) return;
        busy = true;
        error = '';
        paint();
        try { await fn(); }
        catch (value) { if (current()) error = humanizeRpcError(value); }
        finally { busy = false; ui.cancel.disabled = false; paint(error ? '[data-checklist-action="refresh"]' : focus); }
      };
      const read = async (cursor?: string) => {
        const next = await callers.get({ target, ...(cursor ? { cursor } : {}) });
        if (!current()) return;
        if (view?.active?.endpoint_id !== next.active?.endpoint_id) shareUrl = undefined;
        if (!cursor || next.active || !next.open) {
          candidates.clear();
          selected.clear();
        }
        for (const item of next.candidates) candidates.set(item.id, item);
        view = next;
      };
      const change = async (request: DocumentChecklistChange) => {
        // Keep the dialog open until a create reply has delivered its one-time URL.
        ui.cancel.disabled = true;
        const result = await callers.change(request);
        if (!current()) return;
        shareUrl = result.share_url_once;
        shareUrlShown = false;
        view = result.view;
        candidates.clear();
        selected.clear();
        for (const item of view.candidates) candidates.set(item.id, item);
      };
      ui.body.addEventListener('input', event => {
        const input = event.target as HTMLInputElement;
        if (input.dataset.checklistSender !== undefined) sender = input.value;
      });
      ui.body.addEventListener('change', event => {
        const input = event.target as HTMLInputElement;
        if (!current() || busy || input.dataset.checklistItem === undefined) return;
        const item = [...candidates.values()][Number(input.dataset.checklistItem)];
        if (!item) return;
        if (input.checked) selected.add(item.id); else selected.delete(item.id);
        updateSelection();
      });
      const actions = async (event: MouseEvent) => {
        if (!current() || busy) return;
        const action = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-checklist-action]')?.dataset.checklistAction;
        if (action === 'show-link' && shareUrl) {
          shareUrlShown = !shareUrlShown;
          paint('[data-checklist-action="show-link"]');
          return;
        }
        if (action === 'refresh') void run(() => read(), '[data-checklist-action="refresh"]');
        if (action === 'more' && view?.next_cursor) void run(() => read(view?.next_cursor), '[data-checklist-action="more"]');
        if (action === 'create' && view?.open && selected.size && !view.active) {
          // The page asks a client for their papers, so it always says who wants them.
          const name = ui.body.querySelector<HTMLInputElement>('[data-checklist-sender]');
          if (!name?.reportValidity()) return;
          const items = [...candidates.values()].filter(item => selected.has(item.id));
          void run(() => change({ target, action, items, sender_name: name.value }), '[data-checklist-action="copy"]');
        }
        if (action === 'revoke' && view?.active) {
          const endpoint_id = view.active.endpoint_id;
          void run(() => change({ target, action, endpoint_id }), '[data-checklist-item]');
        }
        if (action === 'copy' && shareUrl) {
          const status = ui.body.querySelector('[data-checklist-copy]');
          try {
            await opts.document.defaultView!.navigator.clipboard.writeText(shareUrl);
            if (status) status.textContent = 'Checklist link copied.';
          } catch {
            const input = ui.body.querySelector<HTMLInputElement>('[data-checklist-url]');
            input?.focus();
            input?.select();
            if (status) status.textContent = 'Copy the selected link.';
          }
        }
      };
      ui.body.addEventListener('click', actions);
      controls.addEventListener('click', actions);
      void ui.result.then(() => {
        if (live !== instance) return;
        live = undefined;
        if (isCurrent(target)) opts.restoreFocus();
      });
      ui.show();
      void run(() => read(), '[data-checklist-item]');
    },
    sync() { if (live && !isCurrent(live.target)) close(); },
    dispose: close,
  };
};
