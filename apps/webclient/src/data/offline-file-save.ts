import { e } from '@recued/ui-shared';
import {
  offlineCopyError, readOfflineFile, resolveOfflineFile, verifyOfflineLaunch,
  type OfflineFileCallers, type OfflineFileSelection,
} from '../files/offline-file-transfer.js';
import { OFFLINE_COPY_DIALOG_STYLES } from './offline-copy-dialog.js';
import { offlineFilesHref } from './offline-copy-view.js';
import { OfflineCopyChangedError } from '../storage/offline-copy-store.js';
import type { OfflineFileStore } from './offline-file-store.js';

export interface OfflineFileSaveOptions {
  document: Document;
  store: OfflineFileStore;
  callers: OfflineFileCallers;
  verifyPair: () => Promise<void>;
}

export const saveOfflineFileCopy = async (
  opts: OfflineFileSaveOptions, selection: OfflineFileSelection, signal: AbortSignal, expectedRevision?: string,
): Promise<'saved' | 'current' | 'existing'> => {
  await opts.verifyPair();
  const baseline = await opts.store.prepare(selection.record_id);
  await opts.verifyPair();
  signal.throwIfAborted();
  if (expectedRevision === undefined && baseline.copy?.file) return 'existing';
  if (expectedRevision !== undefined && baseline.copy?.revision !== expectedRevision) {
    throw new OfflineCopyChangedError();
  }
  if (opts.document.defaultView?.navigator.onLine === false) {
    throw new Error('Reconnect to your server and try again.');
  }
  await verifyOfflineLaunch(opts.document);
  const meta = await resolveOfflineFile(selection, opts.callers, signal);
  if (baseline.copy?.file && baseline.copy.selectionRevision === meta.selection_revision) {
    // No write will run the store's revision and clear checks on this path.
    // The server can agree with a copy that disappeared during the request.
    const current = await opts.store.prepare(selection.record_id);
    await opts.verifyPair();
    signal.throwIfAborted();
    if (!current.copy?.file || current.copy.revision !== baseline.copy.revision
      || current.clearGeneration !== baseline.clearGeneration) throw new OfflineCopyChangedError();
    return 'current';
  }
  const file = await readOfflineFile(meta, opts.callers, signal);
  await opts.verifyPair();
  signal.throwIfAborted();
  await opts.store.save({
    id: meta.record_id, revision: crypto.randomUUID(), savedAt: Date.now(),
    filename: file.filename, size: file.bytes.byteLength, selectionRevision: meta.selection_revision, file,
  }, baseline, signal);
  return 'saved';
};

export const openOfflineFileSave = (
  opts: OfflineFileSaveOptions, selection: OfflineFileSelection, routeSignal: AbortSignal,
): void => {
  if (routeSignal.aborted) return;
  const doc = opts.document;
  const opener = doc.activeElement as HTMLElement | null;
  const lifetime = new AbortController();
  const dialog = doc.createElement('dialog');
  dialog.setAttribute('data-offline-copy-dialog', '');
  dialog.setAttribute('aria-labelledby', 'offline-file-save-title');
  dialog.innerHTML = `<style>${OFFLINE_COPY_DIALOG_STYLES}</style>
    <h2 id="offline-file-save-title">Keep offline</h2>
    <div class="offline-copy-save-body">
      <p>${e(selection.filename ?? 'Saved file')}</p>
      <p data-status role="status"></p>
      <p data-error role="alert" hidden></p>
    </div>
    <footer>
      <button class="data-button" type="button" data-close>Cancel</button>
      <button class="data-button data-button--primary" type="button" data-retry hidden>Retry</button>
      <a class="data-button data-button--primary" href="${e(offlineFilesHref(selection.record_id))}" hidden>Open offline copy</a>
    </footer>`;
  const status = dialog.querySelector<HTMLElement>('[data-status]')!;
  const error = dialog.querySelector<HTMLElement>('[data-error]')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
  const retry = dialog.querySelector<HTMLButtonElement>('[data-retry]')!;
  const open = dialog.querySelector<HTMLAnchorElement>('a')!;
  const close = (): void => {
    lifetime.abort();
    routeSignal.removeEventListener('abort', close);
    dialog.close();
    dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const save = async (): Promise<void> => {
    retry.hidden = error.hidden = true;
    cancel.textContent = 'Cancel';
    cancel.focus();
    status.textContent = 'Saving to this device…';
    try {
      const result = await saveOfflineFileCopy(opts, selection, lifetime.signal);
      if (lifetime.signal.aborted) return;
      status.textContent = result === 'existing' ? 'This file already has an offline copy.' : 'Saved for offline use.';
      open.hidden = false;
      cancel.textContent = 'Done';
      open.focus();
    } catch (failure) {
      if (lifetime.signal.aborted) return;
      status.textContent = '';
      error.textContent = offlineCopyError(failure);
      error.hidden = retry.hidden = false;
      cancel.textContent = 'Close';
      retry.focus();
    }
  };
  routeSignal.addEventListener('abort', close, { once: true });
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  open.addEventListener('click', close);
  retry.addEventListener('click', () => { void save(); });
  doc.body.append(dialog);
  dialog.showModal();
  void save();
};
