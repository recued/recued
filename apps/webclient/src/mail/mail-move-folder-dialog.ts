import type { MailMessageMoveRequest, MailMessageMoveResult, MailMessageRef, MailMoveFolder } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

type Moved = Extract<MailMessageMoveResult, { kind: 'moved' }>;
type MoveRequest = Extract<MailMessageMoveRequest, { action: 'move' }>;

export const openMailMoveFolderDialog = (opts: {
  doc: Document;
  ref: MailMessageRef;
  identity: string;
  signal: AbortSignal;
  call(input: MailMessageMoveRequest): Promise<MailMessageMoveResult>;
  onMoving(value: boolean): void;
}): Promise<Moved | null> => {
  const { doc, ref, identity } = opts;
  const ui = createFilePickerDialog<Moved>(doc, 'Move to folder', opts.signal);
  ui.body.classList.add('mail-move-folders');
  const style = doc.createElement('style');
  style.textContent = `
    .mail-move-folders ul { margin:10px 0; padding:0; list-style:none; }
    .mail-move-folders li { display:flex; align-items:center; justify-content:space-between; gap:8px;
      padding:5px 0; border-bottom:1px solid var(--border); }
    .mail-move-folders li label { flex:1; padding:7px 3px; }
    .mail-move-folders button[data-open-folder] { flex-shrink:0; }
  `;
  ui.body.before(style);
  const move = doc.createElement('button');
  move.type = 'button';
  const scope = { ...ref, expected_identity: identity };
  let path: MailMoveFolder[] = [];
  let currentFolder: MailMoveFolder | undefined;
  let folders: MailMoveFolder[] = [];
  let destination: MailMoveFolder | undefined;
  let attempt: MoveRequest | undefined;
  let loadFailed = false;
  let working: 'read' | 'move' | null = null;
  let error = '';

  const draw = (focus?: string) => {
    if (!ui.alive()) return;
    const parent = path.at(-1);
    ui.body.innerHTML = `
      ${currentFolder ? `<p>Current folder <strong>${e(currentFolder.name)}</strong></p>` : ''}
      ${parent ? '<button type="button" data-up-folder>Back one level</button>' : ''}
      <h3 tabindex="-1">${e(path.map(folder => folder.name).join(' / ') || 'Mailbox folders')}</h3>
      ${working ? `<p role="status">${working === 'move' ? 'Moving email…' : 'Loading folders…'}</p>` : ''}
      ${error ? `<p role="alert" tabindex="-1">${e(error)}</p>` : ''}
      ${loadFailed ? '<button type="button" data-retry-folders>Reload folders</button>' : ''}
      ${folders.length ? `<ul aria-label="Folders">${folders.map(folder => {
        const here = folder.id === currentFolder?.id;
        const label = `${e(folder.name)}${here ? ' (current folder)' : ''}`;
        return `<li><label><input type="radio" name="move-folder" value="${e(folder.id)}"
          ${folder.id === destination?.id ? 'checked' : ''} ${here || working || attempt ? 'disabled' : ''}> ${label}</label>
          ${folder.has_children ? `<button type="button" data-open-folder="${e(folder.id)}" aria-label="Open ${e(folder.name)}"
            ${working || attempt ? 'disabled' : ''}>Open</button>` : ''}</li>`;
      }).join('')}</ul>` : !working && !loadFailed ? '<p>This folder has no subfolders.</p>' : ''}`;
    const back = ui.body.querySelector<HTMLButtonElement>('[data-up-folder]');
    if (back) back.disabled = !!working || !!attempt;
    move.disabled = !!working || !destination;
    move.textContent = attempt && !working ? 'Retry move' : 'Move email';
    ui.cancel.disabled = working === 'move';
    if (focus) ui.body.querySelector<HTMLElement>(focus)?.focus();
  };

  const load = async (nextPath: MailMoveFolder[]) => {
    if (working || attempt || !ui.alive()) return;
    path = nextPath; working = 'read'; loadFailed = false; error = ''; folders = []; destination = undefined;
    draw();
    try {
      const parent = path.at(-1);
      const result = await opts.call({ ...scope, action: 'folders', ...(parent ? { parent_id: parent.id } : {}) });
      if (!ui.alive()) return;
      if (result.kind !== 'folders') throw new Error('The Outlook folders could not be confirmed.');
      currentFolder = result.current_folder;
      folders = result.folders;
    } catch (cause) {
      if (ui.alive()) { loadFailed = true; error = humanizeRpcError(cause); }
    } finally {
      working = null;
      draw(loadFailed ? '[role=alert]' : 'h3');
    }
  };

  ui.body.addEventListener('change', event => {
    const field = event.target as HTMLInputElement;
    if (field.name !== 'move-folder' || working || attempt) return;
    destination = folders.find(folder => folder.id === field.value && folder.id !== currentFolder?.id);
    move.disabled = destination === undefined;
  });
  ui.body.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || working || attempt) return;
    if (button.hasAttribute('data-retry-folders')) { void load(path); return; }
    if (button.hasAttribute('data-up-folder')) { void load(path.slice(0, -1)); return; }
    const child = folders.find(folder => folder.id === button.dataset.openFolder && folder.has_children);
    if (child) void load([...path, child]);
  });

  move.addEventListener('click', () => {
    if (working || !currentFolder || !destination || !ui.alive()) return;
    const input = attempt ??= { ...scope, action: 'move', request_id: doc.defaultView!.crypto.randomUUID(),
      source_folder_id: currentFolder.id, destination_folder_id: destination.id };
    working = 'move'; error = ''; opts.onMoving(true); draw();
    void (async () => {
      try {
        const result = await opts.call(input);
        if (!ui.alive()) return;
        if (result.kind !== 'moved' || result.slug !== ref.slug || result.previous_record_id !== ref.record_id
          || result.destination.id !== input.destination_folder_id || result.record?.hot_fields.folder !== result.destination.id
          || !result.record.record_id || !result.record.source_id) {
          throw new Error('The move could not be confirmed. Check the email in Outlook.');
        }
        ui.close(result);
      } catch (cause) {
        if (ui.alive()) error = humanizeRpcError(cause);
      } finally {
        working = null; opts.onMoving(false);
        draw('[role=alert]');
      }
    })();
  });

  ui.show();
  ui.actions.append(move);
  void load([]);
  return ui.result;
};
