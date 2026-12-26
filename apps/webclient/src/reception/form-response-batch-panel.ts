import {
  FORM_RESPONSE_BATCH_MAX, type Conn, type FormResponseBatch, type FormResponseBatchItemState,
  type FormResponseBatchPreview, type FormResponseBatchStart, type FormResponseListItem, type ServerRpcRegistry,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export type FormResponseBatchMethods = 'form_response.batch.list' | 'form_response.batch.preview'
  | 'form_response.batch.start' | 'form_response.batch.retry' | 'form_response.batch.stop';

const ACTION = 'data-response-batch-action';
const FOCUS = 'data-response-batch-focus';
export const BATCH_HISTORY = 'data-response-batch-history';

const STATE_LABELS: Record<FormResponseBatchItemState, string> = {
  queued: 'Queued', running: 'Running', awaiting_approval: 'Waiting for approval', awaiting_peer: 'Waiting for a reply',
  succeeded: 'Completed', retryable: 'Could not start', failed: 'Failed', needs_review: 'Outcome needs review',
  blocked: 'Review needed', cancelled: 'Stopped',
};
const active = (state: FormResponseBatchItemState) =>
  state === 'queued' || state === 'running' || state === 'awaiting_approval' || state === 'awaiting_peer';

const button = (action: string, label: string, key = action, disabled = false, id?: string): string =>
  `<button type="button" ${ACTION}="${action}" ${FOCUS}="${e(key)}"${id ? ` data-response-batch-id="${e(id)}"` : ''}${disabled ? ' aria-disabled="true"' : ''}>${e(label)}</button>`;

export const createFormResponseBatchPanel = (opts: {
  conn: Conn<Pick<ServerRpcRegistry, FormResponseBatchMethods>>;
  window?: Window | null;
  currentRows(): readonly FormResponseListItem[];
  responseLabel(row: FormResponseListItem): string;
  openResponse(id: string): void;
  repaint(scope: 'all' | 'history', focus?: string): void;
}) => {
  let supported = false;
  let disposed = false;
  let editing = false;
  let historyOpen = false;
  let busy = false;
  let historyReading = false;
  let loadEpoch = 0;
  let timer: number | undefined;
  let preview: FormResponseBatchPreview | null = null;
  let recipeId = '';
  let request: FormResponseBatchStart | null = null;
  let error = '';
  let historyError = '';
  let history: FormResponseBatch[] = [];
  let batchId: string | null = null;
  const selected = new Map<string, FormResponseListItem>();
  const selectionIds = () => [...selected.keys()];
  const currentBatch = () => history.find(batch => batch.batch_id === batchId) ?? history[0];

  const refresh = async (): Promise<void> => {
    if (disposed || historyReading) return;
    historyReading = true;
    const epoch = loadEpoch;
    try {
      const { batches } = await opts.conn('form_response.batch.list', undefined);
      if (disposed || epoch !== loadEpoch) return;
      const first = !supported;
      const different = JSON.stringify(history) !== JSON.stringify(batches);
      const hadError = !!historyError;
      const toolbarChanged = (history.length === 0) !== (batches.length === 0);
      supported = true;
      history = batches;
      historyError = '';
      if (first || different || hadError) opts.repaint(first || toolbarChanged ? 'all' : 'history');
    } catch (err) {
      if (disposed || epoch !== loadEpoch) return;
      const { code } = classifyRpcError(err);
      if (supported && code !== 'unknown_method' && code !== 'not_configured' && !historyError) {
        historyError = 'Could not refresh batch progress.';
        opts.repaint('history');
      }
    } finally {
      historyReading = false;
    }
  };
  const keep = (batch: FormResponseBatch): void => {
    loadEpoch++;
    history = [batch, ...history.filter(row => row.batch_id !== batch.batch_id)];
    batchId = batch.batch_id;
    historyOpen = true;
    historyError = '';
  };
  const resetSelection = (): void => {
    editing = false;
    selected.clear();
    preview = request = null;
    recipeId = error = '';
  };
  const review = async (): Promise<void> => {
    busy = true;
    error = '';
    opts.repaint('all', 'review');
    try {
      preview = await opts.conn('form_response.batch.preview', { submission_ids: selectionIds() });
      if (disposed) return;
      recipeId = preview.recipes.find(recipe => recipe.missing_settings.length === 0)?.recipe_id ?? '';
    } catch (err) {
      error = classifyRpcError(err).copy || 'Could not review the selected responses.';
    } finally {
      busy = false;
      if (!disposed) opts.repaint('all', preview ? (recipeId ? 'recipe' : 'edit-selection') : 'review');
    }
  };
  const start = async (): Promise<void> => {
    const choice = preview?.recipes.find(recipe => recipe.recipe_id === recipeId && recipe.missing_settings.length === 0);
    if (!preview || !choice) return;
    const reviewed = request ??= {
      request_id: crypto.randomUUID(), submission_ids: selectionIds(),
      selection_revision: preview.selection_revision, recipe_id: choice.recipe_id, recipe_revision: choice.revision,
    };
    busy = true;
    error = '';
    opts.repaint('all', 'start');
    try {
      const batch = await opts.conn('form_response.batch.start', reviewed);
      if (disposed) return;
      keep(batch);
      resetSelection();
    } catch (err) {
      const { code, copy, connectionCaused } = classifyRpcError(err);
      error = copy || 'Could not confirm the batch start.';
      // A changed review needs a new preview. A lost response keeps its request ID.
      if (code === 'form_response_batch_changed') {
        preview = request = null;
        recipeId = '';
      } else if (connectionCaused && !disposed) {
        try {
          const { batches } = await opts.conn('form_response.batch.list', undefined);
          const accepted = batches.find(batch => batch.batch_id === reviewed.request_id);
          if (accepted && !disposed) {
            keep(accepted);
            resetSelection();
          }
        } catch { /* A repeat start still uses the same request ID. */ }
      }
    } finally {
      busy = false;
      if (!disposed) opts.repaint('all', editing ? (preview ? 'start' : 'review') : 'batch-progress');
    }
  };
  const mutate = async (action: 'retry' | 'stop', batch: FormResponseBatch, submissionId?: string): Promise<void> => {
    const item = batch.items.find(row => row.submission_id === submissionId && row.state === 'retryable');
    if (action === 'retry' && !item) return;
    busy = true;
    historyError = '';
    opts.repaint('history');
    try {
      const result = item
        ? await opts.conn('form_response.batch.retry', { batch_id: batch.batch_id, submission_id: item.submission_id, expected_attempt: item.attempt })
        : await opts.conn('form_response.batch.stop', { batch_id: batch.batch_id });
      if (!disposed) keep(result);
    } catch (err) {
      historyError = classifyRpcError(err).copy || 'Could not update the batch.';
    } finally {
      busy = false;
      if (!disposed) opts.repaint('history', 'batch-progress');
    }
  };

  return {
    mount() {
      void refresh();
      if (opts.window) timer = opts.window.setInterval(() => {
        if (historyOpen || history.some(batch => batch.items.some(item => active(item.state)))) void refresh();
      }, 2_000);
    },
    dispose() { disposed = true; if (timer !== undefined) opts.window?.clearInterval(timer); },
    selecting: () => editing,
    toolbar(hasResponses: boolean): string {
      if (!supported) return '';
      const notice = error ? `<p role="alert">${e(error)}</p>` : '';
      const recent = history.length
        ? `<button type="button" ${ACTION}="history" ${FOCUS}="history" aria-expanded="${historyOpen}">Recent batches</button>` : '';
      if (!editing) {
        const select = hasResponses ? button('select', 'Select responses', 'select', busy) : '';
        return select || recent ? `<div class="reception-batch-controls">${select}${recent}</div>` : '';
      }
      if (!preview) return `<div class="reception-batch-controls">
        ${button('review', selected.size ? `Review batch (${selected.size})` : 'Review batch', 'review', busy || selected.size === 0)}
        ${button('cancel-selection', 'Cancel selection', 'cancel-selection', busy)}
      </div><p>Choose responses from one form.</p>${notice}`;
      const choices = preview.recipes.map(recipe =>
        `<option value="${e(recipe.recipe_id)}"${recipeId === recipe.recipe_id ? ' selected' : ''}${recipe.missing_settings.length ? ' disabled' : ''}>
          ${e(recipe.name)}${recipe.missing_settings.length ? ` · Set ${e(recipe.missing_settings.join(', '))} in Recipes` : ''}
        </option>`).join('');
      return `<section class="reception-batch-panel" aria-label="Review response batch">
        <h3>Review ${selected.size} ${selected.size === 1 ? 'response' : 'responses'}</h3>
        ${choices ? `<label>Recipe <select ${ACTION}="recipe" ${FOCUS}="recipe"${busy || request ? ' disabled' : ''}>
          <option value=""${recipeId === '' ? ' selected' : ''}>Choose a recipe</option>${choices}</select></label>
          <p>Each response uses the recipe’s saved settings and its usual approvals.</p>`
          : '<p>No installed recipe matches every selected response.</p>'}
        ${notice}<div class="reception-batch-controls">
          ${button('start', busy ? 'Starting…' : request ? 'Retry batch start' : 'Run batch', 'start', busy || !recipeId)}
          ${button('edit-selection', 'Back to selection', 'edit-selection', busy)}
        </div>
      </section>`;
    },
    row(response: FormResponseListItem): string {
      if (!editing) return '';
      const checked = selected.has(response.submission_id);
      const form = selected.values().next().value?.form_definition_id;
      const disabled = busy || preview !== null || (!checked && ((form && form !== response.form_definition_id)
        || selected.size >= FORM_RESPONSE_BATCH_MAX));
      return `<input type="checkbox" ${ACTION}="response" ${FOCUS}="${e(`select-${response.submission_id}`)}"
        value="${e(response.submission_id)}" aria-label="${e(`Select ${opts.responseLabel(response)}`)}"
        ${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>`;
    },
    history(): string {
      const batch = currentBatch();
      if (!historyOpen || !batch) return '';
      const responseNames = new Map(opts.currentRows().map(row => [row.submission_id, opts.responseLabel(row)]));
      const options = history.map(row => `<option value="${e(row.batch_id)}"${row.batch_id === batch.batch_id ? ' selected' : ''}>
        ${e(row.recipe_name)} · ${e(formatClientDateTime(row.created_at))}</option>`).join('');
      return `<section class="reception-batch-panel" aria-label="Response batch progress">
        <h3 tabindex="-1" ${FOCUS}="batch-progress">Batch progress</h3>
        <label>Batch <select ${ACTION}="batch" ${FOCUS}="batch"${busy ? ' disabled' : ''}>${options}</select></label>
        ${historyError ? `<p role="alert">${e(historyError)}</p>` : ''}
        <ul class="reception-batch-results">${batch.items.map(item => {
          const label = responseNames.get(item.submission_id) ?? item.submission_id;
          return `<li>${button('open-response', label, `open-${item.submission_id}`, busy, item.submission_id)}
            <span>${STATE_LABELS[item.state]}</span>
            ${item.state === 'awaiting_approval' ? '<a href="#approvals">Open approvals</a>' : ''}
            ${item.run_id ? `<a ${FOCUS}="${e(`run-${item.submission_id}`)}" href="${e(serializeShellRoute('logs', item.run_id))}">View run</a>` : ''}
            ${item.state === 'retryable' ? button('retry', 'Retry response', `retry-${item.submission_id}`, busy, item.submission_id) : ''}
            ${item.detail ? `<small>${e(item.detail)}</small>` : ''}</li>`;
        }).join('')}</ul>
        ${batch.items.some(item => item.state === 'queued') ? button('stop', 'Stop queued responses', 'stop', busy) : ''}
      </section>`;
    },
    captureFocus(root: HTMLElement): string | undefined {
      const element = root.ownerDocument?.activeElement;
      return element && root.contains?.(element) ? element.getAttribute(FOCUS) ?? undefined : undefined;
    },
    restoreFocus(root: HTMLElement, key?: string): void {
      if (key) Array.from(root.querySelectorAll?.<HTMLElement>(`[${FOCUS}]`) ?? [])
        .find(element => element.getAttribute(FOCUS) === key)?.focus({ preventScroll: true });
    },
    click(target: HTMLElement): boolean {
      const element = target.closest?.<HTMLElement>(`button[${ACTION}]`);
      if (!element) return false;
      if (busy || element.getAttribute('aria-disabled') === 'true') return true;
      const id = element.getAttribute('data-response-batch-id') ?? '';
      const batch = currentBatch();
      switch (element.getAttribute(ACTION)) {
        case 'select': editing = true; opts.repaint('all', 'cancel-selection'); break;
        case 'cancel-selection': resetSelection(); opts.repaint('all', 'select'); break;
        case 'edit-selection': preview = request = null; recipeId = error = ''; opts.repaint('all', 'review'); break;
        case 'review': if (selected.size) void review(); break;
        case 'start': void start(); break;
        case 'history':
          historyOpen = !historyOpen;
          opts.repaint('all', historyOpen ? 'batch-progress' : 'history');
          if (historyOpen) void refresh();
          break;
        case 'open-response': if (id) opts.openResponse(id); break;
        case 'retry': if (batch) void mutate('retry', batch, id); break;
        case 'stop': if (batch) void mutate('stop', batch); break;
      }
      return true;
    },
    change(target: HTMLInputElement | HTMLSelectElement): void {
      if (busy) return;
      const action = target.getAttribute(ACTION);
      if (action === 'response' && editing && !preview) {
        const row = opts.currentRows().find(response => response.submission_id === target.value);
        if (!row || !('checked' in target)) return;
        if (!target.checked) selected.delete(row.submission_id);
        else if (selected.size < FORM_RESPONSE_BATCH_MAX && [...selected.values()].every(value => value.form_definition_id === row.form_definition_id))
          selected.set(row.submission_id, row);
        opts.repaint('all', `select-${row.submission_id}`);
      } else if (action === 'recipe' && preview && !request) {
        recipeId = target.value;
        opts.repaint('all', 'recipe');
      } else if (action === 'batch') {
        batchId = target.value;
        opts.repaint('history', 'batch');
      }
    },
  };
};
