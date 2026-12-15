import { FILE_PREVIEW_TEXT_CHARACTERS, type FileLibraryVersionHistory, type FilePreviewConversionRequest,
  type FilePreviewConversionResult, type FileVersionTextRequest, type FileVersionTextResult } from '@recued/contracts';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { diffFileText, type FileTextBlock } from './file-text-diff.js';

export interface FileVersionCompareCallers {
  read(input: FileVersionTextRequest): Promise<FileVersionTextResult>;
  convert(input: FilePreviewConversionRequest): Promise<FilePreviewConversionResult>;
}

interface Version {
  version_key: string;
  content_hash: string;
  filename: string;
  savedLabel: string;
}
interface ReadText { text: string; truncated: boolean; converted: boolean }

const validHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const validText = (value: unknown): value is string => typeof value === 'string' && value.length <= FILE_PREVIEW_TEXT_CHARACTERS;
const savedLabel = (timestamp: number | undefined): string => timestamp === undefined ? ''
  : new Date(timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const createFileVersionCompareDialog = (doc: Document, callers?: FileVersionCompareCallers) => {
  let editor: { current(): boolean; close(restoreFocus: boolean): void } | undefined;
  return {
    sync() { if (editor && !editor.current()) editor.close(false); },
    dispose() { editor?.close(false); },
    open(recordId: string, history: FileLibraryVersionHistory, current: () => boolean, restoreFocus: () => void) {
      if (!callers || editor || !current() || !validHash(history.current_content_hash)) return;
      const versions: Version[] = [{
        version_key: history.current_version_key, content_hash: history.current_content_hash,
        filename: history.current.filename, savedLabel: savedLabel(history.current.version_saved_at),
      }];
      for (const row of history.older) {
        if (!validHash(row.content_hash)) continue;
        versions.push({
          version_key: row.version_key, content_hash: row.content_hash,
          filename: row.filename, savedLabel: savedLabel(row.saved_at),
        });
      }
      if (versions.length < 2) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'file-version-compare-dialog';
      dialog.setAttribute('aria-labelledby', 'file-version-compare-title');
      dialog.innerHTML = `
        <form>
          <header class="file-version-compare-header">
            <h2 id="file-version-compare-title">Compare versions</h2>
            <div class="file-version-compare-pair">
              <div>
                <label>Earlier version
                  <span class="file-version-compare-select"><select name="earlier" aria-describedby="file-compare-earlier" autofocus></select></span>
                </label>
                <p id="file-compare-earlier" class="file-version-compare-selection"><strong></strong><span></span></p>
              </div>
              <div>
                <label>Later version
                  <span class="file-version-compare-select"><select name="later" aria-describedby="file-compare-later"></select></span>
                </label>
                <p id="file-compare-later" class="file-version-compare-selection"><strong></strong><span></span></p>
              </div>
            </div>
            <div class="file-version-compare-feedback">
              <p role="status" data-status></p>
              <p role="alert" data-error hidden></p>
              <a href="#approvals" target="_blank" rel="noopener" data-approval hidden>Review approval (new tab)</a>
            </div>
            <div class="file-version-compare-actions">
              <button type="submit" data-compare>Compare text</button>
              <button type="button" data-close>Close</button>
            </div>
          </header>
          <section aria-label="Text changes" class="file-version-compare-results" data-changes hidden>
            <div class="file-version-compare-summary" role="status"></div>
            <div class="file-version-compare-scroll" tabindex="0" role="region" aria-label="Changed lines" hidden></div>
          </section>
        </form>`;
      const form = dialog.querySelector('form')!;
      const earlier = form.querySelector<HTMLSelectElement>('[name=earlier]')!;
      const later = form.querySelector<HTMLSelectElement>('[name=later]')!;
      const status = form.querySelector<HTMLElement>('[data-status]')!;
      const error = form.querySelector<HTMLElement>('[data-error]')!;
      const approval = form.querySelector<HTMLAnchorElement>('[data-approval]')!;
      const output = form.querySelector<HTMLElement>('[data-changes]')!;
      const summary = form.querySelector<HTMLElement>('.file-version-compare-summary')!;
      const changes = form.querySelector<HTMLElement>('.file-version-compare-scroll')!;
      const compare = form.querySelector<HTMLButtonElement>('[data-compare]')!;
      for (const select of [earlier, later]) {
        versions.forEach((version, index) => {
          const option = doc.createElement('option');
          option.value = String(index);
          option.textContent = `${index === 0 ? 'Current' : version.savedLabel} · ${version.filename}`;
          select.append(option);
        });
      }
      earlier.selectedIndex = 1;
      later.selectedIndex = 0;
      const showSelection = (select: HTMLSelectElement) => {
        const identity = form.querySelector<HTMLElement>(`#file-compare-${select.name}`)!;
        const version = versions[select.selectedIndex];
        if (!version) return;
        identity.querySelector('strong')!.textContent = version.filename;
        const saved = version.savedLabel;
        identity.querySelector('span')!.textContent = select.selectedIndex === 0
          ? (saved ? `Current when opened · ${saved}` : 'Current when opened')
          : saved;
      };
      showSelection(earlier);
      showSelection(later);

      let busy = false;
      let attempt = 0;
      const owner = { current, close: (focus: boolean) => {
        if (editor !== owner) return;
        editor = undefined;
        dialog.close();
        dialog.remove();
        if (focus && current()) restoreFocus();
      } };
      const setBusy = (value: boolean) => {
        busy = value;
        earlier.disabled = later.disabled = value;
        compare.disabled = value || earlier.value === later.value;
        compare.textContent = value ? 'Comparing…' : 'Compare text';
      };
      const setError = (message: string) => { error.textContent = message; error.hidden = !message; };
      const paragraph = (text: string) => {
        const p = doc.createElement('p');
        p.textContent = text;
        return p;
      };
      const clearResult = () => {
        output.hidden = true;
        summary.replaceChildren();
        changes.replaceChildren();
        changes.hidden = true;
      };
      const showBlock = (block: FileTextBlock, kind: 'removed' | 'added') => {
        const removed = kind === 'removed';
        const end = block.start + block.lines.length - 1;
        const panel = doc.createElement('div');
        panel.className = 'file-version-compare-change';
        panel.dataset.side = kind;
        const title = paragraph(`${removed ? 'Earlier' : 'Later'} · ${end === block.start ? `Line ${end}` : `Lines ${block.start}–${end}`} ${kind}`);
        const pre = doc.createElement('pre');
        pre.dataset.change = kind;
        pre.textContent = block.lines.map(line => `${removed ? '−' : '+'} ${line}`).join('\n');
        panel.append(title, pre);
        return panel;
      };
      const display = (left: ReadText, right: ReadText) => {
        const diff = diffFileText(left.text, right.text);
        if (!diff) {
          summary.append(paragraph('The text differs. There are too many changed lines to show a detailed comparison.'));
        } else if (diff.edits.length === 0) {
          summary.append(paragraph('No changes in the compared text.'));
        } else {
          summary.append(paragraph(`${diff.added} ${diff.added === 1 ? 'line' : 'lines'} added · ${diff.removed} removed`));
          if (diff.truncated) summary.append(paragraph('Showing the first 800 changed lines.'));
          for (const edit of diff.edits) {
            const row = doc.createElement('div');
            row.className = 'file-version-compare-edit';
            if (edit.removed) row.append(showBlock(edit.removed, 'removed'));
            if (edit.added) row.append(showBlock(edit.added, 'added'));
            changes.append(row);
          }
          changes.hidden = false;
        }
        if (left.converted || right.converted) summary.append(paragraph('Compared extracted text. Images, layout and some content may be omitted.'));
        if (left.truncated || right.truncated) summary.append(paragraph('At least one text reading was limited to its first 100,000 characters.'));
        output.hidden = false;
        changes.scrollTop = 0;
      };

      const readVersion = async (version: Version, live: () => boolean, waiting: (needsApproval: boolean) => void): Promise<ReadText> => {
        const result = await callers.read({ record_id: recordId, version_key: version.version_key,
          content_hash: version.content_hash, request_id: crypto.randomUUID() });
        if (!live()) throw new Error('The comparison closed.');
        if (result?.version_key !== version.version_key || result.content_hash !== version.content_hash) {
          throw new Error('The server returned a different file version.');
        }
        if (result.kind === 'text' && validText(result.text)) {
          return { text: result.text, truncated: result.truncated, converted: false };
        }
        if (result.kind !== 'conversion') throw new Error('The server returned an invalid text reading.');
        let conversion = result.conversion;
        const initial = conversion;
        while (conversion.state === 'running' || conversion.state === 'awaiting_approval') {
          waiting(conversion.state === 'awaiting_approval');
          await new Promise(resolve => setTimeout(resolve, 1500));
          if (!live()) throw new Error('The comparison closed.');
          conversion = await callers.convert({ action: 'status', conversion_id: initial.conversion_id });
          if (!live()) throw new Error('The comparison closed.');
          if (conversion.conversion_id !== initial.conversion_id || conversion.record_id !== initial.record_id
            || conversion.selection_revision !== initial.selection_revision || conversion.converter !== initial.converter) {
            throw new Error('The server returned a different document conversion.');
          }
        }
        waiting(false);
        if (conversion.state === 'failed') throw new Error(conversion.message);
        if (conversion.state !== 'ready' || conversion.source_content_hash !== version.content_hash || !validText(conversion.text)) {
          throw new Error('The converted text could not be verified for this version.');
        }
        if (!conversion.text.trim()) throw new Error('This version yielded no readable text.');
        return { text: conversion.text, truncated: conversion.truncated === true, converted: true };
      };

      const onCompare = async () => {
        const pair = [versions[earlier.selectedIndex], versions[later.selectedIndex]] as const;
        if (busy || !pair[0] || !pair[1] || pair[0] === pair[1]) return;
        const mine = ++attempt, waiting = new Set<string>();
        const live = () => editor === owner && current() && attempt === mine;
        const read = async (version: Version, label: string) => {
          try {
            return await readVersion(version, live, needsApproval => {
              if (needsApproval) waiting.add(label); else waiting.delete(label);
              approval.hidden = waiting.size === 0;
              const message = waiting.size ? `${[...waiting].join(' and ')} awaiting approval.` : 'Reading the selected versions…';
              if (status.textContent !== message) status.textContent = message;
            });
          } catch (cause) { throw new Error(`${label} · ${humanizeRpcError(cause)}`); }
        };
        clearResult();
        setError('');
        setBusy(true);
        status.textContent = 'Reading the selected versions…';
        try {
          const [left, right] = await Promise.all([read(pair[0], 'Earlier version'), read(pair[1], 'Later version')]);
          if (live()) { display(left, right); status.textContent = ''; }
        } catch (cause) {
          if (live()) {
            status.textContent = '';
            setError(cause instanceof Error ? cause.message : 'The comparison could not finish.');
          }
        } finally {
          if (live()) {
            attempt++;
            approval.hidden = true;
            setBusy(false);
          }
        }
      };
      for (const select of [earlier, later]) select.addEventListener('change', () => {
        setBusy(false);
        showSelection(select);
        setError('');
        status.textContent = earlier.value === later.value ? 'Choose two different versions.' : '';
        clearResult();
      });
      form.addEventListener('submit', event => { event.preventDefault(); void onCompare(); });
      form.querySelector('[data-close]')!.addEventListener('click', () => owner.close(true));
      dialog.addEventListener('cancel', event => { event.preventDefault(); owner.close(true); });
      editor = owner;
      doc.body.append(dialog);
      dialog.showModal();
    },
  };
};

export const FILE_VERSION_COMPARE_STYLES = `
.file-version-compare-dialog {
  width: min(52rem, calc(100vw - 24px)); max-width: none; max-height: calc(100dvh - 24px);
  box-sizing: border-box; overflow: hidden; padding: 0; border: 1px solid var(--border);
  border-radius: 12px; background: var(--surface); color: var(--fg); overflow-wrap: anywhere;
}
.file-version-compare-dialog::backdrop { background: rgb(0 0 0 / .46); }
.file-version-compare-dialog [hidden] { display: none !important; }
.file-version-compare-dialog form {
  display: flex; flex-direction: column; max-height: calc(100dvh - 26px); min-width: 0;
}
.file-version-compare-header {
  flex: none; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 8px; min-width: 0; padding: 10px 12px;
}
.file-version-compare-header h2 {
  grid-area: 1 / 1; align-self: center; margin: 0; font-size: 19px;
}
.file-version-compare-actions {
  grid-area: 1 / 2; display: flex; gap: 6px; align-items: center;
}
.file-version-compare-pair {
  grid-area: 2 / 1 / 3 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px; margin-top: 8px;
}
.file-version-compare-pair > div {
  min-width: 0; padding: 7px 8px; border: 1px solid var(--border);
  border-radius: var(--wc-radius, 8px); background: var(--surface-sunk);
}
.file-version-compare-pair label {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; min-width: 0; font-weight: 600;
}
.file-version-compare-dialog :is(select, button) {
  box-sizing: border-box; min-height: 40px; min-width: 0; max-width: 100%;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
  color: inherit; background: var(--surface); padding: 6px 8px; font: inherit;
}
.file-version-compare-select { position: relative; display: block; min-width: 0; overflow: clip; }
.file-version-compare-select::after {
  content: ''; position: absolute; width: 6px; height: 6px; top: 50%; inset-inline-end: 12px;
  border: solid var(--fg-muted); border-width: 0 1px 1px 0;
  transform: translateY(-75%) rotate(45deg); pointer-events: none;
}
.file-version-compare-select select {
  appearance: none; display: block; width: 100%; height: 40px; overflow: hidden;
  padding-inline-end: 27px; text-overflow: ellipsis;
}
.file-version-compare-dialog :is(select, button, a, [tabindex]):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.file-version-compare-select select:focus-visible { outline-offset: -2px; }
.file-version-compare-selection {
  display: grid; gap: 3px; margin: 6px 0 0; font-size: 13px; line-height: 1.3;
}
.file-version-compare-selection span { color: var(--fg-muted); }
.file-version-compare-dialog [data-compare] {
  flex: none; background: var(--accent); border-color: var(--accent);
  color: var(--on-accent, #fff); font-weight: 600;
}
.file-version-compare-dialog button:disabled { opacity: .55; }
.file-version-compare-feedback { grid-area: 3 / 1 / 4 / -1; min-width: 0; }
.file-version-compare-feedback p { margin: 0; }
.file-version-compare-feedback > :not([hidden]):not(:empty) { margin-top: 8px; }
.file-version-compare-feedback [data-error] { color: var(--danger); }
.file-version-compare-feedback a { display: inline-block; color: var(--accent); }
.file-version-compare-results {
  display: flex; flex-direction: column; min-height: 0; min-width: 0; border-top: 1px solid var(--border);
}
.file-version-compare-summary {
  flex: none; display: grid; gap: 4px; padding: 8px 12px;
}
.file-version-compare-summary p { margin: 0; }
.file-version-compare-summary p:first-child { font-weight: 600; }
.file-version-compare-summary p + p { font-size: 13px; color: var(--fg-muted); }
.file-version-compare-scroll {
  min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 0 12px 10px;
}
.file-version-compare-scroll:focus-visible { outline-offset: -2px; }
.file-version-compare-edit { display: grid; gap: 6px; }
.file-version-compare-edit + .file-version-compare-edit { margin-top: 10px; }
.file-version-compare-change {
  min-width: 0; padding: 6px 8px; border: 1px solid var(--border);
  border-inline-start: 3px solid var(--accent); border-radius: var(--wc-radius, 8px);
  background: var(--surface-sunk);
}
.file-version-compare-change[data-side="removed"] { border-inline-start-color: var(--danger); }
.file-version-compare-change p { margin: 0 0 4px; font-size: 13px; font-weight: 600; }
.file-version-compare-change pre {
  margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.35;
}
@media (min-width: 1024px) and (hover: hover) and (pointer: fine) {
  .file-version-compare-dialog { width: min(72rem, calc(100vw - 32px)); }
  .file-version-compare-edit { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .file-version-compare-change[data-side="removed"] { grid-area: 1 / 1; }
  .file-version-compare-change[data-side="added"] { grid-area: 1 / 2; }
}
@media (pointer: coarse) {
  .file-version-compare-dialog :is(select, button) { min-height: 44px; }
  .file-version-compare-header h2 { font-size: 17px; }
}
@media (max-height: 480px) {
  .file-version-compare-dialog { overflow: auto; overscroll-behavior: contain; }
  .file-version-compare-dialog form { max-height: none; }
  .file-version-compare-scroll { overflow: visible; }
}
@media (max-width: 330px) {
  .file-version-compare-header { grid-template-columns: minmax(0, 1fr); }
  .file-version-compare-actions { grid-area: 2 / 1; justify-self: end; margin-top: 6px; }
  .file-version-compare-pair { grid-area: 3 / 1; grid-template-columns: minmax(0, 1fr); }
  .file-version-compare-feedback { grid-area: 4 / 1; }
}
`;
