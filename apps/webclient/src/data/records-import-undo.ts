import type {
  RecordsImportUndoResult, RecordsImportUndoReview, RecordsImportUndoRow, RecordsImportUndoSummary, RecordsImportUndoTarget, RecordsPackRef,
} from '@recued/contracts';
import { e, formatClientDateTime, counted } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const RECORDS_IMPORT_UNDO = 'records-import-undo';
export interface RecordsImportUndoCallers {
  latest(input: { owner: RecordsPackRef; run_id?: string }): Promise<RecordsImportUndoSummary | null>;
  review(input: RecordsImportUndoTarget & { offset?: number }): Promise<RecordsImportUndoReview>;
  apply(input: RecordsImportUndoTarget & { revision: string }): Promise<RecordsImportUndoSummary>;
}

const outcome = (result: RecordsImportUndoResult, applied: boolean): string => applied
  ? `${result.restored} restored · ${result.removed} removed · ${result.kept} kept`
  : `${result.restored} to restore · ${result.removed} to remove · ${result.kept} to keep`;
const statusCopy = (summary: RecordsImportUndoSummary): string => {
  switch (summary.status) {
    case 'ready': return `${summary.changed_rows} changed ${summary.changed_rows === 1 ? 'row' : 'rows'}`;
    case 'too_large': return 'This import exceeded the size limit for undo.';
    case 'namespace_changed': return 'The Records table changed. Undo is unavailable for this import.';
    case 'applied': return summary.result ? `Undo applied. ${outcome(summary.result, true)}.` : 'Undo applied.';
  }
};
const reasonCopy = {
  edited: 'Edited or replaced after the import',
  missing: 'Record was removed',
  referenced: 'Another record uses it',
  missing_reference: 'A previously linked record is unavailable',
  already_matches: 'Already matches its earlier values',
} as const;

export const renderRecordsImportUndoReceipt = (summary: RecordsImportUndoSummary, busy: boolean): string => `
  <p>${e(summary.entity.replaceAll('_', ' '))} · ${e(formatClientDateTime(summary.started_at))}</p>
  <p role="status">${e(statusCopy(summary))}</p>
  ${summary.status === 'ready' ? `<button type="button" data-action="${RECORDS_IMPORT_UNDO}"${busy ? ' aria-disabled="true"' : ''}>Review undo</button>` : ''}`;

const rowMarkup = (row: RecordsImportUndoRow): string => {
  const name = e(row.label ?? row.id);
  const id = row.label && row.label !== row.id ? `<small>${e(row.id)}</small>` : '';
  if (row.action === 'keep') return `<li><strong>${name}</strong> ${id}<p>Keep · ${reasonCopy[row.reason]}</p></li>`;
  if (row.action === 'remove') return `<li><strong>${name}</strong> ${id}<p>Remove row created by this import</p></li>`;
  return `<li><strong>${name}</strong> ${id}<p>Restore previous values</p>
    <dl>${row.fields.map(field => `<div class="records-undo-field"><dt>${e(field.field)}</dt><dd>
      <div><span>Current</span> <code>${e(field.current.text)}</code></div>
      <div><span>After undo</span> <code>${e(field.previous.text)}</code></div>
      ${field.current.truncated || field.previous.truncated ? '<small>Long value shortened for review</small>' : ''}
    </dd></div>`).join('')}</dl></li>`;
};

