import { e, renderActionIcon as icon, formatClientDateTime } from '@recued/ui-shared';
import { offlineCopyError } from '../files/offline-file-transfer.js';
import { OfflineCopyChangedError } from '../storage/offline-copy-store.js';
import type { OfflineCalendarCopy } from './offline-calendar-store.js';
import { eventDetails } from './offline-calendar-view.js';
import { mountOfflineFileContent } from './offline-copy-view.js';
import { saveOfflineFileCopy } from './offline-file-save.js';
import type { OfflineFileCopy } from './offline-file-store.js';
import { fileDetails } from './offline-files-view.js';
import type { OfflineLibraryOptions } from './offline-library.js';

type SavedCopy = OfflineCalendarCopy | OfflineFileCopy;

export const mountOfflineDetail = (
  host: HTMLElement, copy: SavedCopy, opts: OfflineLibraryOptions, distinction: string | undefined,
  refresh: (notice: string | OfflineCopyChangedError) => void, removed: (title: string) => void,
): (() => void) => {
  const { files } = opts;
  const doc = host.ownerDocument;
  const event = 'event' in copy;
  const title = event ? copy.event.summary || 'Untitled event' : copy.filename;
  const label = distinction ? `${title} · ${distinction}` : title;
  host.innerHTML = `
    ${distinction ? `<p>${e(distinction)}</p>` : ''}
    ${event ? eventDetails(copy) : fileDetails(copy)}
    <div class="offline-actions">
      ${event ? '' : `<button class="data-button" type="button" data-update>${icon('refresh')}Update offline copy</button>
        <button class="data-button" type="button" data-cancel hidden>Cancel update</button>`}
      <button class="data-button" type="button" data-remove>${icon('delete')}Remove offline copy</button>
    </div>
    <p role="status" data-status></p><p role="alert" hidden></p>
    <dialog data-offline-copy-dialog aria-labelledby="offline-review-title" aria-describedby="offline-review-body">
      <h2 id="offline-review-title">Remove from this device?</h2>
      <div class="offline-copy-save-body" id="offline-review-body">
        <p><strong>${e(label)}</strong>${event && copy.file ? ` and its saved file <strong>${e(copy.file.filename)}</strong>` : ''}
          will no longer be available offline.</p>
        <p>Saved ${e(formatClientDateTime(copy.savedAt))}${event && copy.event.location ? ` · ${e(copy.event.location)}` : ''}</p>
        <p>Removing this copy leaves the server unchanged.</p>
      </div>
      <footer><button class="data-button" type="button" data-keep autofocus>Cancel</button>
        <button class="data-button" type="button" data-confirm>Remove from device</button></footer>
    </dialog>`;
  const disposeFile = copy.file && mountOfflineFileContent(host.querySelector('[data-offline-file-content]')!, copy.file);
  const update = host.querySelector<HTMLButtonElement>('[data-update]');
  const cancel = host.querySelector<HTMLButtonElement>('[data-cancel]');
  const remove = host.querySelector<HTMLButtonElement>('[data-remove]')!;
  const review = host.querySelector('dialog')!;
  const status = host.querySelector<HTMLElement>('[data-status]')!;
  const error = host.querySelector<HTMLElement>('[role="alert"]')!;
  let disposed = false;
  let transfer: AbortController | undefined;
  const busy = (value: boolean) => {
    if (update) update.disabled = value;
    remove.disabled = value;
    if (value) {
      error.hidden = true;
      status.textContent = '';
    }
  };
  const fail = (failure: unknown, button: HTMLButtonElement) => {
    if (disposed) return;
    if (failure instanceof OfflineCopyChangedError) {
      // Retire the stale preview and download even when the list is still open.
      refresh(failure);
      return;
    }
    busy(false);
    status.textContent = '';
    error.textContent = offlineCopyError(failure);
    error.hidden = false;
    button.focus();
    error.scrollIntoView({ block: 'nearest' });
  };
  if (update && cancel) {
    cancel.addEventListener('click', () => transfer?.abort());
    update.addEventListener('click', async () => {
      if (disposed || update.disabled) return;
      transfer = new AbortController();
      const { signal } = transfer;
      busy(true);
      cancel.hidden = false;
      cancel.focus();
      status.textContent = 'Checking for a newer version…';
      try {
        const result = await saveOfflineFileCopy(files, { record_id: copy.id }, signal, copy.revision);
        if (disposed) return;
        if (result === 'saved') {
          refresh('Offline copy updated.');
          return;
        }
        status.textContent = 'Your offline copy is up to date.';
      } catch (failure) {
        if (disposed) return;
        if (signal.aborted) status.textContent = 'Update cancelled.';
        else fail(failure, update);
      } finally {
        if (!disposed) {
          transfer = undefined;
          const restore = doc.activeElement === cancel;
          cancel.hidden = true;
          busy(false);
          if (restore) update.focus();
        }
      }
    });
  }
  remove.addEventListener('click', () => review.showModal());
  review.addEventListener('close', () => {
    if (!disposed && !remove.disabled) remove.focus({ preventScroll: true });
  });
  review.querySelector('[data-keep]')!.addEventListener('click', () => review.close());
  review.querySelector('[data-confirm]')!.addEventListener('click', async () => {
    if (disposed || !review.open || remove.disabled) return;
    review.close();
    busy(true);
    status.textContent = 'Removing offline copy…';
    try {
      await files.verifyPair();
      if (disposed) return;
      if (event) await opts.calendar.remove(copy);
      else await files.store.remove(copy);
      if (!disposed) removed(label);
    } catch (failure) { fail(failure, remove); }
  });
  return () => {
    disposed = true;
    transfer?.abort();
    if (review.open) review.close();
    disposeFile?.();
  };
};
