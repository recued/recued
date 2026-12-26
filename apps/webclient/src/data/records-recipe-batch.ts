import {
  RECORDS_RECIPE_BATCH_MAX, type RecipeBatchItemState, type RecordsRecipeBatch,
  type RecordsRecipeBatchListRequest, type RecordsRecipeBatchPreview, type RecordsRecipeBatchPreviewRequest,
  type RecordsRecipeBatchScope, type RecordsRecipeBatchStart, type RecordsRecipeBatchRetry,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export interface RecordsRecipeBatchCallers {
  list(args: RecordsRecipeBatchListRequest): Promise<{ batches: RecordsRecipeBatch[] }>;
  preview(args: RecordsRecipeBatchPreviewRequest): Promise<RecordsRecipeBatchPreview>;
  start(args: RecordsRecipeBatchStart): Promise<RecordsRecipeBatch>;
  retry(args: RecordsRecipeBatchRetry): Promise<RecordsRecipeBatch>;
  stop(args: { batch_id: string }): Promise<RecordsRecipeBatch>;
}

export const RECORDS_RECIPE_BATCH_PREFIX = 'records-recipe-batch-';
export const RECORDS_RECIPE_BATCH_FOCUS = 'data-records-recipe-batch-focus';
const ITEM_ID = 'data-records-recipe-batch-id';
const BATCH_ID = 'data-records-recipe-batch-key';

const label: Record<RecipeBatchItemState, string> = {
  queued: 'Queued', running: 'Running', awaiting_approval: 'Waiting for approval',
  awaiting_peer: 'Waiting for a reply', succeeded: 'Completed', retryable: 'Could not start',
  failed: 'Failed', needs_review: 'Outcome needs review', blocked: 'Review again', cancelled: 'Stopped',
};
const active = (state: RecipeBatchItemState): boolean =>
  state === 'queued' || state === 'running' || state === 'awaiting_approval' || state === 'awaiting_peer';
const button = (action: string, caption: string, key = action, disabled = false, attrs = '') =>
  `<button type="button" data-action="${RECORDS_RECIPE_BATCH_PREFIX}${action}" ${RECORDS_RECIPE_BATCH_FOCUS}="${e(key)}"${disabled ? ' disabled' : ''}${attrs}>${e(caption)}</button>`;

export interface RecordsRecipeBatchView {
  html: string;
  selecting: boolean;
  selected: ReadonlySet<string>;
  locked: boolean;
}

export const renderRecordsRecipeBatchCheckbox = (id: string, view: RecordsRecipeBatchView): string =>
  `<input type="checkbox" data-action="${RECORDS_RECIPE_BATCH_PREFIX}pick" ${ITEM_ID}="${e(id)}"
    ${RECORDS_RECIPE_BATCH_FOCUS}="${e(`pick-${id}`)}" aria-label="${e(`Select record ${id}`)}"
    ${view.selected.has(id) ? 'checked' : ''}${view.locked || (!view.selected.has(id) && view.selected.size >= RECORDS_RECIPE_BATCH_MAX) ? ' disabled' : ''}>`;

export const focusRecordsRecipeBatchControl = (root: ParentNode, key: string | null | undefined, reveal = false): void => {
  if (key == null) return;
  const target = Array.from(root.querySelectorAll?.<HTMLElement>(`[${RECORDS_RECIPE_BATCH_FOCUS}]`) ?? [])
    .find(node => node.getAttribute(RECORDS_RECIPE_BATCH_FOCUS) === key && !node.hasAttribute('disabled'));
  target?.focus({ preventScroll: true });
  if (!reveal || !target) return;
  const area = key === 'review' ? target.closest?.('.records-batch-selection')
    : key === 'start' ? target.closest?.('.records-batch-review-decision') : null;
  area?.scrollIntoView?.({ block: 'nearest' });
  target.scrollIntoView?.({ block: key === 'review-heading' ? 'start' : 'nearest' });
};

export const createRecordsRecipeBatchPanel = (options: {
  callers?: RecordsRecipeBatchCallers;
  window?: Window | null;
  hasRecord(id: string): boolean;
  paint(focus?: string): void;
  edit?: { available(scope: RecordsRecipeBatchScope): boolean; open(scope: RecordsRecipeBatchScope, ids: string[]): void };
}) => {
  const { callers } = options;
  let scope: RecordsRecipeBatchScope | null = null;
  let scopeKey = '';
  let available = false;
  let unsupported = false;
  let selecting = false;
  const selected = new Set<string>();
  let recovery: { batchId: string; recordId?: string } | null = null;
  let preview: RecordsRecipeBatchPreview | null = null;
  let recipeId = '';
  let request: RecordsRecipeBatchStart | null = null;
  let busy = false;
  let error = '';
  let historyError = '';
  let history: RecordsRecipeBatch[] = [];
  let historyOpen = false;
  let batchId: string | null = null;
  let loadingScope: RecordsRecipeBatchScope | null = null;
  let generation = 0;
  let timer: number | undefined;
  const paint = options.paint;

  const clearSelection = (): void => {
    selecting = false;
    selected.clear();
    preview = request = null;
    recovery = null;
    recipeId = '';
    error = '';
  };

  const refresh = async (): Promise<void> => {
    if (!callers || scope === null || loadingScope === scope) return;
    const boundScope = scope;
    const revision = generation;
    loadingScope = boundScope;
    try {
      const { batches } = await callers.list({ ...boundScope, ...(batchId ? { include_batch_id: batchId } : {}) });
      if (scope !== boundScope || revision !== generation) return;
      const changed = !available || historyError !== '' || JSON.stringify(batches) !== JSON.stringify(history);
      available = true;
      historyError = '';
      history = batches;
      if (changed) paint();
    } catch (cause) {
      if (scope !== boundScope || revision !== generation) return;
      const { code } = classifyRpcError(cause);
      if (code === 'unknown_method' || code === 'not_configured') {
        unsupported = true;
        return;
      }
      if (!available || historyError) return;
      historyError = 'Could not refresh batch history.';
      paint();
    } finally {
      if (loadingScope === boundScope) loadingScope = null;
    }
  };

  const sync = (nextScope: RecordsRecipeBatchScope | null): void => {
    const nextKey = nextScope ? JSON.stringify([nextScope.owner.publisher, nextScope.owner.pack_slug, nextScope.entity]) : '';
    if (nextKey === scopeKey) return;
    if (timer !== undefined) options.window?.clearInterval(timer);
    timer = undefined;
    scope = nextScope;
    scopeKey = nextKey;
    available = busy = historyOpen = false;
    unsupported = false;
    history = [];
    historyError = '';
    batchId = null;
    clearSelection();
    if (!callers || !scope) return;
    void refresh();
    timer = options.window?.setInterval(() => {
      if (!unsupported && (!available || historyOpen || history.some(batch => batch.items.some(item => active(item.state))))) void refresh();
    }, 1_500);
  };

  const keep = (batch: RecordsRecipeBatch): void => {
    generation++;
    history = [batch, ...history.filter(row => row.batch_id !== batch.batch_id)];
    batchId = batch.batch_id;
    historyOpen = true;
  };

  const review = async (preferred?: string): Promise<void> => {
    if (!callers || scope === null || (!recovery && selected.size === 0)) return;
    const boundScope = scope;
    const input: RecordsRecipeBatchPreviewRequest = recovery
      ? recovery.recordId === undefined ? { ...boundScope, source_batch_id: recovery.batchId }
        : { ...boundScope, source_batch_id: recovery.batchId, record_ids: [recovery.recordId] }
      : { ...boundScope, record_ids: [...selected] };
    busy = true;
    error = '';
    paint();
    try {
      const next = await callers.preview(input);
      if (scope !== boundScope) return;
      if (recovery && next.source_batch_id !== recovery.batchId)
        throw new Error('The server could not verify the original batch for this review.');
      preview = next;
      const runnable = next.recipes.filter(choice => choice.missing_settings.length === 0);
      recipeId = runnable.some(choice => choice.recipe_id === preferred) ? preferred!
        : runnable.length === 1 ? runnable[0]!.recipe_id : '';
    } catch (cause) {
      if (scope === boundScope) error = humanizeRpcError(cause);
    } finally {
      if (scope === boundScope) {
        busy = false;
        paint(preview ? 'review-heading' : 'review');
      }
    }
  };

  const start = async (): Promise<void> => {
    if (!callers || scope === null || !preview) return;
    const boundScope = scope;
    const recipe = preview.recipes.find(choice => choice.recipe_id === recipeId);
    if (!recipe || recipe.missing_settings.length > 0) return;
    request ??= {
      ...boundScope, record_ids: preview.records.map(row => row.id),
      ...(preview.source_batch_id ? { source_batch_id: preview.source_batch_id } : {}),
      request_id: crypto.randomUUID(), selection_revision: preview.selection_revision,
      recipe_id: recipe.recipe_id, recipe_revision: recipe.revision,
    };
    busy = true;
    error = '';
    paint();
    try {
      const batch = await callers.start(request);
      if (scope !== boundScope) return;
      clearSelection();
      keep(batch);
      if (batch.source_batch_id) void refresh();
    } catch (cause) {
      if (scope !== boundScope) return;
      if (classifyRpcError(cause).code === 'records_recipe_batch_changed') preview = request = null;
      error = humanizeRpcError(cause);
    } finally {
      if (scope === boundScope) {
        busy = false;
        paint(error ? (preview ? 'start' : 'review') : 'history');
      }
    }
  };

  const update = async (call: () => Promise<RecordsRecipeBatch>): Promise<void> => {
    const boundScope = scope;
    busy = true;
    error = '';
    paint();
    try {
      const batch = await call();
      if (scope === boundScope) keep(batch);
    } catch (cause) {
      if (scope === boundScope) error = humanizeRpcError(cause);
    } finally {
      if (scope === boundScope) {
        busy = false;
        paint('history');
      }
    }
  };

  const click = (action: string, target: HTMLElement): void => {
    if (!scope || busy) return;
    const editable = options.edit?.available(scope) === true;
    if (!available && !editable) return;
    const id = target.getAttribute(ITEM_ID);
    if (action === 'select') {
      selecting = true;
      paint('selection');
      return;
    }
    if (action === 'pick') {
      if (!selecting || preview || id === null || !options.hasRecord(id)) return;
      if (selected.has(id)) selected.delete(id);
      else if (selected.size < RECORDS_RECIPE_BATCH_MAX) selected.add(id);
      paint(`pick-${id}`);
      return;
    }
    if (action === 'edit-field') {
      if (editable && selecting && selected.size > 0 && !preview && !recovery) {
        options.edit?.open(scope, [...selected]);
      }
      return;
    }
    if (action === 'cancel') {
      const returnToBatch = recovery !== null;
      clearSelection();
      paint(returnToBatch ? 'history' : 'select');
      return;
    }
    if (!callers || !available) return;
    const targetBatchId = target.getAttribute(BATCH_ID);
    const batch = history.find(row => row.batch_id === targetBatchId);
    const row = batch?.items.find(item => item.record_id === id);
    switch (action) {
      case 'review':
        void review();
        break;
      case 'start':
        void start();
        break;
      case 'history':
        historyOpen = !historyOpen;
        paint('history');
        if (historyOpen) void refresh();
        break;
      case 'show':
        if (batch) {
          batchId = batch.batch_id;
          paint(`batch-${batch.batch_id}`);
        } else if (targetBatchId) {
          const boundScope = scope;
          void update(async () => {
            const { batches } = await callers.list({ ...boundScope, include_batch_id: targetBatchId });
            const linked = batches.find(row => row.batch_id === targetBatchId);
            if (!linked) throw new Error('This linked batch could not be read.');
            return linked;
          });
        }
        break;
      case 'retry':
        if (!batch || row?.state !== 'retryable' || row.successor_batch_id) return;
        void update(() => callers.retry({ batch_id: batch.batch_id, record_id: row.record_id, expected_attempt: row.attempt }));
        break;
      case 'stop':
        if (batch) void update(() => callers.stop({ batch_id: batch.batch_id }));
        break;
      case 'review-remaining':
        if (!batch?.remaining_count || selecting) return;
        clearSelection();
        selecting = true;
        recovery = { batchId: batch.batch_id };
        void review();
        break;
      case 'review-again':
        if (!batch || row?.state !== 'blocked' || row.successor_batch_id || selecting) return;
        clearSelection();
        selecting = true;
        if (batch.remaining_count === undefined) selected.add(row.record_id);
        else recovery = { batchId: batch.batch_id, recordId: row.record_id };
        void review(batch.recipe_id);
        break;
    }
  };

  const renderHistory = (): string => {
    if (!history.length && !historyOpen) return '';
    const toggle = button('history', 'Recipe batches', 'history', busy, ` aria-expanded="${historyOpen}"`);
    if (!historyOpen) return toggle;
    const batch = history.find(row => row.batch_id === batchId) ?? history[0];
    const batches = history.map(entry => button('show', `${entry.recipe_name} · ${formatClientDateTime(entry.created_at)}`,
      `batch-${entry.batch_id}`, busy, ` ${BATCH_ID}="${e(entry.batch_id)}" aria-pressed="${entry === batch}"`)).join('');
    const followUps = new Map<string, string>();
    for (const item of batch?.items ?? []) {
      if (item.successor_batch_id && !followUps.has(item.successor_batch_id)) followUps.set(item.successor_batch_id, item.record_id);
    }
    return `${toggle}<section aria-label="Recipe batch history">
      ${historyError ? `<p role="alert">${e(historyError)}</p>` : ''}
      ${!batch ? '<p>No recipe batches yet.</p>' : `
        <div class="records-batch-controls">${batches}</div>
        ${batch.remaining_count || batch.source_batch_id || followUps.size ? `<div class="records-batch-controls">
          ${batch.remaining_count ? button('review-remaining', 'Review remaining…', 'review-remaining', busy || selecting, ` ${BATCH_ID}="${e(batch.batch_id)}"`) : ''}
          ${batch.source_batch_id ? button('show', 'Open original batch', 'source-batch', busy, ` ${BATCH_ID}="${e(batch.source_batch_id)}"`) : ''}
          ${[...followUps].map(([id, record]) => button('show', followUps.size === 1 ? 'Open follow-up batch' : `Open follow-up for ${record}`,
            `successor-${id}`, busy, ` ${BATCH_ID}="${e(id)}"`)).join('')}
        </div>` : ''}
        <ul>${batch.items.map(item => {
          const attrs = ` ${BATCH_ID}="${e(batch.batch_id)}" ${ITEM_ID}="${e(item.record_id)}"`;
          if (item.successor_batch_id) return `<li><strong>${e(item.record_id)}</strong> · Included in follow-up batch</li>`;
          return `<li><strong>${e(item.record_id)}</strong> · ${e(label[item.state])}
            ${item.detail ? `<p>${e(item.detail)}</p>` : ''}
            ${item.run_id ? `<a href="${e(serializeShellRoute('logs', item.run_id))}" ${RECORDS_RECIPE_BATCH_FOCUS}="${e(`run-${item.run_id}`)}">View run</a>` : ''}
            ${item.state === 'retryable' ? button('retry', 'Retry start', `retry-${item.record_id}`, busy, attrs) : ''}
            ${item.state === 'blocked' ? button('review-again', 'Review again…', `review-${item.record_id}`, busy || selecting, attrs) : ''}</li>`;
        }).join('')}</ul>
        ${batch.items.some(item => item.state === 'queued') ? button('stop', 'Stop remaining', 'stop', busy, ` ${BATCH_ID}="${e(batch.batch_id)}"`) : ''}`}
    </section>`;
  };

  const renderReview = (review: RecordsRecipeBatchPreview, feedback: string): string => {
    const chosen = review.recipes.find(recipe => recipe.recipe_id === recipeId);
    return `<section class="records-batch-review" aria-labelledby="records-recipe-batch-review">
      <h4 id="records-recipe-batch-review" tabindex="-1" ${RECORDS_RECIPE_BATCH_FOCUS}="review-heading">${recovery ? 'Review remaining records' : 'Review selected records'}</h4>
      <ul class="records-batch-review-list" role="list" aria-label="Reviewed records">${review.records.map(row => `<li>
        <strong>${e(row.label)}</strong>
        ${row.label === row.id ? '' : `<span class="records-batch-record-id">${e(row.id)}</span>`}
        <span class="records-batch-record-revision">Revision ${row.revision}</span>
      </li>`).join('')}</ul>
      <div class="records-batch-review-actions" role="group" aria-label="Recipe and batch actions">
        <p id="records-batch-reviewed-count" class="records-batch-reviewed-count">${review.records.length} ${review.records.length === 1 ? 'record' : 'records'} reviewed</p>
        ${review.recipes.length === 0 ? '<p>No installed recipe accepts these records.</p>'
          : recovery ? `<p>${e(review.recipes[0]!.name)}</p>`
          : `<label>Recipe <select data-action="${RECORDS_RECIPE_BATCH_PREFIX}choice" ${RECORDS_RECIPE_BATCH_FOCUS}="choice"${busy ? ' disabled' : ''}>
            <option value="">Choose a recipe</option>
            ${review.recipes.map(recipe => `<option value="${e(recipe.recipe_id)}"${recipeId === recipe.recipe_id ? ' selected' : ''}
              ${recipe.missing_settings.length ? ' disabled' : ''}>${e(recipe.name)}${recipe.missing_settings.length ? ' · Needs settings' : ''}</option>`).join('')}
          </select></label>`}
        <div class="records-batch-review-decision">
          ${feedback}
          <div class="records-batch-controls">
            ${button('start', busy ? 'Starting…' : request ? 'Retry start' : recovery ? 'Start follow-up batch' : 'Start batch',
              'start', busy || !chosen || chosen.missing_settings.length > 0, ' aria-describedby="records-batch-reviewed-count"')}
            ${button('cancel', 'Cancel', 'cancel', busy)}
          </div>
        </div>
        ${review.recipes.filter(recipe => recipe.missing_settings.length).map(recipe => `<p class="records-batch-setup">
          <a href="${e(serializeShellRoute('recipes', recipe.recipe_id))}">${e(recipe.name)}</a>
          needs ${e(recipe.missing_settings.join(', '))}.</p>`).join('')}
      </div>
    </section>`;
  };

  const view = (canSelect: boolean): RecordsRecipeBatchView | undefined => {
    const editable = scope !== null && options.edit?.available(scope) === true;
    if (!available && !editable) return undefined;
    const feedback = error ? `<p class="records-batch-feedback" role="alert">${e(error)}</p>` : '';
    const selection = !selecting ? (canSelect ? button('select', editable ? 'Select records' : 'Select records for a recipe') : '')
      : preview ? renderReview(preview, feedback)
      : `<div class="records-batch-selection">
          ${feedback}
          <div class="records-batch-controls">
            ${recovery ? '' : `<span role="status" tabindex="-1" ${RECORDS_RECIPE_BATCH_FOCUS}="selection">${selected.size} selected${selected.size === RECORDS_RECIPE_BATCH_MAX ? ' · Batch limit reached' : ''}</span>`}
            ${editable && !recovery ? button('edit-field', 'Edit selected rows…', 'edit-field', selected.size === 0 || busy) : ''}
            ${available ? button('review', busy ? 'Checking records…' : recovery ? 'Refresh review' : 'Review recipe…', 'review', busy || (!recovery && selected.size === 0)) : ''}
            ${button('cancel', 'Cancel', 'cancel', busy)}
          </div>
        </div>`;
    const content = selection + (selecting ? '' : feedback) + renderHistory();
    return {
      selecting: selecting && !recovery && preview === null, selected, locked: busy,
      html: content ? `<section class="records-recipe-batch" aria-label="${editable ? 'Selected Records actions' : 'Run recipes on Records'}" aria-busy="${busy}">${content}</section>` : '',
    };
  };

  return {
    sync, click, view,
    choose(value: string): void {
      if (busy || !preview || value === recipeId) return;
      recipeId = preview.recipes.some(recipe => recipe.recipe_id === value && recipe.missing_settings.length === 0) ? value : '';
      request = null;
      paint('choice');
    },
    dispose: () => sync(null),
  };
};