export const openRecordsImportUndo = (opts: {
  document: Document;
  callers: RecordsImportUndoCallers;
  owner: RecordsPackRef;
  receipt: RecordsImportUndoSummary;
  applied(summary: RecordsImportUndoSummary): void;
}) => {
  const { document: doc, callers, receipt } = opts;
  const target: RecordsImportUndoTarget = { owner: opts.owner, receipt_id: receipt.receipt_id };
  const ui = createFilePickerDialog<void>(doc, 'Review import undo');
  ui.dialog.setAttribute('data-records-import-undo', '');
  ui.body.innerHTML = `<style>${REVIEW_STYLES}</style><div class="records-undo-review">
    <p class="records-undo-receipt">${e(receipt.entity.replaceAll('_', ' '))} · ${e(formatClientDateTime(receipt.started_at))}</p>
    <p role="alert" hidden></p>
    <button type="button" data-undo-reload hidden>Reload review</button>
    <ul aria-label="Rows affected by the import"></ul>
    <button type="button" data-undo-more hidden>Show more rows</button>
  </div>`;
  const list = ui.body.querySelector<HTMLUListElement>('ul')!;
  const status = doc.createElement('p');
  status.className = 'records-undo-status';
  status.setAttribute('role', 'status');
  ui.actions.append(status);
  const alert = ui.body.querySelector<HTMLElement>('[role=alert]')!;
  const reload = ui.body.querySelector<HTMLButtonElement>('[data-undo-reload]')!;
  const more = ui.body.querySelector<HTMLButtonElement>('[data-undo-more]')!;
  const apply = doc.createElement('button');
  apply.type = 'button';
  apply.textContent = 'Apply undo';
  let review: RecordsImportUndoReview | undefined;
  let reading = false, applying = false;
  let needsReload = false;

  const controls = () => {
    apply.disabled = reading || applying || needsReload || !review?.revision
      || review.counts.removed + review.counts.restored === 0;
    apply.textContent = applying ? 'Applying undo…' : 'Apply undo';
    more.hidden = review?.next_offset == null;
    reload.hidden = !needsReload;
    more.disabled = reading || applying || needsReload;
    reload.disabled = reading || applying;
    ui.cancel.disabled = applying;
  };
  const showError = (message: string) => {
    alert.textContent = message;
    alert.hidden = false;
    status.textContent = '';
    needsReload = true;
    alert.scrollIntoView?.({ block: 'nearest' });
  };
  const read = async (offset = 0): Promise<void> => {
    if (reading || applying || !ui.alive()) return;
    reading = true;
    alert.hidden = true;
    if (!offset) {
      review = undefined;
      list.replaceChildren();
      status.textContent = 'Checking the imported rows…';
    }
    controls();
    try {
      const result = await callers.review({ ...target, ...(offset ? { offset } : {}) });
      if (!ui.alive()) return;
      if (result.summary.receipt_id === target.receipt_id && result.summary.status === 'applied') {
        opts.applied(result.summary); ui.close(); return;
      }
      if (offset && (result.revision !== review?.revision || result.summary.status !== 'ready')) {
        showError('The imported rows changed. Reload the review before applying undo.');
        return;
      }
      review = result;
      needsReload = false;
      list.insertAdjacentHTML('beforeend', result.rows.map(rowMarkup).join(''));
      status.textContent = result.summary.status !== 'ready' ? statusCopy(result.summary)
        : `${outcome(result.counts, false)}. ${list.childElementCount} of ${counted(result.summary.changed_rows, 'row')} shown.`;
    } catch (error) {
      if (ui.alive()) showError(humanizeRpcError(error));
    } finally {
      reading = false;
      if (ui.alive()) controls();
    }
  };
  const commit = async () => {
    if (apply.disabled || !review?.revision || !ui.alive()) return;
    applying = true;
    alert.hidden = true;
    controls();
    try {
      const updated = await callers.apply({ ...target, revision: review.revision });
      if (!ui.alive()) return;
      if (updated.receipt_id !== target.receipt_id || updated.status !== 'applied')
        throw new Error('Recued could not confirm the undo. Reload the review.');
      opts.applied(updated);
      ui.close();
    } catch (error) { if (ui.alive()) showError(humanizeRpcError(error)); }
    finally { applying = false; if (ui.alive()) controls(); }
  };
  more.addEventListener('click', () => { if (review?.next_offset != null) void read(review.next_offset); });
  reload.addEventListener('click', () => { void read(); });
  apply.addEventListener('click', () => { void commit(); });
  ui.show();
  ui.actions.append(apply);
  void read();
  return { result: ui.result, close: ui.close, pending: () => applying };
};

const REVIEW_STYLES = `
[data-records-import-undo] .records-undo-receipt { margin:0 0 10px; color:var(--fg-muted,var(--fg)); }
[data-records-import-undo] .records-undo-review ul { display:grid; gap:12px; padding:0; list-style:none; }
[data-records-import-undo] .records-undo-review li { border:1px solid var(--border,#888); padding:8px; border-radius:6px; }
[data-records-import-undo] .records-undo-review li p { margin:4px 0; }
[data-records-import-undo] .records-undo-review dl { margin:8px 0 0; }
[data-records-import-undo] .records-undo-review dd { margin:0 0 6px; min-width:0; }
[data-records-import-undo] .records-undo-review code { white-space:pre-wrap; overflow-wrap:anywhere; }
[data-records-import-undo] .records-undo-review [role=alert] { margin:8px 0; }
[data-records-import-undo] .file-picker-actions {
  align-items:center; margin-top:8px; padding-top:12px; border-top:1px solid var(--border,#888);
}
[data-records-import-undo] .file-picker-actions .records-undo-status {
  flex:1 0 100%; min-width:0; margin:0; overflow-wrap:anywhere;
}
[data-records-import-undo] .records-undo-status:empty { display:none; }

@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
  dialog[data-chat-file-picker][data-records-import-undo] {
    width:min(960px,calc(100vw - 24px)); max-height:calc(100dvh - 24px);
  }
  [data-records-import-undo] .records-undo-review li { padding:10px 12px; }
  [data-records-import-undo] .records-undo-field {
    display:grid; grid-template-columns:minmax(0,8rem) minmax(0,1fr);
    align-items:start; gap:4px 12px; padding:6px 0; border-top:1px solid var(--border,#888);
  }
  [data-records-import-undo] .records-undo-field dt { font-weight:600; }
  [data-records-import-undo] .records-undo-field dd {
    display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px 16px; margin:0;
  }
  [data-records-import-undo] .records-undo-field dd small { grid-column:1/-1; }
  [data-records-import-undo] .records-undo-field dd span { color:var(--fg-muted,var(--fg)); }
  [data-records-import-undo] .file-picker-actions .records-undo-status { flex:1 1 16rem; }
}
`;
