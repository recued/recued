import {
  recordFieldLabel,
  type LocalUpdateUndoResult,
  type RecordsChange,
  type RecordsChangeReview,
  type RecordsChangeReviewRequest,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { localUpdateUndoControl, type LocalUpdateUndoCallers } from '../approvals/local-update-undo.js';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface RecordsChangeReviewCallers {
  read(input: RecordsChangeReviewRequest): Promise<RecordsChangeReview>;
  undo: LocalUpdateUndoCallers;
}

const fieldValue = (value: unknown): string => {
  if (value === null || value === undefined) return 'Not set';
  if (value === '') return 'Empty text';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

interface RecordsChangeReviewOptions {
  signal: AbortSignal;
  heading: HTMLElement;
  focusLoading?: boolean;
  onUndoPending(pending: boolean): void;
  onUndone(): void;
}

export const mountRecordsChangeReview = (
  host: HTMLElement, change: RecordsChange, callers: RecordsChangeReviewCallers, options: RecordsChangeReviewOptions,
): void => {
  const doc = host.ownerDocument;
  host.classList.add('records-change-review');
  const message = doc.createElement('p');
  message.tabIndex = -1;
  const retry = doc.createElement('button');
  retry.textContent = 'Try again';
  retry.type = 'button';
  retry.hidden = true;
  host.replaceChildren(message, retry);

  let loading = false;
  const alive = () => !options.signal.aborted && host.isConnected;
  const observe = (result: LocalUpdateUndoResult | null): void => {
    if (alive() && result?.status === 'completed' && result.local_receipt) options.onUndone();
  };
  const show = (review: RecordsChangeReview): void => {
    const values = doc.createElement('table');
    values.setAttribute('role', 'table');
    values.setAttribute('aria-label', 'Changed values');
    values.innerHTML = `<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Field</th>
      <th scope="col" role="columnheader">Before</th><th scope="col" role="columnheader">After</th></tr></thead>
      <tbody role="rowgroup">${review.fields.map(diff => `<tr role="row"><th scope="row" role="rowheader">${e(recordFieldLabel(diff.field))}</th>
        <td role="cell"><span class="records-change-value-label" aria-hidden="true">Before</span>${e(fieldValue(diff.before))}</td>
        <td role="cell"><span class="records-change-value-label" aria-hidden="true">After</span>${e(fieldValue(diff.after))}</td></tr>`).join('')}</tbody>`;
    const ownedFocus = doc.activeElement === message || doc.activeElement === retry;
    host.replaceChildren(values);
    if ('unavailable' in review.undo) {
      const status = doc.createElement('p');
      status.textContent = review.undo.unavailable;
      host.append(status);
    } else {
      host.append(localUpdateUndoControl(doc, {
        get: async input => {
          const result = await callers.undo.get(input);
          observe(result);
          return result;
        },
        review: input => callers.undo.review(input),
        decide: async input => {
          options.onUndoPending(true);
          try {
            const result = await callers.undo.decide(input);
            observe(result);
            return result;
          } finally { options.onUndoPending(false); }
        },
      }, review.undo.receipt_id, review.undo.check_result === true));
    }
    if (ownedFocus) options.heading.focus({ preventScroll: true });
  };
  const load = async (focusMessage: boolean): Promise<void> => {
    if (loading || !alive()) return;
    loading = true;
    retry.hidden = true;
    message.setAttribute('role', 'status');
    message.textContent = 'Loading change…';
    if (focusMessage) message.focus({ preventScroll: true });
    try {
      const review = await callers.read({ owner: change.owner, event_id: change.event_id });
      if (!alive()) return;
      if (review.event_id !== change.event_id || review.revision !== change.revision
        || review.entity !== change.entity || review.id !== change.id) throw new Error('The server returned a different change.');
      show(review);
    } catch (error) {
      if (!alive()) return;
      message.setAttribute('role', 'alert');
      message.textContent = humanizeRpcError(error);
      retry.hidden = false;
    } finally { loading = false; }
  };
  retry.addEventListener('click', () => {
    if (!retry.hidden && host.contains(retry)) void load(doc.activeElement === retry);
  });
  void load(options.focusLoading === true);
};

export const openRecordsChangeReviewDialog = (
  doc: Document, change: RecordsChange, callers: RecordsChangeReviewCallers, signal: AbortSignal,
) => {
  const ui = createFilePickerDialog<void>(doc, 'Review change', signal);
  ui.cancel.textContent = 'Close';
  const heading = doc.createElement('h3');
  heading.tabIndex = -1;
  heading.textContent = `${recordFieldLabel(change.entity)} ${change.id}`;
  const content = doc.createElement('div');
  ui.body.append(heading, content);
  let pending = false;
  let undone = false;
  ui.show();
  mountRecordsChangeReview(content, change, callers, {
    signal: ui.signal, heading, focusLoading: true,
    onUndoPending: value => { pending = ui.cancel.disabled = value; },
    onUndone: () => { undone = true; },
  });
  return { pending: () => pending, result: ui.result.then(() => undone) };
};

export const RECORDS_CHANGE_REVIEW_STYLES = `
.records-change-review table { width:100%; border-collapse:collapse; table-layout:fixed; text-align:start; }
.records-change-review :is(th, td) { border-bottom:1px solid var(--border); text-align:start; padding:8px 4px; vertical-align:top; }
.records-change-review td { white-space:pre-wrap; overflow-wrap:anywhere; }
.records-change-review .records-change-value-label { display:none; }
.records-change-review [data-local-update-undo-preview] { max-height:none; overflow:visible; }
.records-change-review [role=alert] { color:var(--danger); }
`;
