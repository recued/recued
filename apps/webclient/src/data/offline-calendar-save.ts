import type { CalendarEventRef, CalendarEventSnapshot, FileAttachmentSelection } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { openExistingFilePicker, type ChatFileListCaller } from '../chat/existing-file-picker.js';
import {
  OFFLINE_FILE_MAX_BYTES, OFFLINE_FILE_SIZE_MESSAGE, offlineCopyError, readOfflineFile,
  resolveOfflineFile, verifyOfflineLaunch, type OfflineFileCallers,
} from '../files/offline-file-transfer.js';
import type { OfflineCalendarEvent, OfflineCalendarFile, OfflineCalendarStore } from './offline-calendar-store.js';
import { offlineCalendarHref } from './offline-copy-view.js';
import { OFFLINE_COPY_DIALOG_STYLES } from './offline-copy-dialog.js';

type OfflineSaveCallers = OfflineFileCallers & { list: ChatFileListCaller };
type FileChoice = { saved: OfflineCalendarFile } | { selected: FileAttachmentSelection };

const selectedFile = async (
  choice: FileAttachmentSelection, callers: OfflineSaveCallers, signal: AbortSignal,
): Promise<OfflineCalendarFile> => {
  const meta = await resolveOfflineFile({
    record_id: choice.file_id, selection_revision: choice.selection_revision, size_bytes: choice.size,
  }, callers, signal);
  return readOfflineFile(meta, callers, signal);
};

const copyId = async (ref: CalendarEventRef, snapshot: CalendarEventSnapshot): Promise<string> => {
  const identity = new TextEncoder().encode(JSON.stringify(
    [ref.slug, ref.source_id, snapshot.event.record_id, snapshot.incarnation],
  ));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', identity));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
};

/** Capture one event and the optional retained file in a single local commit. */
export const openOfflineCalendarSave = async (opts: {
  document: Document;
  store: OfflineCalendarStore;
  callers: OfflineSaveCallers;
  ref: CalendarEventRef;
  snapshot: CalendarEventSnapshot;
  signal: AbortSignal;
  verifyPair: () => Promise<void>;
}): Promise<void> => {
  if (opts.signal.aborted) return;
  const { document: doc, snapshot, store, callers } = opts;
  const event = snapshot.event;
  const savedEvent: OfflineCalendarEvent = {
    summary: event.summary, start_at: event.start_at, end_at: event.end_at, timezone: event.timezone,
    is_all_day: event.is_all_day, location: event.location, description: event.description, status: event.status,
    ...(event.description_truncated ? { description_truncated: true } : {}),
  };
  const opener = doc.activeElement as HTMLElement | null;
  const dialog = doc.createElement('dialog');
  dialog.setAttribute('data-offline-calendar-dialog', '');
  dialog.setAttribute('data-offline-copy-dialog', '');
  dialog.setAttribute('aria-labelledby', 'offline-calendar-save-title');
  dialog.innerHTML = `
    <style>${OFFLINE_COPY_DIALOG_STYLES}</style>
    <h2 id="offline-calendar-save-title" tabindex="-1">Save for offline</h2>
    <div class="offline-copy-save-body">
      <p>${e(event.summary || 'Untitled event')}</p>
      <p>Keep the event details and an optional file on this device. ${OFFLINE_FILE_SIZE_MESSAGE}</p>
      <button type="button" class="data-button" data-pick disabled>Choose a file</button>
      <button type="button" class="data-button" data-remove-file hidden>Remove file</button>
      <p data-filename hidden></p>
      <p data-status role="status">Checking offline copies…</p>
      <p data-error role="alert" hidden></p>
    </div>
    <footer>
      <button type="button" class="data-button" data-cancel>Cancel</button>
      <button type="button" class="data-button data-button--primary" data-save disabled>Save on this device</button>
      <a class="data-button data-button--primary" data-open hidden>Open offline copy</a>
    </footer>`;
  const get = <T extends HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
  const pick = get<HTMLButtonElement>('[data-pick]');
  const remove = get<HTMLButtonElement>('[data-remove-file]');
  const save = get<HTMLButtonElement>('[data-save]');
  const cancel = get<HTMLButtonElement>('[data-cancel]');
  const open = get<HTMLAnchorElement>('[data-open]');
  const filename = get<HTMLElement>('[data-filename]');
  const status = get<HTMLElement>('[data-status]');
  const error = get<HTMLElement>('[data-error]');
  const lifetime = new AbortController();
  const signal = lifetime.signal;
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const close = (): void => {
    if (signal.aborted) return;
    lifetime.abort();
    opts.signal.removeEventListener('abort', close);
    dialog.close();
    dialog.remove();
    if (opener?.isConnected) opener.focus();
    finish();
  };
  opts.signal.addEventListener('abort', close, { once: true });
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  doc.body.append(dialog);
  dialog.showModal();
  get<HTMLElement>('#offline-calendar-save-title').focus();
  const report = (message: string) => {
    status.textContent = '';
    error.hidden = !message;
    error.textContent = message;
  };
  let choice: FileChoice | undefined;
  const showChoice = (): void => {
    filename.hidden = choice === undefined;
    filename.textContent = choice ? ('selected' in choice ? choice.selected.filename : choice.saved.filename) : '';
    remove.hidden = choice === undefined;
    pick.textContent = choice ? 'Choose another file' : 'Choose a file';
  };
  void (async () => {
    try {
      await opts.verifyPair();
      const id = await copyId(opts.ref, snapshot);
      const baseline = await store.prepare(id);
      if (signal.aborted) return;
      choice = baseline.copy?.file ? { saved: baseline.copy.file } : undefined;
      showChoice();
      status.textContent = baseline.copy ? 'An offline copy is already on this device.' : '';
      pick.disabled = save.disabled = false;
      pick.addEventListener('click', async () => {
        const selected = (await openExistingFilePicker(doc, callers.list, [], signal, undefined, undefined, { single: true }))?.[0];
        if (!selected || signal.aborted) return;
        if (selected.size > OFFLINE_FILE_MAX_BYTES) { report(OFFLINE_FILE_SIZE_MESSAGE); return; }
        report('');
        choice = { selected };
        showChoice();
      });
      remove.addEventListener('click', () => { choice = undefined; showChoice(); pick.focus(); });
      save.addEventListener('click', async () => {
        if (save.disabled || signal.aborted) return;
        save.disabled = pick.disabled = remove.disabled = true;
        cancel.focus();
        report('');
        status.textContent = 'Saving to this device…';
        try {
          await opts.verifyPair();
          await verifyOfflineLaunch(doc);
          const file = choice && ('selected' in choice ? await selectedFile(choice.selected, callers, signal) : choice.saved);
          await opts.verifyPair();
          signal.throwIfAborted();
          await store.save({ id, revision: crypto.randomUUID(), savedAt: Date.now(), event: savedEvent,
            ...(file ? { file } : {}) }, baseline, signal);
          if (signal.aborted) return;
          status.textContent = 'Saved for offline use.';
          pick.hidden = remove.hidden = save.hidden = true;
          cancel.textContent = 'Done';
          open.href = offlineCalendarHref(id);
          open.hidden = false;
          open.focus();
        } catch (failure) {
          if (signal.aborted) return;
          report(offlineCopyError(failure));
          save.disabled = pick.disabled = remove.disabled = false;
          save.focus();
        }
      });
    } catch {
      if (!signal.aborted) report('Could not open offline storage. Close this dialog and try again.');
    }
  })();
  await done;
};
