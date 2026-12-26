import type {
  FileAttachmentSelection, FileRecipeBatch, FileRecipeBatchPreview, FileRecipeBatchSelection,
  FileRecipeBatchSettingValue, FileRecipeBatchStart, RecipeBatchItemState,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import {
  readWidgetValue, renderVariableWidget, toWidgetShape, unansweredSetting,
} from '@recued/ui-shared/variable-widgets';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface FileRecipeBatchCallers {
  preview(input: FileRecipeBatchSelection): Promise<FileRecipeBatchPreview>;
  start(input: FileRecipeBatchStart): Promise<FileRecipeBatch>;
  list(input: { include_batch_id?: string }): Promise<{ batches: FileRecipeBatch[] }>;
  stop(input: { batch_id: string }): Promise<FileRecipeBatch>;
}

const labels: Record<RecipeBatchItemState, string> = {
  queued: 'Queued', running: 'Running', awaiting_approval: 'Needs approval', awaiting_peer: 'Waiting for peer',
  succeeded: 'Finished', retryable: 'Could not start', failed: 'Failed', needs_review: 'Check the run',
  blocked: 'Review again', cancelled: 'Stopped',
};
const activeStates = new Set<RecipeBatchItemState>(['queued', 'running', 'awaiting_approval', 'awaiting_peer']);
const date = (millis: number) => new Date(millis).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const errorCopy = (error: unknown) => classifyRpcError(error).code === 'unknown_method'
  ? 'Update your Recued server to run recipes on selected files.' : humanizeRpcError(error);

export const createFileRecipeBatchDialog = (doc: Document, callers?: FileRecipeBatchCallers, previewFile?: FilePreviewCallers) => {
  let editor: { controller: AbortController; current: () => boolean } | undefined;
  const dispose = (): void => {
    const active = editor;
    editor = undefined;
    active?.controller.abort();
  };

  const open = (title: string, current: () => boolean) => {
    if (!callers || editor || !current()) return;
    const controller = new AbortController();
    editor = { controller, current };
    const ui = createFilePickerDialog<void>(doc, title, controller.signal);
    ui.body.classList.add('file-recipe-batch-body');
    const alert = doc.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.hidden = true;
    const report = (message: string): void => { alert.textContent = message; alert.hidden = message.length === 0; };
    const content = doc.createElement('div');
    ui.body.append(alert, content);
    const primary = doc.createElement('button');
    primary.type = 'button';
    primary.hidden = true;
    ui.show();
    ui.actions.append(primary);
    void ui.result.then(() => { if (editor?.controller === controller) editor = undefined; });
    return { ui, content, primary, report, live: () => ui.alive() && current() };
  };

  const openHistory = (current: () => boolean, id?: string): void => {
    if (!callers) return;
    const rpc = callers;
    const editor = open('File recipe batches', current);
    if (!editor) return;
    const { ui, content, primary, report, live } = editor;
    ui.cancel.textContent = 'Close';
    content.innerHTML = `<p role="status">Loading batches…</p>
      <label hidden>Batch <select></select></label>
      <div data-batch-results></div>`;
    const status = content.querySelector<HTMLElement>('[role=status]')!;
    const select = content.querySelector('select')!;
    const results = content.querySelector<HTMLElement>('[data-batch-results]')!;
    let batches: FileRecipeBatch[] = [];
    let selectedId = id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    let loading = false;
    let cannotLoad = false;
    let showing = '';
    const selected = () => batches.find(batch => batch.batch_id === selectedId);
    const paint = (): void => {
      const batch = selected();
      select.parentElement!.hidden = batches.length === 0;
      const options = batches.map(b =>
        `<option value="${e(b.batch_id)}">${e(b.recipe_name)} · ${e(date(b.created_at))}</option>`).join('');
      if (select.innerHTML !== options) select.innerHTML = options;
      select.value = selectedId ?? '';
      status.textContent = !batches.length && !cannotLoad ? 'No file recipe batches yet.' : '';
      const next = batch ? `<ul aria-label="File results">${batch.items.map((item, index) => `
        <li><strong>${e(item.filename)}</strong>
          <span>Saved ${e(date(item.saved_at))} · ${e(labels[item.state])}</span>
          ${item.detail ? `<p>${e(item.detail)}</p>` : ''}
          ${item.run_id ? `<a data-result-focus="run-${index}" href="${e(serializeShellRoute('logs', item.run_id))}">View run</a>` : ''}
          ${previewFile && item.outputs?.length ? item.outputs.map((output, outputIndex) =>
            `<button type="button" data-result-focus="output-${index}-${outputIndex}" data-output-item="${index}" data-output-index="${outputIndex}">Open ${e(output.filename)}</button>`).join('') : ''}
        </li>`).join('')}</ul>` : '';
      if (showing !== next) {
        const active = doc.activeElement;
        const focus = results.contains(active) ? active?.getAttribute('data-result-focus') : null;
        results.innerHTML = next;
        showing = next;
        if (focus) results.querySelector<HTMLElement>(`[data-result-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
      }
      primary.hidden = !cannotLoad && !batch?.items.some(item => item.state === 'queued');
      primary.disabled = pending || loading;
      primary.textContent = cannotLoad ? 'Reload batches' : 'Stop queued files';
    };
    const load = async (): Promise<void> => {
      if (!live() || pending || loading) return;
      loading = true;
      primary.disabled = true;
      clearTimeout(timer);
      try {
        const result = await rpc.list(selectedId ? { include_batch_id: selectedId } : {});
        if (!live()) return;
        batches = result.batches;
        if (!selected()) selectedId = batches[0]?.batch_id;
        cannotLoad = false;
        report('');
        if (batches.some(batch => batch.items.some(item => activeStates.has(item.state)))) timer = setTimeout(() => void load(), 2000);
      } catch (error) {
        if (!live()) return;
        cannotLoad = true;
        report(errorCopy(error));
      } finally {
        loading = false;
        if (live()) paint();
      }
    };
    select.addEventListener('change', () => { selectedId = select.value; paint(); });
    results.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-output-item]');
      if (!button || !previewFile) return;
      const file = selected()?.items[Number(button.dataset.outputItem)]?.outputs?.[Number(button.dataset.outputIndex)];
      if (file) void openFilePreview(doc, {
        record_id: file.file_id, filename: file.filename, selection_revision: file.selection_revision,
      }, previewFile, ui.signal);
    });
    primary.addEventListener('click', async () => {
      if (cannotLoad) { void load(); return; }
      if (pending || loading || !selectedId) return;
      pending = true;
      primary.disabled = true;
      clearTimeout(timer);
      try {
        const batch = await rpc.stop({ batch_id: selectedId });
        if (!live()) return;
        batches = batches.map(existing => existing.batch_id === batch.batch_id ? batch : existing);
        report('');
      } catch (error) {
        if (live()) report(errorCopy(error));
      } finally {
        pending = false;
        if (live()) {
          paint();
          if (batches.some(batch => batch.items.some(item => activeStates.has(item.state)))) timer = setTimeout(() => void load(), 1000);
        }
      }
    });
    ui.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    void load();
  };

  return {
    dispose,
    sync() { if (editor && !editor.current()) dispose(); },
    openHistory,
    openReview(files: FileAttachmentSelection[], current: () => boolean) {
      if (!callers) return;
      const rpc = callers;
      const editor = open('Run recipe on selected files', current);
      if (!editor) return;
      const { ui, content, primary, report, live } = editor;
      const file_ids = files.map(file => file.file_id);
      let review: FileRecipeBatchPreview | undefined;
      let request: FileRecipeBatchStart | undefined;
      let needsReview = true;
      let busy = false;
      const chosenRecipe = () => {
        const id = content.querySelector<HTMLSelectElement>('[data-recipe]')?.value;
        return review?.recipes.find(item => item.recipe_id === id);
      };
      const controls = (): void => {
        const recipe = chosenRecipe();
        primary.hidden = !needsReview && !recipe;
        primary.disabled = busy || Boolean(!needsReview && recipe?.missing_saved_settings.length);
        primary.textContent = busy ? 'Working…' : needsReview ? 'Review again' : request ? 'Check batch start' : 'Start batch';
        ui.cancel.disabled = busy && request !== undefined;
        content.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')
          .forEach(input => { input.disabled = busy || request !== undefined || needsReview; });
      };
      const showSettings = (): void => {
        const recipe = chosenRecipe();
        const settings = content.querySelector<HTMLElement>('[data-shared-settings]');
        if (settings) settings.innerHTML = !recipe ? '' : `
          ${recipe.settings.length ? '<h3>Settings for every file</h3>' : ''}
          ${recipe.settings.map(setting => renderVariableWidget(toWidgetShape(setting.key, setting.hint, setting.value),
            { idPrefix: 'file-recipe-setting' })).join('')}
          ${recipe.missing_saved_settings.length ? `<p>Set up this recipe before running it on files. Missing ${e(recipe.missing_saved_settings.join(', '))}.</p>` : ''}`;
        controls();
      };
      const load = async (): Promise<void> => {
        busy = true;
        report('');
        content.innerHTML = '<p role="status">Checking selected files…</p>';
        controls();
        try {
          const result = await rpc.preview({ file_ids });
          if (!live()) return;
          review = result;
          needsReview = false;
          content.innerHTML = `
            ${result.recipes.length ? `<label>Recipe <select data-recipe>${result.recipes.map(recipe =>
              `<option value="${e(recipe.recipe_id)}">${e(recipe.name)}</option>`).join('')}</select></label>
              <div data-shared-settings></div>`
              : '<p>No installed recipe accepts this selection. Choose files for an installed recipe with one file input.</p>'}
            <h3>${result.files.length} saved file${result.files.length === 1 ? '' : 's'}</h3>
            ${result.recipes.length ? '<p>Each file starts its own run.</p>' : ''}
            <ul aria-label="Reviewed file versions">${result.files.map(file =>
              `<li><strong>${e(file.filename)}</strong><span>Saved ${e(date(file.saved_at))}</span></li>`).join('')}</ul>`;
        } catch (error) {
          if (live()) { content.replaceChildren(); report(errorCopy(error)); }
        } finally {
          busy = false;
          if (live()) showSettings();
        }
      };
      content.addEventListener('change', event => {
        if ((event.target as HTMLElement).matches('[data-recipe]')) { report(''); showSettings(); }
      });
      primary.addEventListener('click', async () => {
        if (busy) return;
        if (needsReview) { void load(); return; }
        const recipe = chosenRecipe();
        if (!review || !recipe || recipe.missing_saved_settings.length) return;
        if (!request) {
          const inputs = Array.from(content.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-var-key]'));
          // An emptied number is asked for, also an optional one that had a value: left out, every file would
          // run with that value, and the box shows none.
          const unanswered = unansweredSetting(
            Object.fromEntries(recipe.settings.map(({ key, hint, value }) =>
              [key, value === undefined ? hint : { ...hint, optional: false }])),
            Object.fromEntries(inputs.map(input => [input.dataset.varKey!, readWidgetValue(input)])),
            content,
          );
          if (unanswered !== null) { report(unanswered.text); return; }
          const settings = Object.fromEntries(inputs
            .flatMap(input => {
              if (input.value === '' && (input.type === 'number' || input.tagName === 'SELECT')) return [];
              const key = input.dataset.varKey!;
              const initial = recipe.settings.find(setting => setting.key === key)?.value;
              const value = readWidgetValue(input) as FileRecipeBatchSettingValue;
              return initial === value || (initial === undefined && value === '') ? [] : [[key, value]];
            }));
          request = {
            request_id: doc.defaultView!.crypto.randomUUID(), file_ids, settings,
            recipe_id: recipe.recipe_id, recipe_revision: recipe.revision, selection_revision: review.selection_revision,
          };
        }
        busy = true;
        report('');
        controls();
        try {
          const batch = await rpc.start(request);
          if (!live()) return;
          dispose();
          openHistory(current, batch.batch_id);
        } catch (error) {
          if (!live()) return;
          const { code } = classifyRpcError(error);
          if (code === 'file_recipe_batch_changed') { needsReview = true; request = undefined; }
          else if (code === 'bad_request' || code === 'batch_busy') request = undefined;
          report(errorCopy(error));
        } finally {
          busy = false;
          if (live()) controls();
        }
      });
      void load();
    },
  };
};

export const FILE_RECIPE_BATCH_STYLES = `
.file-recipe-batch-body :is(h3,ul) { margin-block:12px; }
.file-recipe-batch-body ul { list-style:none; padding:0; }
.file-recipe-batch-body li { display:grid; gap:4px; border-top:1px solid var(--border); padding:8px 0; }
.file-recipe-batch-body li :is(a,button) { justify-self:start; margin:0; }
.file-recipe-batch-body li span { color:var(--muted); }
.file-recipe-batch-body :is(.var-row,[data-batch-results]) { margin-top:12px; }
.file-recipe-batch-body input:not([type=checkbox]) { width:100%; box-sizing:border-box; min-width:0; padding:8px; }
.file-recipe-batch-body [role=alert] { color:var(--danger); }
`;
