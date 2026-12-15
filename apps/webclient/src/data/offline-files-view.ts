import { e } from '@recued/ui-shared';
import { offlineCopyError } from '../files/offline-file-transfer.js';
import {
  mountOfflineFileContent, OFFLINE_COPY_VIEW_STYLES, offlineCalendarHref, offlineCopyTime, offlineFilesHref,
} from './offline-copy-view.js';
import { saveOfflineFileCopy, type OfflineFileSaveOptions } from './offline-file-save.js';
import type { OfflineFileSummary } from './offline-file-store.js';

const fileDetails = (copy: OfflineFileSummary): string =>
  `<p>${e(copy.size.toLocaleString())} bytes · Saved on this device ${offlineCopyTime(copy.savedAt)}</p>`;

export const mountOfflineFiles = (opts: OfflineFileSaveOptions & {
  root: HTMLElement;
  id?: string;
  onRemove: () => void;
}): { dispose(): void } => {
  const panel = opts.document.createElement('section');
  panel.className = 'offline-copies';
  panel.setAttribute('aria-label', 'Saved offline');
  panel.innerHTML = `<style>${OFFLINE_COPY_VIEW_STYLES}</style>
    <h1>Saved offline</h1>
    <nav aria-label="Offline files navigation">
      <a href="#data/files">Saved files</a>
      <a href="${offlineFilesHref()}"${opts.id === undefined ? ' aria-current="page"' : ''}>All offline files</a>
      <a href="${offlineCalendarHref()}">Offline events</a>
    </nav>
    <div data-content aria-busy="true"><p role="status">Loading saved files…</p></div>
    <p data-status role="status"></p>
    <p role="alert" hidden></p>`;
  const content = panel.querySelector<HTMLElement>('[data-content]')!;
  const status = panel.querySelector<HTMLElement>('[data-status]')!;
  const error = panel.querySelector<HTMLElement>('[role="alert"]')!;
  opts.root.replaceChildren(panel);
  const lifetime = new AbortController();
  let disposeFile: (() => void) | undefined;
  let activeUpdate: AbortController | undefined;

  const load = async (): Promise<void> => {
    try {
      await opts.verifyPair();
      if (opts.id === undefined) {
        const copies = await opts.store.list();
        await opts.verifyPair();
        if (lifetime.signal.aborted) return;
        content.removeAttribute('aria-busy');
        content.innerHTML = copies.length === 0 ? '<p>No files saved for offline use on this device.</p>'
          : `<ul>${copies.sort((a, b) => b.savedAt - a.savedAt || a.filename.localeCompare(b.filename))
            .map(copy => `<li><a href="${e(offlineFilesHref(copy.id))}">${e(copy.filename)}</a>${fileDetails(copy)}</li>`).join('')}</ul>`;
        return;
      }
      const copy = await opts.store.read(opts.id);
      await opts.verifyPair();
      if (lifetime.signal.aborted) return;
      content.removeAttribute('aria-busy');
      disposeFile?.();
      disposeFile = undefined;
      if (!copy?.file) {
        content.innerHTML = '<p>This file has no offline copy in this workspace.</p>';
        return;
      }
      content.innerHTML = `<article>
        <h2>${e(copy.filename)}</h2>
        ${fileDetails(copy)}
        <div data-offline-file-content></div>
        <div class="offline-copy-actions">
          <button class="data-button" type="button" data-update>Update offline copy</button>
          <button class="data-button" type="button" data-remove>Remove offline copy</button>
          <button class="data-button" type="button" data-cancel hidden>Cancel update</button>
        </div>
      </article>`;
      disposeFile = mountOfflineFileContent(content.querySelector('[data-offline-file-content]')!, copy.file);
      const update = content.querySelector<HTMLButtonElement>('[data-update]')!;
      const remove = content.querySelector<HTMLButtonElement>('[data-remove]')!;
      const cancel = content.querySelector<HTMLButtonElement>('[data-cancel]')!;
      cancel.addEventListener('click', () => activeUpdate?.abort());
      update.addEventListener('click', async () => {
        if (update.disabled) return;
        const transfer = new AbortController();
        activeUpdate = transfer;
        update.disabled = remove.disabled = true;
        error.hidden = true;
        cancel.hidden = false;
        cancel.focus();
        status.textContent = 'Checking for a newer version…';
        try {
          const result = await saveOfflineFileCopy(opts, { record_id: copy.id }, transfer.signal, copy.revision);
          if (lifetime.signal.aborted) return;
          status.textContent = result === 'saved' ? 'Offline copy updated.' : 'Your offline copy is up to date.';
          if (result === 'saved') {
            const restoreFocus = content.contains(opts.document.activeElement);
            cancel.hidden = true;
            await load();
            if (restoreFocus && !lifetime.signal.aborted) content.querySelector<HTMLButtonElement>('[data-update]')?.focus();
          }
        } catch (failure) {
          if (lifetime.signal.aborted) return;
          status.textContent = transfer.signal.aborted ? 'Update cancelled.' : '';
          if (!transfer.signal.aborted) {
            error.textContent = offlineCopyError(failure);
            error.hidden = false;
          }
        } finally {
          if (!lifetime.signal.aborted) {
            const restoreFocus = opts.document.activeElement === cancel;
            activeUpdate = undefined;
            cancel.hidden = true;
            update.disabled = remove.disabled = false;
            if (restoreFocus && update.isConnected) update.focus();
          }
        }
      });
      remove.addEventListener('click', async () => {
        if (remove.disabled) return;
        update.disabled = remove.disabled = true;
        error.hidden = true;
        status.textContent = '';
        try {
          await opts.verifyPair();
          lifetime.signal.throwIfAborted();
          await opts.store.remove(copy);
          if (!lifetime.signal.aborted) opts.onRemove();
        } catch (failure) {
          if (lifetime.signal.aborted) return;
          error.textContent = offlineCopyError(failure);
          error.hidden = false;
          update.disabled = remove.disabled = false;
          remove.focus();
        }
      });
    } catch {
      if (lifetime.signal.aborted) return;
      content.removeAttribute('aria-busy');
      content.innerHTML = '<button type="button" class="data-button">Retry</button>';
      error.textContent = 'Could not open the offline copies for this workspace.';
      error.hidden = false;
      content.querySelector('button')!.addEventListener('click', () => {
        content.setAttribute('aria-busy', 'true');
        content.textContent = 'Loading saved files…';
        error.hidden = true;
        void load();
      }, { once: true });
    }
  };
  void load();
  return {
    dispose() {
      lifetime.abort();
      activeUpdate?.abort();
      disposeFile?.();
      panel.remove();
    },
  };
};
